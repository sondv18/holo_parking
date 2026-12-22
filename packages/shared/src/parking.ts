// SPDX-License-Identifier: GPL-3.0-or-later
// Schema dữ liệu vào (Zod) và DTO trả về cho nghiệp vụ bãi gửi xe: khu, loại xe & biểu giá, lượt gửi
// (vào / ra, mất vé, sai biển, miễn phí có duyệt, sửa giờ), vé tháng, phiếu thu, ca thu ngân, báo cáo.
// Tiền là số nguyên đồng; thời gian là mili-giây UTC; ngày vé tháng là ngày địa phương yyyy-mm-dd.
import { z } from 'zod';
import type { FeeResult, ParkingRate } from './fee.ts';

const str = (max: number) => z.string().trim().max(max);
const money = z.coerce.number().int().min(0).max(1_000_000_000);
const reason = str(200).min(3, 'Nhập lý do (tối thiểu 3 ký tự)');
const minuteOfDay = z.coerce.number().int().min(0).max(1440);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = z.string().regex(DAY_RE, 'Ngày không hợp lệ');

export const PAY_METHODS = ['cash', 'transfer', 'card'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export const PAY_METHOD_LABELS: Record<PayMethod, string> = { cash: 'Tiền mặt', transfer: 'Chuyển khoản', card: 'Thẻ' };

// ---------- biểu giá & loại xe
export const RateInput = z.object({
  mode: z.enum(['turn', 'block']).default('turn'),
  dayPrice: money.default(0),
  nightPrice: money.default(0),
  nightStartMin: minuteOfDay.default(18 * 60),
  nightEndMin: minuteOfDay.default(6 * 60),
  firstMinutes: z.coerce.number().int().min(1).max(1440).default(60),
  firstPrice: money.default(0),
  nextMinutes: z.coerce.number().int().min(1).max(1440).default(60),
  nextPrice: money.default(0),
  dailyCap: money.default(0),
  graceMinutes: z.coerce.number().int().min(0).max(240).default(0),
  overnightCheckMin: z.coerce.number().int().min(0).max(1439).default(0),
  overnightFee: money.default(0),
});

export const VehicleTypeInput = z.object({
  name: str(60).min(1, 'Nhập tên loại xe'),
  /** Mã ngắn in trên vé, vd XM, OTO. */
  code: str(8).default(''),
  /** Xe phải có biển số (xe đạp thì tắt). */
  requirePlate: z.boolean().default(true),
  /** Phí phạt mất vé (cộng thêm vào phí gửi). */
  lostTicketFee: money.default(0),
  /** Giá vé tháng gợi ý mỗi tháng. */
  monthlyPrice: money.default(0),
  rate: RateInput,
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
});
export interface VehicleTypeDto {
  id: string;
  name: string;
  code: string;
  requirePlate: boolean;
  lostTicketFee: number;
  monthlyPrice: number;
  rate: ParkingRate;
  sort: number;
  active: boolean;
}

// ---------- khu & sức chứa
export const ZoneInput = z.object({
  name: str(80).min(1, 'Nhập tên khu'),
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
  /** Sức chứa theo loại xe; loại không khai báo = 0 (không nhận loại xe đó ở khu này). */
  capacities: z.array(z.object({ typeId: str(64).min(1), capacity: z.coerce.number().int().min(0).max(100_000) })).max(50).default([]),
});
export interface ZoneDto {
  id: string;
  name: string;
  sort: number;
  active: boolean;
  capacities: { typeId: string; capacity: number }[];
}
export interface OccupancyDto {
  zoneId: string;
  zoneName: string;
  typeId: string;
  typeName: string;
  capacity: number;
  inLot: number;
}

// ---------- lượt gửi
export type ParkingStatus = 'in' | 'out' | 'void';
export const EntryInput = z.object({
  clientKey: str(64).min(1),
  typeId: str(64).min(1, 'Chọn loại xe'),
  zoneId: str(64).min(1, 'Chọn khu'),
  plate: str(20).default(''),
  /** Ảnh chụp lúc vào: data URL JPEG/PNG/WebP (giao diện đã thu nhỏ). */
  photo: z.string().max(3_000_000).default(''),
  note: str(200).default(''),
  /** Khu đã đầy vẫn cho vào (ghi nhật ký). */
  force: z.boolean().default(false),
});
export const LookupQuery = z.object({ code: str(20).default(''), plate: str(20).default('') });
/** Người duyệt (quản lý) nhập tài khoản ngay tại cổng: miễn phí, giảm giá, cho ra khi sai biển. */
export const ApproverInput = z.object({ username: str(60).min(1), password: z.string().min(1).max(200) });
export const ExitInput = z.object({
  clientKey: str(64).min(1),
  /** Biển số đọc được lúc ra để đối chiếu. */
  exitPlate: str(20).default(''),
  lost: z.boolean().default(false),
  /** Mất vé: ghi giấy tờ đã kiểm (đăng ký xe, CCCD…). */
  lostNote: str(200).default(''),
  /** Biển lúc ra khác lúc vào: lý do cho ra. */
  mismatchNote: str(200).default(''),
  waive: z.boolean().default(false),
  waiveReason: str(200).default(''),
  discount: money.default(0),
  discountReason: str(200).default(''),
  approver: ApproverInput.optional(),
  payments: z.array(z.object({ method: z.enum(PAY_METHODS), amount: money })).max(5).default([]),
  note: str(200).default(''),
});
export const QuoteQuery = z.object({ lost: z.enum(['0', '1']).default('0') });
export const EditEntryTimeInput = z.object({ enteredAt: z.coerce.number().int().min(0), reason });
export const VoidEntryInput = z.object({ reason });
export const EditPlateInput = z.object({ plate: str(20).default(''), reason });

export interface TimeEditDto {
  id: string;
  field: 'entry' | 'plate';
  oldValue: string;
  newValue: string;
  reason: string;
  userName: string;
  createdAt: number;
}
export interface ParkingSessionDto {
  id: string;
  code: string;
  status: ParkingStatus;
  kind: 'ticket' | 'pass';
  passId: string | null;
  passCode: string;
  passHolder: string;
  typeId: string;
  typeName: string;
  zoneId: string;
  zoneName: string;
  plate: string;
  hasPhoto: boolean;
  note: string;
  enteredAt: number;
  enteredByName: string;
  exitedAt: number | null;
  exitedByName: string;
  exitPlate: string;
  lost: boolean;
  waived: boolean;
  plateMismatch: boolean;
  /** Đã qua ít nhất một đêm (tính tới lúc ra hoặc hiện tại). */
  nights: number;
  total: number;
  invoiceId: string | null;
  voidReason: string;
  edits: TimeEditDto[];
}
/** Phí tạm tính tại cổng ra (tính tới serverNow). */
export interface QuoteDto {
  serverNow: number;
  session: ParkingSessionDto;
  fee: FeeResult;
  /** Vé tháng: ngày hết hạn và còn hiệu lực lúc ra không. */
  passValidTo: string;
  passValid: boolean;
}
export interface ExitResultDto {
  session: ParkingSessionDto;
  invoice: InvoiceDto | null;
}
export const SessionQuery = z.object({
  q: str(30).default(''),
  status: z.enum(['', 'in', 'out', 'void']).default(''),
  typeId: str(64).default(''),
  zoneId: str(64).default(''),
  flag: z.enum(['', 'lost', 'waived', 'mismatch', 'overnight', 'pass', 'edited']).default(''),
  from: str(10).default(''),
  to: str(10).default(''),
  limit: z.coerce.number().int().min(1).max(2000).default(200),
});

// ---------- vé tháng
export const PassInput = z.object({
  plate: str(20).min(1, 'Nhập biển số'),
  typeId: str(64).min(1, 'Chọn loại xe'),
  holderName: str(100).min(1, 'Nhập tên chủ xe'),
  phone: str(20).default(''),
  note: str(200).default(''),
});
export const PassCreateInput = PassInput.extend({
  clientKey: str(64).min(1),
  fromDay: day,
  months: z.coerce.number().int().min(1).max(24),
  amount: money,
  method: z.enum(PAY_METHODS).default('cash'),
});
export const PassRenewInput = z.object({
  clientKey: str(64).min(1),
  months: z.coerce.number().int().min(1).max(24),
  amount: money,
  method: z.enum(PAY_METHODS).default('cash'),
});
export const PassCancelInput = z.object({ reason });
export const PassQuery = z.object({
  q: str(40).default(''),
  status: z.enum(['', 'active', 'expiring', 'expired', 'cancelled']).default(''),
  typeId: str(64).default(''),
});
export type PassState = 'active' | 'expiring' | 'expired' | 'cancelled' | 'future';
export interface PassRenewalDto {
  id: string;
  months: number;
  fromDay: string;
  toDay: string;
  amount: number;
  invoiceId: string | null;
  userName: string;
  createdAt: number;
}
export interface PassDto {
  id: string;
  code: string;
  plate: string;
  typeId: string;
  typeName: string;
  holderName: string;
  phone: string;
  note: string;
  validFrom: string;
  validTo: string;
  state: PassState;
  /** Số ngày còn lại tới hết hạn (âm = đã hết). */
  daysLeft: number;
  inLot: boolean;
  visits: number;
  cancelReason: string;
  renewals: PassRenewalDto[];
  createdAt: number;
}

// ---------- phiếu thu (phí gửi xe, vé tháng) và chứng từ điều chỉnh
export type InvoiceKind = 'exit' | 'pass' | 'adjust';
export interface InvoicePaymentDto {
  method: PayMethod;
  amount: number;
  createdAt: number;
}
export interface InvoiceDto {
  id: string;
  code: string;
  kind: InvoiceKind;
  refCode: string;
  refInvoiceId: string | null;
  sessionId: string | null;
  sessionCode: string;
  passId: string | null;
  plate: string;
  typeName: string;
  enteredAt: number | null;
  exitedAt: number | null;
  fee: FeeResult | null;
  feeAmount: number;
  discount: number;
  discountReason: string;
  waived: boolean;
  approvedByName: string;
  total: number;
  note: string;
  payments: InvoicePaymentDto[];
  adjustments: { id: string; code: string; total: number; note: string; createdAt: number }[];
  cashierName: string;
  createdAt: number;
  serverNow: number;
}
export const InvoiceAdjustInput = z.object({
  clientKey: str(64).min(1),
  amount: z.coerce.number().int().min(-1_000_000_000).max(1_000_000_000).refine((v) => v !== 0, 'Số tiền điều chỉnh khác 0'),
  method: z.enum(PAY_METHODS),
  reason,
});
export const InvoiceQuery = z.object({
  q: str(60).default(''),
  from: str(10).default(''),
  to: str(10).default(''),
  kind: z.enum(['', 'exit', 'pass', 'adjust']).default(''),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export interface InvoiceRowDto {
  id: string;
  code: string;
  kind: InvoiceKind;
  refCode: string;
  plate: string;
  typeName: string;
  feeAmount: number;
  discount: number;
  waived: boolean;
  total: number;
  cashierName: string;
  createdAt: number;
}

// ---------- ca thu ngân
export const OpenShiftInput = z.object({ openingCash: money.default(0), note: str(200).default('') });
export const CloseShiftInput = z.object({ countedCash: money, note: str(200).default('') });
export interface ShiftDto {
  id: string;
  userId: string;
  userName: string;
  status: 'open' | 'closed';
  openedAt: number;
  closedAt: number | null;
  openingCash: number;
  /** Thu − chi theo hình thức trong ca. */
  byMethod: Record<PayMethod, number>;
  /** Số lượt cho ra có thu / không thu, số vé tháng bán / gia hạn trong ca. */
  exits: number;
  freeExits: number;
  passSales: number;
  expectedCash: number;
  countedCash: number | null;
  diff: number | null;
  note: string;
  /** Xe còn trong bãi lúc xem / đóng ca (bàn giao ca). */
  vehiclesInLot: number;
}

// ---------- báo cáo
export const ReportQuery = z.object({ from: str(10).min(10), to: str(10).min(10) });
export interface DashboardDto {
  serverNow: number;
  inLot: number;
  capacity: number;
  occupancy: OccupancyDto[];
  entriesToday: number;
  exitsToday: number;
  overnightInLot: number;
  revenueToday: number;
  ticketRevenueToday: number;
  passRevenueToday: number;
  activePasses: number;
  expiringPasses: PassDto[];
  /** Cảnh báo cổng hôm nay: dùng lại vé, ra hai lần, vé tháng đang trong bãi, mất vé, sai biển. */
  alertsToday: number;
  byHour: { hour: number; entries: number; exits: number }[];
}
export interface ReportDto {
  from: string;
  to: string;
  revenue: { tickets: number; lostFees: number; overnight: number; passes: number; discount: number; adjust: number; total: number; exits: number; freeExits: number };
  byDay: { day: string; entries: number; exits: number; tickets: number; passes: number; total: number; peak: number; capacity: number }[];
  byType: { typeName: string; entries: number; exits: number; amount: number; avgMs: number }[];
  byHour: { hour: number; entries: number }[];
  exceptions: { lost: number; waived: number; mismatch: number; edits: number; voids: number; reuse: number; doubleExit: number; passback: number };
  shifts: ShiftDto[];
}
export const AuditQuery = z.object({ q: str(60).default(''), action: str(40).default(''), from: str(10).default(''), to: str(10).default(''), limit: z.coerce.number().int().min(1).max(500).default(200) });
export interface AuditRowDto {
  id: string;
  userName: string;
  action: string;
  entityType: string;
  entityId: string;
  meta: unknown;
  createdAt: number;
}

/** Các hành động nhật ký là cảnh báo cổng. */
export const GATE_ALERT_ACTIONS = ['gate.ticket_reuse', 'gate.double_exit', 'gate.passback', 'gate.mismatch', 'gate.lost', 'gate.zone_full'] as const;
