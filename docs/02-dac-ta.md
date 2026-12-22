# 02 · Đặc tả nghiệp vụ và kỹ thuật — HOLO Parking

Tiền lưu **số nguyên đồng**. Thời gian (giờ vào, giờ ra, lúc tạo) lưu **mili-giây UTC**, do máy chủ ghi.
Mọi phép tính theo **giờ địa phương** (ngày làm việc, khung giá đêm, mốc qua đêm, hạn vé tháng, báo cáo
theo ngày) dùng **múi giờ của bãi** (Cài đặt > Bãi xe > Múi giờ; để trống = múi giờ của máy chạy phần
mềm). Không hardcode múi giờ; test truyền múi giờ tường minh và chạy được với `TZ=UTC`.

Mã quy tắc: **BR-F** tính phí · **BR-G** cổng vào / ra · **BR-P** vé tháng · **BR-L** khai báo bãi ·
**BR-C** ca thu ngân · **BR-K** kiểm soát chung · **BR-R** báo cáo · **BR-D** dữ liệu mẫu.
Test đặt tên theo mã (`tests/parking.test.ts`, `packages/shared/src/fee.test.ts`).

---

## 1. Khai báo bãi (BR-L)
- **Loại xe** (`vehicle_types`): tên, mã in trên vé, bắt buộc biển số hay không (xe đạp thì tắt), phí mất
  vé, giá vé tháng mỗi tháng, biểu giá (`rate_json`), thứ tự, đang dùng.
- **Khu** (`zones`) và **sức chứa** (`zone_capacity`): mỗi khu khai báo số chỗ cho từng loại xe; 0 = khu
  không nhận loại xe đó (BR-L01). Cổng chỉ gợi ý các khu nhận loại xe đang chọn.
- **BR-L02** Số xe đang gửi theo khu × loại xe = số lượt *trong bãi*; so với sức chứa để hiện thanh công
  suất và chặn khi đầy (BR-G06).
- **BR-L03** Biểu giá hợp lệ: giá là số nguyên không âm, block ≥ 1 phút, giờ trong ngày 0..1440, thời gian
  miễn phí 0..240 phút, mốc qua đêm 0..1439.
- **BR-L04** Lúc ghi xe vào, biểu giá và phí mất vé của loại xe được **chụp vào lượt**; đổi biểu giá sau đó
  chỉ áp dụng cho xe vào sau.

## 2. Biểu giá và tính phí (BR-F) — `packages/shared/src/fee.ts`
Hàm thuần `computeFee(giờ vào, giờ ra, biểu giá, múi giờ, phí mất vé)` trả về các dòng phí (`lines`),
số đêm, tổng. Máy chủ luôn tự tính, không nhận số tiền từ giao diện.

| Trường | Nghĩa |
|---|---|
| `mode` | `turn` vé lượt · `block` theo thời gian |
| `dayPrice`, `nightPrice`, `nightStartMin`, `nightEndMin` | Vé lượt: giá ban ngày / ban đêm, khung đêm (phút trong ngày, được qua nửa đêm) |
| `firstMinutes`, `firstPrice`, `nextMinutes`, `nextPrice` | Theo thời gian: block đầu và mỗi block tiếp |
| `dailyCap` | Trần mỗi 24 giờ (0 = không trần) |
| `graceMinutes` | Ra trong khoảng này thì miễn phí (vào nhầm, đi qua) |
| `overnightCheckMin`, `overnightFee` | Mốc tính qua đêm (giờ địa phương) và phí mỗi đêm |

- **BR-F01** Vé lượt: một giá cho cả lượt, chọn giá ngày hay giá đêm theo **giờ vào** (giờ địa phương).
- **BR-F02** Khung đêm qua nửa đêm (vd. 18:00 → 06:00) được hiểu đúng ở cả hai phía nửa đêm.
- **BR-F03** Theo thời gian: block đầu + số block tiếp **làm tròn lên** (gửi 2 giờ 1 phút với block đầu
  120 phút, block tiếp 60 phút = block đầu + 1 block).
- **BR-F04** Trần mỗi 24 giờ: mỗi 24 giờ trọn tính bằng giá trần; phần lẻ tính theo block nhưng không vượt
  trần.
- **BR-F05** Qua đêm: đếm số lần thời gian gửi đi qua mốc `overnightCheckMin` theo **giờ địa phương của
  bãi** (không theo UTC), mỗi lần cộng `overnightFee`. Số đêm hiện trên xe đang gửi và lưu vào lượt khi ra.
- **BR-F06** Ra trong thời gian miễn phí: phí gửi = 0 (dòng phí trống, `rule = grace`), không lập phiếu thu,
  không cần mở ca. Phí mất vé (nếu có) vẫn thu.

## 3. Cổng vào / ra (BR-G)
### 3.1 Xe vào
- **BR-G01** Ghi xe vào: chọn loại xe, khu, biển số (in hoa), ảnh (tùy chọn), ghi chú. Máy chủ cấp mã vé,
  ghi giờ vào theo đồng hồ máy chủ, chụp biểu giá (BR-L04). Gửi lại cùng `clientKey` (mất mạng bấm lại)
  trả lại lượt cũ, không tạo lượt mới (BR-K04).
- **BR-G02** Biển số chuẩn hóa để so khớp: bỏ dấu, bỏ khoảng trắng / chấm / gạch, chỉ giữ A-Z 0-9
  (`00A1-123.45` ≡ `00a112345`).
- **BR-G03** Một biển số chỉ có một lượt đang trong bãi (chỉ mục UNIQUE một phần ở tầng dữ liệu). Ghi vào
  lần hai báo lỗi kèm mã vé đang gửi, ghi nhật ký `gate.plate_in_lot`.
- **BR-G04** Mã vé 6 ký tự ngẫu nhiên, bỏ các ký tự dễ nhầm (0/O, 1/I); UNIQUE trên mọi lượt và không bao
  giờ cấp lại (lượt không bị xóa, chỉ hủy).
- **BR-G05** Loại xe bắt buộc biển số thì không ghi vào khi thiếu biển số.
- **BR-G06** Khu đã đủ chỗ cho loại xe: nếu bật *Chặn xe vào khi khu đã đầy* thì báo lỗi `ZONE_FULL`; người
  ở cổng bấm *Vẫn cho vào* để vượt, lượt vẫn được ghi và nhật ký ghi `gate.zone_full`.
- **BR-G13** Ảnh lúc vào (JPEG, giao diện thu nhỏ tối đa 1024 px) lưu ra file `photos/yyyymm/<id>.jpg` trong
  thư mục dữ liệu (tối đa 2 MB), không lưu trong cơ sở dữ liệu; chỉ xem được sau khi đăng nhập.

### 3.2 Xe ra
- **BR-G07** Tra theo **mã vé**: lượt đang trong bãi thì báo giá; vé **đã dùng** (lượt đã ra) thì từ chối
  `TICKET_USED`, hiện giờ đã ra và ghi nhật ký `gate.ticket_reuse`; vé đã hủy thì `TICKET_VOID`. Tra theo
  **biển số**: tìm gần đúng trong các xe đang trong bãi.
- **BR-G08** Chống ghi ra hai lần: lệnh cho ra cập nhật `WHERE status = 'in'`; gửi lại cùng `clientKey`
  trả kết quả cũ (không thu tiền hai lần); `clientKey` khác (máy cổng khác, bấm hai lần) bị từ chối
  `ALREADY_EXITED` và ghi nhật ký `gate.double_exit`.
- **BR-G09** Sửa giờ vào / biển số của xe đang trong bãi: cần quyền `time.adjust` và lý do; lưu giá trị cũ,
  mới, người, lúc vào `session_edits`; phí tính theo giờ mới. Giờ vào mới không được sau hiện tại. Lượt đã
  ra không sửa được (điều chỉnh bằng chứng từ trên phiếu thu, BR-K03).
- **BR-G10** Cần **người duyệt** (quyền `fee.approve`) cho: miễn phí, giảm giá, và cho ra khi **biển số lúc
  ra khác lúc vào**. Mỗi việc bắt buộc lý do. Người ở cổng không có quyền thì quản lý nhập tài khoản + mật
  khẩu ngay tại cổng; máy chủ kiểm tra mật khẩu, giới hạn số lần nhập sai, ghi người duyệt vào phiếu.
- **BR-G11** Hủy lượt vào nhầm: quyền `entry.void`, có lý do; mã vé bị khóa (tra lại báo `TICKET_VOID`).
- **BR-G12** **Mất vé**: tìm theo biển số, tích *Mất vé*, bắt buộc ghi giấy tờ đã kiểm tra; cộng phí mất vé
  (đã chụp lúc vào) vào phí gửi.
- Lượt có phí > 0 lập **phiếu thu** (BR-K03) gắn ca; khoản khách đưa thừa ghi thành khoản tiền thối.
  Thiếu tiền thì không cho ra.

## 4. Vé tháng (BR-P)
- **BR-P01** Vé tháng: biển số (chuẩn hóa), loại xe, chủ xe, điện thoại, ghi chú, hiệu lực `valid_from` →
  `valid_to` (ngày địa phương). Một biển số chỉ có **một vé đang dùng** (UNIQUE một phần). Bán vé thu tiền
  qua phiếu thu loại *vé tháng*, gắn ca.
- **BR-P02** Xe vào có vé tháng **còn hiệu lực hôm nay** và **cùng loại xe** thì thành lượt *vé tháng*; ra
  không thu phí (`rule = pass`), không cần ca. Vé chưa tới ngày hiệu lực hoặc khác loại xe thì tính vé lượt.
- **BR-P03** Hạn vé = từ ngày + n tháng − 1 ngày; ngày cuối tháng không có thì lấy ngày cuối của tháng đó
  (31/01 + 1 tháng → hết 27/02 hoặc 28/02). Gia hạn **nối tiếp** ngày hết hạn cũ; vé đã hết hạn thì tính
  từ hôm nay. Gửi lại cùng `clientKey` không gia hạn hai lần.
- **BR-P04** Một vé tháng chỉ có **một xe trong bãi** (chống dùng chung vé): xe thứ hai vào bị từ chối
  `PASS_IN_LOT`, ghi nhật ký `gate.passback`.
- **BR-P05** Vé hết hạn khi xe còn trong bãi: tính phí từ lúc hết hạn (nửa đêm sau `valid_to`, hoặc lúc hủy
  vé nếu sớm hơn) theo biểu giá đã chụp.
- **BR-P06** Vé sắp hết hạn trong `passWarnDays` ngày (mặc định 7) hiện ở Tổng quan và lọc được ở màn Vé
  tháng. Hủy vé có lý do; không đổi biển số / loại xe của vé (hủy và tạo vé mới).

## 5. Ca thu ngân (BR-C)
- **BR-C01** Bật *Bắt buộc mở ca* thì mọi khoản thu khác 0 (phí gửi xe, vé tháng, điều chỉnh) cần ca đang mở
  của người thu. Lượt ra 0đ (miễn phí, vé tháng, thời gian ân hạn) không cần ca.
- **BR-C02** Đóng ca: tiền mặt phải có = đầu ca + thu tiền mặt − tiền thối / hoàn; người đóng nhập tiền đếm
  được → chênh lệch. Ca hiển thị số lượt ra có thu / không thu, số vé tháng bán, **số xe còn trong bãi**
  để bàn giao. Quản lý xem và đóng ca của mọi người (`shift.all`).

## 6. Kiểm soát chung (BR-K)
- **BR-K01** Nhật ký thao tác (`audit_log`): ai, lúc nào, thao tác, đối tượng, chi tiết (giá trị cũ / mới,
  lý do). Ghi cho: xe vào / ra, sửa giờ vào / biển số, hủy lượt, miễn phí, giảm giá, mất vé, sai biển, mọi
  cảnh báo cổng, vé tháng, điều chỉnh phiếu, ca, loại xe & biểu giá, khu, tài khoản, cài đặt.
- **BR-K02** Quyền theo vai trò (mục 9) kiểm tra ở máy chủ cho từng thao tác.
- **BR-K03** Phiếu thu đã chốt **bất biến**; sai sót chỉ điều chỉnh bằng **chứng từ điều chỉnh** liên kết
  phiếu gốc (số âm hoàn tiền, số dương thu thêm, bắt buộc lý do, không hoàn vượt số đã thu).
- **BR-K04** Chống gửi trùng: thao tác tạo dữ liệu mang `clientKey` giữ nguyên cho tới khi thành công
  (`useStableKey`); máy chủ có `UNIQUE` trên `client_key`.
- **BR-K05** Đồng hồ theo giờ **máy chủ**: mỗi phản hồi mang `serverNow`, giao diện bù độ lệch giờ máy
  trạm khi hiện thời gian đã gửi.
- Tìm kiếm / lọc ở mọi danh sách; xuất Excel lượt xe và báo cáo; sao lưu hằng ngày, trước nâng cấp và khi
  thoát (ảnh xe nằm ở `photos/`, chép kèm khi chuyển máy).

## 7. Báo cáo (BR-R)
- **BR-R01** Báo cáo theo khoảng ngày: doanh thu vé lượt (tách phí mất vé, phụ thu qua đêm), vé tháng, giảm
  giá, điều chỉnh, tổng; lượt ra có thu / không thu; theo ngày (vào, ra, cao nhất cùng lúc, % sức chứa,
  doanh thu); theo loại xe (vào, ra, thời gian gửi trung bình, tiền); lượt vào theo giờ; ngoại lệ ở cổng
  (mất vé, miễn phí, sai biển, sửa giờ / biển số, hủy lượt, vé dùng lại, ra hai lần, vé tháng dùng chung);
  các ca thu ngân. Xuất Excel nhiều trang.
- **BR-R02** Số xe cao nhất cùng lúc trong ngày tính bằng quét sự kiện vào / ra, cộng xe còn trong bãi từ
  trước.
- **BR-R03** Tổng quan: xe đang gửi / sức chứa, xe qua đêm, công suất theo khu, lượt vào / ra hôm nay,
  doanh thu hôm nay, cảnh báo cổng hôm nay, vé tháng sắp hết hạn, lượt vào / ra theo giờ.
- **BR-R04** Lượt xe: danh sách mọi lượt theo khoảng ngày (lượt có mặt trong khoảng), lọc trạng thái, loại
  xe, khu, ngoại lệ; xuất Excel.

## 8. Dữ liệu mẫu (BR-D)
- **BR-D01** *Tạo dữ liệu mẫu* chỉ chạy khi bãi chưa có loại xe: 3 loại xe (xe máy vé lượt ngày / đêm, ô tô
  theo block có trần, xe đạp không biển số), 2 khu có sức chứa, 3 vé tháng và 8 xe đang gửi. Biển số mẫu
  dùng mã tỉnh **00** (không có thật); không có dữ liệu thương hiệu hay biển số thật.

## 9. Phân quyền
| Quyền | Chủ bãi | Quản lý | Thu ngân cổng | Bảo vệ |
|---|:-:|:-:|:-:|:-:|
| `gate.entry` ghi xe vào | ✓ | ✓ | ✓ | ✓ |
| `gate.exit` cho xe ra, thu tiền, xem phiếu thu | ✓ | ✓ | ✓ | |
| `lot.view` xe trong bãi, lượt xe | ✓ | ✓ | ✓ | ✓ |
| `pass.view` / `pass.manage` vé tháng | ✓ | ✓ | ✓ / ✓ | ✓ / |
| `time.adjust` sửa giờ vào, biển số | ✓ | ✓ | | |
| `entry.void` hủy lượt vào nhầm | ✓ | ✓ | | |
| `fee.approve` duyệt miễn phí, giảm giá, sai biển | ✓ | ✓ | | |
| `invoice.adjust` chứng từ điều chỉnh | ✓ | ✓ | | |
| `shift.own` / `shift.all` ca | ✓ | ✓ | ✓ / | |
| `report.view`, `audit.view` | ✓ | ✓ | | |
| `lot.manage` loại xe, biểu giá, khu | ✓ | ✓ | | |
| `settings.manage`, `users.manage`, `backup.manage` | ✓ | | | |

## 10. Dữ liệu (SQLite, `apps/server/src/db/migrations.ts`)
`zones`, `vehicle_types`, `zone_capacity` · `monthly_passes`, `pass_renewals` · `parking_sessions`
(UNIQUE `code`, `client_key`, `exit_client_key`; UNIQUE một phần `plate_norm` và `pass_id` khi đang trong
bãi), `session_edits` · `shifts`, `invoices` (exit / pass / adjust, `fee_json` chụp chi tiết phí), `payments`
(payment / refund / adjust) · `users`, `sessions`, `settings`, `audit_log`. Migration chỉ thêm mới.
