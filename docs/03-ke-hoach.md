# 03 · Kế hoạch xây dựng — HOLO Parking

Nguyên tắc:
- **Dựng từ khuôn HOLO**: sao chép khuôn nhóm tính giờ (phiên vào / ra tính theo thời gian), giữ đăng nhập,
  phân quyền, i18n, giao diện sáng / tối & màu, hướng dẫn trên màn hình, kiểm tra bản mới, sao lưu,
  launcher Windows, bộ cài, Docker, CI; thay lõi phiên chơi bằng **lượt gửi xe** và thêm **vé tháng**.
- **Mỗi giai đoạn kết thúc bằng một bản dùng được.**
- Quy tắc nghiệp vụ lấy theo mã trong `02-dac-ta.md`; test đặt tên theo mã (ví dụ `BR-G08 chống ghi ra hai lần`).
- Giấy phép & miễn trừ bắt buộc theo khuôn (mục 9 `KHUON-DU-AN.md`): `MIEN-TRU-TRACH-NHIEM.md`,
  `DIEU-KHOAN-BO-SUNG.md`, `SECURITY.md`, ô đồng ý ở màn Thiết lập lần đầu.

## Tên

| | Giá trị |
|---|---|
| Tên hiển thị | HOLO Parking |
| Tên kỹ thuật (exe, thư mục dữ liệu, registry, mutex) | `ParkingHoloAI` |
| Repo | GitHub `sondv18/holo_parking` (thư mục máy `D:/ai_code/holo_parking`) |
| Thư mục dữ liệu Windows | `%LOCALAPPDATA%\ParkingHoloAI\data` |
| Tiền tố biến môi trường | `PK_` (ví dụ `PK_DATA_DIR`, `PK_WEB_DIR`, `PK_PORT`, `PK_MODE`, `PK_ALLOW_LAN`, `PK_PUBLIC_HOSTS`, `PK_UPDATE_REPO`) |
| Cookie phiên | `pksid` |
| Khóa localStorage | `pk.` (`pk.lang`, `pk.mode`, `pk.accent`, `pk.menu`, `pk.nav`) |
| Gói | `@parking/shared`, `@parking/web`, `@parking/server` |
| Cổng mặc định | 48370 |
| Ảnh Docker | `ghcr.io/sondv18/holo_parking` |

> Đã phát hành thì **không đổi tên kỹ thuật** (thư mục dữ liệu, exe, registry) — máy đã cài sẽ mất dữ
> liệu. Chỉ đổi tên hiển thị.

## Giai đoạn 0 — Dựng khung (xong)
- Sao chép khuôn, đổi tên theo bảng trên; bỏ nghiệp vụ không dùng (bàn, phiên chơi, gọi đồ, quầy, hội viên).
- Menu: Cổng vào / ra, Xe trong bãi, Lượt xe, Vé tháng, Ca thu ngân, Phiếu thu, Bãi & biểu giá, Tổng quan,
  Báo cáo, Nhật ký, Nhân viên, Cài đặt, Hướng dẫn.
- Vai trò owner / manager / cashier / guard và bảng quyền mục 9 của `02-dac-ta.md`.
- Biểu tượng chữ P bãi đỗ (favicon, màn đăng nhập, `launcher/assets/app.ico`).

**Xong khi:** typecheck, lint, test, build qua; đăng nhập được.

## Giai đoạn 1 — Lõi nghiệp vụ → bản 0.1.0 (xong)
| Lõi | Màn hình | Quy tắc |
|---|---|---|
| Tính phí | Bãi & biểu giá (thử tính phí) | BR-F01..F06 |
| Cổng vào / ra | Cổng vào / ra, Xe trong bãi, Lượt xe | BR-G01..G13 |
| Vé tháng | Vé tháng, Tổng quan | BR-P01..P06 |
| Khai báo bãi | Bãi & biểu giá | BR-L01..L04 |
| Tiền & ca | Ca thu ngân, Phiếu thu | BR-C01..C02, BR-K03 |
| Kiểm soát | Nhật ký, Nhân viên | BR-K01..K05 |
| Báo cáo | Tổng quan, Báo cáo, Excel | BR-R01..R04 |
| Dữ liệu mẫu | Cài đặt > Dữ liệu & sao lưu | BR-D01 |

**Xong khi:** test theo mã BR qua (kể cả `TZ=UTC pnpm test`); kiểm tra trên trình duyệt bằng dữ liệu mẫu các
luồng chính (xe vào, xe ra có thu, mất vé, sai biển có duyệt, vé tháng, ca, báo cáo) ở chế độ sáng / tối và
tiếng Anh.

## Giai đoạn 2
In mã vạch / QR trên vé và quét bằng máy quét; thẻ từ RFID; giá ngày lễ / cuối tuần; vé tháng theo nhóm xe;
tự xóa ảnh cũ theo số ngày; nhắc gia hạn vé tháng.

## Giai đoạn 3
Camera đọc biển số tự động; mở barie qua relay; nhiều bãi trên một máy chủ; thanh toán QR động có đối soát.

## Chạy thử
```bash
export PATH="/d/ai_code/pos_local/.tools/node:$PATH"
pnpm build
PK_DEMO_OWNER_PASSWORD=<mật khẩu tự đặt> node scripts/demo.mjs   # cổng 48370, dữ liệu .devdata/demo
```
`scripts/demo.mjs` tạo tài khoản chủ, dữ liệu mẫu, nhân viên thử, mở ca và cho vài xe ra; mật khẩu các tài
khoản thử ghi vào `.devdata/test-credentials.txt` (không đưa vào git), không in ra màn hình.
