# 01 · Mô tả sản phẩm — HOLO Parking

**HOLO Parking** — phần mềm quản lý **bãi gửi xe** (bãi xe máy, ô tô của chung cư, chợ, trường học,
bệnh viện, tòa nhà, bãi tư nhân): khai báo khu, loại xe, sức chứa và biểu giá; ghi xe vào có biển số,
ảnh, giờ vào và mã vé; cho xe ra theo mã vé hoặc biển số, tính phí theo đoạn thời gian, thu tiền; vé
tháng; xử lý mất vé, sai biển, xe qua đêm, miễn phí có duyệt; chống dùng lại vé và chống ghi ra hai lần;
đối soát ca, số xe đang gửi, công suất, doanh thu, vé sắp hết hạn.

Thuộc bộ sản phẩm HOLO: chạy **offline trên một máy Windows** (máy ở cổng khác, điện thoại vào qua Wi-Fi
nội bộ) hoặc **trên VPS** gắn tên miền, giao diện Việt / Anh, sáng / tối, mã nguồn mở GPL-3.0-or-later.
Dựng từ khuôn nhóm tính giờ (phiên vào / ra tính theo thời gian), thêm vé tháng.

## Người dùng
| Vai trò | Việc chính |
|---|---|
| Chủ bãi | Cài đặt, loại xe & biểu giá, khu & sức chứa, nhân viên, sao lưu, xem mọi báo cáo |
| Quản lý | Như chủ bãi trừ cài đặt / nhân viên / sao lưu; duyệt miễn phí, giảm giá, sai biển; sửa giờ vào, hủy lượt; điều chỉnh phiếu thu |
| Thu ngân cổng | Ghi xe vào, cho xe ra và thu tiền, bán / gia hạn vé tháng, ca của mình |
| Bảo vệ | Ghi xe vào, xem xe trong bãi và vé tháng (không thu tiền, không cho ra) |

## Lõi nghiệp vụ
1. **Lượt gửi** (`parking_sessions`) — một xe từ lúc vào đến lúc ra: mã vé 6 ký tự, loại xe, khu, biển
   số (chuẩn hóa để so khớp), ảnh, giờ vào / ra (mili-giây UTC, do máy chủ ghi), người làm. Lúc vào chụp
   biểu giá của loại xe vào lượt (`rate_json`) — đổi giá sau đó không ảnh hưởng xe đang gửi. Trạng thái:
   *trong bãi* → *đã ra* hoặc *đã hủy* (vào nhầm). Mỗi mã vé chỉ ra được một lần.
2. **Biểu giá & tính phí** (`packages/shared/src/fee.ts`, hàm thuần) — vé lượt (giá ngày / giá đêm theo
   giờ vào) hoặc theo thời gian (block đầu + block tiếp làm tròn lên, trần mỗi 24 giờ); miễn phí nếu ra
   trong thời gian ân hạn; phí qua đêm theo số lần qua mốc giờ địa phương; phí mất vé.
3. **Vé tháng** (`monthly_passes`) — xe đăng ký theo biển số + loại xe, hiệu lực từ ngày → đến ngày, bán
   và gia hạn có thu tiền vào ca, hủy có lý do. Xe vé tháng còn hạn vào cổng thành lượt *vé tháng*, ra
   không thu phí; hết hạn giữa chừng thì tính phí phần quá hạn.
4. **Tiền & kiểm soát** — phiếu thu (phí gửi xe, vé tháng) bất biến, chứng từ điều chỉnh liên kết, ca thu
   ngân và đối soát tiền mặt, miễn phí / giảm giá / sai biển cần người duyệt, nhật ký thao tác, cảnh báo
   cổng (dùng lại vé, ra hai lần, vé tháng đang trong bãi, khu đầy).

## Quy trình
```
Xe vào:  loại xe → biển số → khu → (ảnh) → Enter → in vé (mã 6 ký tự)
         ├─ biển số đang trong bãi → chặn
         ├─ biển số có vé tháng còn hạn, cùng loại xe → lượt vé tháng
         └─ khu đầy → chặn (quản lý / thu ngân bấm Vẫn cho vào, ghi nhật ký)
Xe ra:   mã vé (hoặc biển số) → phí tự tính → gõ biển số lúc ra để đối chiếu
         ├─ vé đã dùng / xe đã ra → báo đỏ, ghi nhật ký, không cho ra
         ├─ mất vé → ghi giấy tờ đã kiểm + phí mất vé
         ├─ sai biển / miễn phí / giảm giá → lý do + người duyệt
         └─ thu tiền (tiền mặt, chuyển khoản, thẻ) → in phiếu thu
```

## Phạm vi theo giai đoạn
- **Bản 0.1 (đã làm):** cổng vào / ra, ảnh xe, in vé và phiếu (máy in nhiệt 58/80 mm), biểu giá vé lượt
  và theo thời gian, qua đêm, mất vé, sai biển, miễn phí / giảm giá có duyệt, chống dùng lại vé và ra hai
  lần, sửa giờ vào / biển số có lịch sử, hủy lượt vào nhầm, vé tháng, khu & sức chứa, xe trong bãi, lượt
  xe + Excel, phiếu thu + điều chỉnh, ca thu ngân, tổng quan, báo cáo + Excel, nhật ký, sao lưu, dữ liệu
  mẫu, hướng dẫn trên màn hình, kiểm tra bản mới.
- **Giai đoạn 2:** in mã vạch / QR trên vé và quét bằng máy quét, thẻ từ RFID thay vé giấy, giá theo
  ngày lễ / cuối tuần, vé tháng theo nhóm (một vé nhiều xe), tự xóa ảnh cũ theo số ngày, nhắc gia hạn qua
  tin nhắn.
- **Giai đoạn 3:** camera đọc biển số tự động, mở barie qua relay, nhiều bãi trên một máy chủ, thanh toán
  QR động có đối soát ngân hàng.

Chi tiết đặc tả ở [02-dac-ta.md](02-dac-ta.md); kế hoạch & màn hình ở [03-ke-hoach.md](03-ke-hoach.md).
