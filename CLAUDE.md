# HOLO Parking — ghi chú cho Claude

- Phần mềm quản lý bãi gửi xe: vé lượt, vé tháng, xe vào / ra, tính phí theo đoạn thời gian, mất vé, qua
  đêm, chống dùng lại vé và chống ghi ra hai lần. Nghiệp vụ và mã quy tắc (BR-F phí, BR-G cổng, BR-P vé
  tháng, BR-L khai báo, BR-C ca, BR-K kiểm soát, BR-R báo cáo, BR-D dữ liệu mẫu) ở `docs/02-dac-ta.md`.
- **Lõi tính phí** là hàm thuần ở `packages/shared/src/fee.ts` (`computeFee`, `countNights`, `passEndDay`,
  `normPlate`). Máy chủ: `apps/server/src/app/parking.ts` (vào, tra, báo giá, ra, sửa giờ / biển, hủy),
  `passes.ts` (vé tháng), `lot.ts` (loại xe, khu, sức chứa), `money.ts` (phiếu thu, điều chỉnh, ca),
  `reports.ts` (tổng quan, báo cáo, Excel).
- Lúc xe vào chụp biểu giá vào `parking_sessions.rate_json` và phí mất vé; phiếu thu chụp `fee_json` — không
  đọc lại biểu giá hiện tại cho dữ liệu cũ.
- Chống trùng ở tầng dữ liệu: UNIQUE `code`, `client_key`, `exit_client_key`; UNIQUE một phần `plate_norm`
  và `pass_id` khi `status = 'in'`; cho ra bằng `UPDATE … WHERE status = 'in'`. Web gửi `clientKey`
  (`useStableKey`).
- Giờ lưu mili-giây UTC do máy chủ ghi (`ctx.now()`); ngày / khung đêm / mốc qua đêm / hạn vé tháng theo
  múi giờ của bãi (`shopTz`). Test truyền múi giờ tường minh; chạy `TZ=UTC pnpm test` trước khi báo xong.
- Ảnh xe lưu file `photos/yyyymm/<id>.jpg` trong thư mục dữ liệu, không trong DB.
- Monorepo pnpm: `apps/server` (Fastify 5 + node:sqlite), `apps/web` (React 19 + Vite 7 + Tailwind 4),
  `packages/shared` (alias `@parking/shared`). Khuôn chung `D:/ai_code/content_holoai/docs/KHUON-DU-AN.md`.
- Tên kỹ thuật `ParkingHoloAI`; tiền tố biến `PK_`; cổng 48370; cookie `pksid`; localStorage `pk.`. Xem `docs/03-ke-hoach.md`.
- Node 26 portable trên máy dev: `export PATH="/d/ai_code/pos_local/.tools/node:$PATH"` (dạng `D:/` không
  chạy trong Git Bash). `npx` không chạy với node portable: dùng `pnpm exec vitest run <file>`.
- Kiểm tra trước khi commit: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
- Giao diện tiếng Việt qua `t()`; câu mới phải có bản tiếng Anh: `node scripts/i18n.mjs missing f.json` rồi
  `merge f.json`. `tests/i18n.test.ts` chặn câu thiếu bản dịch, câu thừa và chữ ngành của khuôn cũ.
- Mọi route API ở `apps/server/src/http/routes.ts`; kiểm quyền bằng `requirePerm` theo `packages/shared/src/roles.ts`.
- Tiền lưu số nguyên đồng. Migration chỉ thêm mới trong `db/migrations.ts`, không sửa migration đã phát hành.
- Máy chủ đọc `index.html` một lần lúc khởi động: build lại web thì phải khởi động lại máy chủ.
- Không font-weight 800 (dùng 700). Tiếng Việt không bọc trong dấu nháy kép. Không nhúng khóa / mật khẩu
  mặc định vào mã. Không đưa biển số thật hay dữ liệu thương hiệu vào repo (dữ liệu mẫu dùng mã tỉnh 00).
  Giấy phép & miễn trừ bắt buộc (MIEN-TRU-TRACH-NHIEM / DIEU-KHOAN-BO-SUNG / SECURITY + ô đồng ý Thiết lập lần đầu).
