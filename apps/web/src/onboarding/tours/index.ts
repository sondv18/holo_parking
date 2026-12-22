// SPDX-License-Identifier: GPL-3.0-or-later
// Nội dung các tour của HOLO Parking. Chỉ là dữ liệu: câu tiếng Việt gốc (dịch ở ../i18n.ts) + tên data-tour.
// Thêm tour mới: viết một TourDef, thêm vào TOURS, gắn data-tour="..." vào JSX của màn tương ứng,
// thêm bản dịch tiếng Anh vào ../i18n.en.ts. onboarding.test.ts tự kiểm tra selector có trong mã nguồn.
// Quyền (perms) lấy theo menu ở components/Layout.tsx và MATRIX ở packages/shared/src/roles.ts.
import type { ChecklistItemDef, JourneyDef, TourDef, TourStep } from '../types.ts';

const HELP_STEP = {
  target: 'onb-help',
  title: 'Cần trợ giúp?',
  body: 'Nút ❓ ở góc màn hình mở hướng dẫn từ màn đang xem đến hết, hoặc chỉ màn đó. Trang Hướng dẫn trong menu cho xem lại toàn bộ hoặc tiếp tục từ chỗ dừng.',
  side: 'left',
} as const;

const NAV_STEP: TourStep = {
  target: ['nav-main', 'nav-mobile-menu'],
  title: 'Menu chính',
  body: 'Bạn chỉ thấy các màn mà vai trò được phép dùng.',
  side: 'right',
};

const LANG_STEP = {
  target: 'lang-switch',
  optional: true,
  title: 'Tiếng Việt / English',
  body: 'Đổi ngôn ngữ giao diện ngay tại đây. Lưu riêng trên từng máy.',
  side: 'top',
} as const;

const welcome: TourDef = {
  id: 'welcome',
  title: 'Chào mừng đến HOLO Parking',
  screen: 'Tổng quan',
  summary: 'Làm quen menu, ngôn ngữ và danh sách việc cần làm.',
  routes: ['/dashboard'],
  perms: ['report.view'],
  steps: [
    {
      // Neo vào tiêu đề màn Tổng quan (trang tải lười): hướng dẫn chờ màn vẽ xong rồi mới dò các bước có điều kiện
      target: 'dash-head',
      route: '/dashboard',
      side: 'bottom',
      title: 'Chào mừng đến HOLO Parking',
      body: 'Hướng dẫn sẽ đi lần lượt qua các màn chính của bãi: cài đặt, loại xe và biểu giá, khu và sức chứa, cổng vào / ra, xe trong bãi, vé tháng, ca thu ngân và báo cáo. Bấm "Tiếp" để xem, "Bỏ qua" để dừng; mở lại và tiếp tục bất cứ lúc nào ở mục Hướng dẫn.',
    },
    {
      target: ['nav-main', 'nav-mobile-menu'],
      title: 'Menu chính',
      body: 'Cổng vào / ra, xe trong bãi, lượt xe, vé tháng, ca thu ngân, bãi và biểu giá... Mỗi nhân viên chỉ thấy các màn mà vai trò được phép dùng.',
      side: 'right',
    },
    LANG_STEP,
    {
      target: 'onb-checklist',
      route: '/dashboard',
      optional: true,
      title: 'Việc cần làm để bắt đầu',
      body: 'Danh sách 6 việc tự đánh dấu khi bạn làm xong (tính từ dữ liệu của bãi). Bấm một việc để được hướng dẫn từng bước.',
      side: 'bottom',
    },
    {
      target: 'dash-stats',
      optional: true,
      title: 'Tình hình trong ngày',
      body: 'Số xe đang gửi trên sức chứa, xe qua đêm, lượt vào / ra, doanh thu vé lượt và vé tháng, số cảnh báo ở cổng. Tự cập nhật.',
      side: 'bottom',
    },
    HELP_STEP,
  ],
};

/** Chào mừng cho thu ngân cổng / bảo vệ: không có màn Tổng quan, bắt đầu ở màn Cổng vào / ra. */
const welcomeStaff: TourDef = {
  id: 'welcome-staff',
  title: 'Chào mừng đến HOLO Parking',
  screen: 'Bắt đầu',
  summary: 'Làm quen menu và ngôn ngữ.',
  routes: ['/gate'],
  roles: ['cashier', 'guard'],
  perms: ['gate.entry'],
  steps: [
    {
      route: '/gate',
      title: 'Chào mừng đến HOLO Parking',
      body: 'Hướng dẫn sẽ đi qua các màn bạn dùng hằng ngày: ghi xe vào, cho xe ra và thu tiền (với thu ngân), xem xe trong bãi, vé tháng và ca thu ngân. Bấm "Tiếp" để xem, "Bỏ qua" để dừng.',
    },
    NAV_STEP,
    LANG_STEP,
    HELP_STEP,
  ],
};

const shop: TourDef = {
  id: 'shop',
  title: 'Cài đặt bãi xe',
  screen: 'Cài đặt',
  summary: 'Tên, địa chỉ, múi giờ, tài khoản nhận chuyển khoản, vận hành cổng, in vé và phiếu thu.',
  routes: ['/settings'],
  perms: ['settings.manage'],
  steps: [
    {
      target: 'settings-shop',
      route: '/settings',
      title: 'Thông tin bãi xe',
      body: 'Điền tên bãi, địa chỉ, số điện thoại: in trên vé và phiếu thu. Múi giờ quyết định ngày, khung giá đêm, mốc qua đêm và hạn vé tháng.',
      side: 'bottom',
    },
    {
      target: 'settings-bank',
      optional: true,
      title: 'Tài khoản nhận chuyển khoản',
      body: 'Mã ngân hàng (BIN theo chuẩn VietQR), số tài khoản và tên chủ tài khoản nhận chuyển khoản của bãi.',
      side: 'top',
    },
    {
      target: 'settings-ops',
      optional: true,
      title: 'Vận hành',
      body: 'Bắt buộc mở ca trước khi thu tiền, chặn xe vào khi khu đã đầy, báo vé tháng sắp hết hạn trước bao nhiêu ngày.',
      side: 'top',
    },
    {
      target: 'settings-print',
      optional: true,
      title: 'In vé & phiếu thu',
      body: 'Khổ giấy 58 hoặc 80 mm, tự in vé khi ghi xe vào, lời chào cuối phiếu.',
      side: 'top',
    },
    {
      target: 'settings-save',
      title: 'Lưu thay đổi',
      body: 'Bấm "Lưu thay đổi" sau khi sửa. Việc này trong danh sách tự đánh dấu xong khi đã có số điện thoại hoặc địa chỉ.',
      side: 'bottom',
    },
  ],
};

const lotSetup: TourDef = {
  id: 'lot-setup',
  title: 'Loại xe, biểu giá và khu',
  screen: 'Bãi & biểu giá',
  summary: 'Loại xe với biểu giá vé lượt hoặc theo thời gian, phí qua đêm, phí mất vé, giá vé tháng; khu và sức chứa.',
  routes: ['/lot-setup'],
  perms: ['lot.manage'],
  steps: [
    {
      target: 'setup-types',
      route: '/lot-setup',
      title: 'Loại xe và biểu giá',
      body: 'Mỗi loại xe một biểu giá: vé lượt (giá ngày, giá đêm) hoặc theo thời gian (block đầu, block tiếp, trần mỗi 24 giờ). Thêm phí qua đêm, phí mất vé, giá vé tháng. Thử tính phí ngay trong form trước khi lưu. Đổi giá chỉ áp dụng cho xe vào sau đó.',
      side: 'bottom',
    },
    {
      target: 'setup-zones',
      title: 'Khu và sức chứa',
      body: 'Mỗi khu khai báo số chỗ cho từng loại xe. Khu đầy thì cổng báo và chặn xe vào (tùy cài đặt). Chưa muốn tự khai báo: vào Cài đặt > Dữ liệu & sao lưu > Tạo dữ liệu mẫu.',
      side: 'top',
    },
  ],
};

const gate: TourDef = {
  id: 'gate',
  title: 'Cổng vào / ra',
  screen: 'Cổng vào / ra',
  summary: 'Ghi xe vào, in vé; cho xe ra theo mã vé hoặc biển số, tính phí, mất vé, miễn phí có duyệt, thu tiền.',
  routes: ['/gate'],
  perms: ['gate.entry'],
  steps: [
    {
      target: 'gate-entry',
      route: '/gate',
      optional: true,
      title: 'Xe vào',
      body: 'Chọn loại xe, gõ biển số, chọn khu, chụp ảnh nếu cần rồi Enter. Phần mềm cấp mã vé 6 ký tự và in vé. Xe vé tháng còn hạn tự nhận ra theo biển số. Biển số đang có trong bãi thì không ghi vào lần hai.',
      side: 'right',
    },
    {
      target: 'gate-type',
      optional: true,
      title: 'Loại xe',
      body: 'Bấm loại xe trước khi ghi. Loại xe quyết định biểu giá và khu được phép đỗ.',
      side: 'bottom',
    },
    {
      target: 'gate-exit',
      optional: true,
      title: 'Xe ra',
      body: 'Gõ mã vé trên vé hoặc biển số rồi Enter. Vé đã dùng hoặc xe đã ra rồi thì phần mềm báo đỏ và ghi vào nhật ký, không cho ra lần hai.',
      side: 'left',
    },
    {
      target: 'gate-lookup',
      optional: true,
      title: 'Tìm xe',
      body: 'Có vé thì gõ mã vé. Khách mất vé thì gõ biển số, chọn đúng xe rồi tích Mất vé: phải ghi giấy tờ đã kiểm tra và thu phí mất vé.',
      side: 'bottom',
    },
    HELP_STEP,
  ],
};

const lot: TourDef = {
  id: 'lot',
  title: 'Xe trong bãi',
  screen: 'Xe trong bãi',
  summary: 'Sức chứa từng khu, danh sách xe đang gửi, xe qua đêm, sửa giờ vào / biển số có lý do.',
  routes: ['/lot'],
  perms: ['lot.view'],
  steps: [
    {
      target: 'lot-occupancy',
      route: '/lot',
      title: 'Sức chứa',
      body: 'Số xe đang gửi trên số chỗ của từng khu và loại xe. Vàng là gần đầy, đỏ là đã đầy.',
      side: 'bottom',
    },
    {
      target: 'lot-list',
      title: 'Xe đang gửi',
      body: 'Tìm theo mã vé hoặc biển số, lọc loại xe, khu, xe qua đêm. Bấm một xe để xem ảnh lúc vào, in lại vé; quản lý sửa giờ vào, biển số hoặc hủy lượt vào nhầm (bắt buộc ghi lý do, có lịch sử sửa).',
      side: 'top',
    },
  ],
};

const history: TourDef = {
  id: 'history',
  title: 'Lượt xe',
  screen: 'Lượt xe',
  summary: 'Mọi lượt gửi theo ngày, lọc mất vé, miễn phí, sai biển, qua đêm, vé tháng; xuất Excel.',
  routes: ['/history'],
  perms: ['lot.view'],
  steps: [
    {
      target: 'history-filter',
      route: '/history',
      title: 'Tìm và lọc lượt xe',
      body: 'Chọn khoảng ngày, trạng thái, loại xe hoặc ngoại lệ (mất vé, miễn phí, sai biển số, đã sửa giờ). Bấm "Xuất Excel" để lưu trữ.',
      side: 'bottom',
    },
    {
      target: 'history-list',
      title: 'Chi tiết lượt',
      body: 'Bấm một dòng để xem giờ vào, giờ ra, người làm, số tiền đã thu và lịch sử sửa.',
      side: 'top',
    },
  ],
};

const passes: TourDef = {
  id: 'passes',
  title: 'Vé tháng',
  screen: 'Vé tháng',
  summary: 'Đăng ký xe vé tháng, bán và gia hạn có thu tiền, hủy vé, theo dõi vé sắp hết hạn.',
  routes: ['/passes'],
  perms: ['pass.view'],
  steps: [
    {
      target: 'pass-new',
      route: '/passes',
      optional: true,
      title: 'Bán vé tháng',
      body: 'Nhập biển số, loại xe, chủ xe, ngày bắt đầu và số tháng. Tiền thu vào ca của bạn. Một biển số chỉ có một vé tháng còn hiệu lực.',
      side: 'bottom',
    },
    {
      target: 'pass-list',
      title: 'Danh sách vé tháng',
      body: 'Lọc còn hiệu lực, sắp hết hạn, hết hạn. Bấm một vé để gia hạn (nối tiếp hạn cũ) hoặc hủy (bắt buộc ghi lý do). Xe vé tháng ra vào cổng không phải trả phí cho tới hết hạn.',
      side: 'top',
    },
  ],
};

const shifts: TourDef = {
  id: 'shifts',
  title: 'Ca thu ngân',
  screen: 'Ca thu ngân',
  summary: 'Mở ca với tiền đầu ca, đóng ca, đối soát tiền mặt và bàn giao xe trong bãi.',
  routes: ['/shifts'],
  perms: ['shift.own'],
  steps: [
    {
      target: 'shifts-mine',
      route: '/shifts',
      title: 'Ca của tôi',
      body: 'Đầu ca nhập tiền mặt đầu ca rồi "Mở ca" (bãi bật bắt buộc mở ca thì phải có ca mới thu tiền được). Cuối ca "Đóng ca & đối soát": đếm tiền mặt, phần mềm so với số phải có và báo số xe còn trong bãi để bàn giao.',
      side: 'bottom',
    },
    {
      target: 'shifts-history',
      title: 'Lịch sử ca',
      body: 'Từng ca: thu theo hình thức, tiền mặt phải có, đếm được, chênh lệch. Quản lý xem và đóng ca của mọi thu ngân.',
      side: 'top',
    },
  ],
};

const invoices: TourDef = {
  id: 'invoices',
  title: 'Phiếu thu',
  screen: 'Phiếu thu',
  summary: 'Tìm phiếu thu phí gửi xe, vé tháng; in lại; lập chứng từ điều chỉnh có lý do.',
  routes: ['/invoices'],
  perms: ['gate.exit'],
  steps: [
    {
      target: 'invoices-filter',
      route: '/invoices',
      title: 'Tìm phiếu thu',
      body: 'Tìm theo mã phiếu hoặc biển số; lọc theo khoảng ngày và loại (phí gửi xe, vé tháng, điều chỉnh).',
      side: 'bottom',
    },
    {
      target: 'invoices-list',
      title: 'Xem và điều chỉnh',
      body: 'Bấm "Xem" để xem lại hoặc in. Phiếu đã chốt không sửa được: người có quyền bấm "Điều chỉnh" để lập chứng từ liên kết (số âm là hoàn tiền, số dương là thu thêm), bắt buộc ghi lý do.',
      side: 'top',
    },
  ],
};

const reports: TourDef = {
  id: 'reports',
  title: 'Báo cáo',
  screen: 'Báo cáo',
  summary: 'Doanh thu vé lượt, vé tháng, mất vé, qua đêm; lượt vào / ra, công suất cao nhất, ngoại lệ ở cổng; xuất Excel.',
  routes: ['/reports'],
  perms: ['report.view'],
  steps: [
    {
      target: 'reports-filter',
      route: '/reports',
      title: 'Chọn ngày và xuất Excel',
      body: 'Chọn khoảng ngày; bấm "Xuất Excel" để lưu trữ hoặc gửi kế toán.',
      side: 'bottom',
    },
    {
      target: 'reports-stats',
      optional: true,
      title: 'Số liệu chính',
      body: 'Tổng thu, vé lượt (kèm phí mất vé và qua đêm), vé tháng, giảm giá và điều chỉnh.',
      side: 'bottom',
    },
    {
      target: 'reports-days',
      optional: true,
      title: 'Theo ngày',
      body: 'Lượt vào, ra, số xe cao nhất cùng lúc (và % sức chứa), doanh thu từng ngày. Bên cạnh là lượt vào theo khung giờ, theo loại xe, ngoại lệ ở cổng và các ca thu ngân.',
      side: 'top',
    },
  ],
};

const users: TourDef = {
  id: 'users',
  title: 'Nhân viên',
  summary: 'Tài khoản nhân viên và vai trò.',
  routes: ['/users'],
  perms: ['users.manage'],
  steps: [
    {
      target: 'users-add',
      route: '/users',
      title: 'Thêm tài khoản',
      body: 'Mỗi nhân viên một tài khoản riêng. Vai trò quyết định màn được dùng: quản lý, thu ngân cổng, bảo vệ.',
      side: 'bottom',
    },
    {
      target: 'users-list',
      optional: true,
      title: 'Sửa, khóa tài khoản',
      body: 'Bấm "Sửa" để đổi vai trò, đặt lại mật khẩu. Nhân viên nghỉ thì bỏ "Đang hoạt động" để khóa, lịch sử thao tác vẫn giữ.',
      side: 'top',
    },
  ],
};

const audit: TourDef = {
  id: 'audit',
  title: 'Nhật ký thao tác',
  summary: 'Ai làm gì, lúc nào: cảnh báo cổng, sửa giờ vào, miễn phí, giảm giá, vé tháng, điều chỉnh phiếu, đổi biểu giá...',
  routes: ['/audit'],
  perms: ['audit.view'],
  steps: [
    {
      target: 'audit-filter',
      route: '/audit',
      title: 'Lọc thao tác',
      body: 'Chọn loại thao tác (vd. Cảnh báo cổng), gõ từ khóa hoặc tên người làm, chọn khoảng ngày.',
      side: 'bottom',
    },
    {
      target: 'audit-list',
      title: 'Danh sách thao tác',
      body: 'Mỗi dòng: thời điểm, người làm, thao tác và chi tiết. Dùng để đối chiếu khi có chênh lệch tiền hoặc nghi dùng lại vé.',
      side: 'top',
    },
  ],
};

export const TOURS: TourDef[] = [welcome, welcomeStaff, shop, lotSetup, gate, lot, history, passes, shifts, invoices, reports, users, audit];

/**
 * Hành trình đầy đủ theo thứ tự nghiệp vụ bãi xe: cài đặt → loại xe, biểu giá, khu → cổng vào / ra → xe trong bãi
 * → lượt xe → vé tháng → ca thu ngân → phiếu thu → báo cáo.
 * Màn người dùng không có quyền thì tự bỏ qua (bảo vệ: Bắt đầu → Cổng → Xe trong bãi → Lượt xe → Vé tháng).
 */
export const FULL_JOURNEY: JourneyDef = {
  id: 'journey-full',
  title: 'Hướng dẫn đầy đủ',
  summary: 'Đi lần lượt qua các màn chính, từ cài đặt, loại xe và biểu giá, khu tới cổng vào / ra, xe trong bãi, vé tháng, ca thu ngân, phiếu thu và báo cáo.',
  tourIds: ['welcome', 'welcome-staff', 'shop', 'lot-setup', 'gate', 'lot', 'history', 'passes', 'shifts', 'invoices', 'reports'],
  autoStartRoles: ['owner'],
};
export const JOURNEYS: JourneyDef[] = [FULL_JOURNEY];

/** Checklist người mới (chỉ hiện cho chủ bãi, xem CHECKLIST_PERM). Tính từ dữ liệu thật (facts.ts), trừ việc xem báo cáo. */
export const CHECKLIST: ChecklistItemDef[] = [
  { id: 'shop-info', title: 'Điền thông tin bãi xe', tourId: 'shop', fact: 'shopInfo' },
  { id: 'types', title: 'Khai báo loại xe và biểu giá', tourId: 'lot-setup', fact: 'hasTypes' },
  { id: 'zones', title: 'Khai báo khu và sức chứa', tourId: 'lot-setup', fact: 'hasZones' },
  { id: 'first-entry', title: 'Ghi xe vào đầu tiên', tourId: 'gate', fact: 'hasEntry' },
  { id: 'first-exit', title: 'Cho xe ra và thu tiền lần đầu', tourId: 'gate', fact: 'hasExit' },
  { id: 'reports', title: 'Xem báo cáo', tourId: 'reports', events: ['visit:/reports'] },
];

/** Quyền cần có để thấy checklist người mới (chủ bãi). */
export const CHECKLIST_PERM = 'settings.manage';
