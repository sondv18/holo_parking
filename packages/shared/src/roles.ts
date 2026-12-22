// SPDX-License-Identifier: GPL-3.0-or-later
// Vai trò và quyền trong bãi gửi xe (docs/02-dac-ta.md mục 9 Phân quyền).

export type SystemRole = 'owner' | 'manager' | 'cashier' | 'guard';
export const SYSTEM_ROLES: SystemRole[] = ['owner', 'manager', 'cashier', 'guard'];

export const ROLE_LABELS: Record<SystemRole, string> = {
  owner: 'Chủ bãi',
  manager: 'Quản lý',
  cashier: 'Thu ngân cổng',
  guard: 'Bảo vệ',
};

/** Quyền trong bãi gửi xe. Giao diện ẩn/hiện theo quyền; máy chủ luôn kiểm lại. */
export type Permission =
  | 'gate.entry' // ghi xe vào, in vé
  | 'gate.exit' // cho xe ra, thu phí gửi
  | 'lot.view' // xem xe trong bãi, lịch sử lượt gửi
  | 'time.adjust' // sửa giờ vào / biển số (bắt buộc lý do)
  | 'entry.void' // hủy lượt vào nhầm
  | 'fee.approve' // duyệt miễn phí, giảm giá, cho ra khi sai biển
  | 'pass.view' // xem vé tháng
  | 'pass.manage' // tạo, gia hạn, hủy vé tháng (thu tiền)
  | 'invoice.adjust' // chứng từ điều chỉnh cho phiếu thu đã chốt
  | 'shift.own' // mở / đóng ca của mình
  | 'shift.all' // xem / đóng ca mọi thu ngân
  | 'report.view' // tổng quan, báo cáo, xuất Excel
  | 'audit.view' // nhật ký thao tác
  | 'lot.manage' // khu, sức chứa, loại xe, biểu giá
  | 'backup.manage' // sao lưu
  | 'settings.manage' // cài đặt bãi
  | 'users.manage'; // tài khoản đăng nhập

const ALL: Permission[] = [
  'gate.entry',
  'gate.exit',
  'lot.view',
  'time.adjust',
  'entry.void',
  'fee.approve',
  'pass.view',
  'pass.manage',
  'invoice.adjust',
  'shift.own',
  'shift.all',
  'report.view',
  'audit.view',
  'lot.manage',
  'backup.manage',
  'settings.manage',
  'users.manage',
];

const MATRIX: Record<SystemRole, Permission[]> = {
  owner: ALL,
  manager: ALL.filter((p) => p !== 'settings.manage' && p !== 'users.manage' && p !== 'backup.manage'),
  cashier: ['gate.entry', 'gate.exit', 'lot.view', 'pass.view', 'pass.manage', 'shift.own'],
  guard: ['gate.entry', 'lot.view', 'pass.view'],
};

export function roleCan(role: SystemRole, p: Permission): boolean {
  return MATRIX[role]?.includes(p) ?? false;
}

export function permissionsOf(role: SystemRole): Permission[] {
  return [...(MATRIX[role] ?? [])];
}

export const isOwner = (r: SystemRole) => r === 'owner';
