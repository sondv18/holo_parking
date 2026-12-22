# HOLO Parking

Phần mềm quản lý **bãi gửi xe**: vé lượt (giá ngày / giá đêm) hoặc tính theo thời gian (block đầu, block tiếp, trần mỗi 24 giờ), phí qua đêm, phí mất vé, vé tháng (đăng ký xe, hiệu lực, gia hạn), cổng vào / ra có ảnh và mã vé, đối chiếu biển số, miễn phí và giảm giá có người duyệt, chống dùng lại vé và chống ghi ra hai lần, sửa giờ vào có lịch sử, ca thu ngân, sức chứa từng khu, báo cáo doanh thu và công suất. Chạy trên máy Windows không cần mạng (máy ở cổng khác, điện thoại vào qua Wi-Fi nội bộ) hoặc trên VPS gắn tên miền.

Giấy phép: GPL-3.0-or-later. Cùng họ phần mềm HOLO (HOLO POS, HOLO Content).

## Cách bãi dùng

```
Xe vào: chọn loại xe → biển số → khu → (ảnh) → in vé có mã 6 ký tự
Xe ra:  mã vé hoặc biển số → phí tự tính → đối chiếu biển số → (mất vé / miễn phí / giảm giá có duyệt) → thu tiền → in phiếu
```

Lõi tính phí là hàm thuần `packages/shared/src/fee.ts` (giờ lưu mili-giây UTC, ngày / khung đêm / mốc qua đêm theo múi giờ của bãi). Đặc tả và mã quy tắc BR: [docs/02-dac-ta.md](docs/02-dac-ta.md). Kế hoạch: [docs/03-ke-hoach.md](docs/03-ke-hoach.md).

## Trạng thái

Bản 0.1: cổng vào / ra (vé lượt, vé tháng, ảnh, in vé, mất vé, sai biển, miễn phí / giảm giá có duyệt, chống dùng lại vé, chống ghi ra hai lần, khu đầy), xe trong bãi và sức chứa, lượt xe + Excel, vé tháng (bán, gia hạn, hủy, sắp hết hạn), loại xe và biểu giá có thử tính phí, khu và sức chứa, phiếu thu + chứng từ điều chỉnh, ca thu ngân & đối soát, tổng quan, báo cáo + Excel, nhật ký thao tác, sao lưu, dữ liệu mẫu; vai trò Chủ bãi / Quản lý / Thu ngân cổng / Bảo vệ; giao diện sáng/tối, tiếng Việt/English; bản Windows và VPS. Đọc biển số tự động (camera), mở barie, thẻ từ, nhiều bãi: giai đoạn 2–3.

## Chạy khi phát triển

Cần Node 26 và pnpm 10.

```bash
pnpm install
pnpm dev          # máy chủ :48370 (tsx watch) + giao diện Vite :5180
pnpm typecheck && pnpm lint && pnpm test
pnpm build        # apps/web/dist + apps/server/dist/main.cjs
```

Chạy bản đã build:

```bash
PK_WEB_DIR=apps/web/dist node apps/server/dist/main.cjs
```

Mở trình duyệt tại địa chỉ máy chủ in ra, tạo tài khoản chủ bãi.

## Cài trên VPS

```bash
curl -fsSL https://raw.githubusercontent.com/sondv18/holo_parking/main/deploy/install.sh -o install.sh
sudo bash install.sh
```

Docker + Caddy (HTTPS tự động), sao lưu hằng ngày. Chi tiết: [docs/04-cai-dat-vps.md](docs/04-cai-dat-vps.md).

## Biến môi trường

| Biến | Ý nghĩa | Mặc định |
|---|---|---|
| `PK_DATA_DIR` | Thư mục dữ liệu (`parking.db`, `secret.key`, ảnh xe `photos/`, log) | `%LOCALAPPDATA%\ParkingHoloAI\data` hoặc `~/.local/share/ParkingHoloAI/data` |
| `PK_PORT` | Cổng | 48370 (chế độ máy tự tìm cổng trống) |
| `PK_WEB_DIR` | Thư mục giao diện đã build | — |
| `PK_SECRET` | Chuỗi bí mật để mã hóa thông tin nhạy cảm (nên đặt trên VPS); nếu trống tự sinh `secret.key` | — |
| `PK_MODE` | `desktop` hoặc `server` (VPS) | desktop |
| `PK_PUBLIC_HOSTS` | Tên miền được phép (chế độ server) | — |
| `PK_SETUP_TOKEN` | Mã bắt buộc khi tạo tài khoản chủ trên VPS | sinh ngẫu nhiên, in ra log và file `setup-token.txt` |
| `PK_HOST`, `PK_ALLOW_LAN` | Địa chỉ lắng nghe (server); cho máy khác trong LAN truy cập (desktop) | 127.0.0.1 ở desktop, 0.0.0.0 ở server |
| `PK_SECURE_COOKIE`, `PK_TRUST_PROXY` | Cookie chỉ qua HTTPS; IP proxy tin cậy (sau Caddy/Nginx) | 1; loopback,uniquelocal |
| `PK_BACKUP_DIR`, `PK_BACKUP_KEEP` | Thư mục sao lưu hằng ngày; số bản giữ lại | `<dữ liệu>/backups`; 14 |
| `PK_UPDATE_REPO` | Kho GitHub để kiểm tra bản mới (Cài đặt > Dữ liệu & sao lưu); để trống để tắt | `sondv18/holo_parking` |

## Cấu trúc

```
apps/server     Fastify 5 + node:sqlite, API /api/v1
apps/web        React 19 + Vite + Tailwind 4 + TanStack Query
packages/shared Kiểu dữ liệu, Zod, vai trò/quyền, bản dịch
tests           Test API bằng vitest
docs            Mô tả, đặc tả, kế hoạch
```

Tài liệu chi tiết: [docs/README.md](docs/README.md).

## Miễn trừ trách nhiệm, điều khoản bổ sung, bảo mật

HOLO Parking được cung cấp **nguyên trạng, không có bảo hành**. Tác giả chỉ chịu trách nhiệm về bản phát hành chính thức tại kho mã này; **bản do người khác sửa đổi, đóng gói lại hoặc tải từ nguồn khác thuộc trách nhiệm của người sửa đổi, phân phối**, kể cả lỗi bảo mật do họ gây ra.

- [MIEN-TRU-TRACH-NHIEM.md](MIEN-TRU-TRACH-NHIEM.md): miễn trừ trách nhiệm (tiếng Việt, có tóm tắt tiếng Anh).
- [DIEU-KHOAN-BO-SUNG.md](DIEU-KHOAN-BO-SUNG.md): điều khoản bổ sung theo Điều 7 GPL-3 (bản sửa đổi phải ghi rõ, không dùng tên và thương hiệu HOLO, bồi hoàn).
- [SECURITY.md](SECURITY.md): cơ chế bảo mật và cách báo lỗ hổng (báo riêng, không mở issue công khai).

The additional terms under GPLv3 section 7 in `DIEU-KHOAN-BO-SUNG.md` apply to this program and all modified versions.
