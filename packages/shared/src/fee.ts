// SPDX-License-Identifier: GPL-3.0-or-later
// LÕI TÍNH PHÍ GỬI XE — hàm thuần, không phụ thuộc cơ sở dữ liệu, dùng chung cho máy chủ và giao diện.
// Quy tắc ở docs/02-dac-ta.md mục 3 (BR-F..). Giờ vào / ra là mili-giây UTC; khung ngày / đêm và mốc
// "qua đêm" là giờ ĐỊA PHƯƠNG theo múi giờ cấu hình của bãi (tham số tz; trống = múi giờ máy).
import { localClock, localDayStart, MINUTE, nextDay } from './timing.ts';

export const DAY_MS = 24 * 60 * MINUTE;

/** Tính theo lượt (giá ngày / giá đêm theo giờ vào) hoặc theo đoạn thời gian (block đầu + các block sau, trần mỗi 24 giờ). */
export type FeeMode = 'turn' | 'block';

export interface ParkingRate {
  mode: FeeMode;
  /** Vé lượt: giá khi xe vào ban ngày / ban đêm. */
  dayPrice: number;
  nightPrice: number;
  /** Khung đêm theo phút trong ngày [nightStartMin, nightEndMin); start > end nghĩa là qua nửa đêm (vd 18:00 → 06:00). start = end: không có khung đêm. */
  nightStartMin: number;
  nightEndMin: number;
  /** Theo đoạn thời gian: block đầu (phút, giá) rồi mỗi block sau (phút, giá). */
  firstMinutes: number;
  firstPrice: number;
  nextMinutes: number;
  nextPrice: number;
  /** Trần mỗi 24 giờ gửi liên tục (0 = không giới hạn). */
  dailyCap: number;
  /** Ra trong số phút này thì miễn phí (vào nhầm, quay đầu). 0 = tắt. */
  graceMinutes: number;
  /** Mốc qua đêm (phút trong ngày, vd 0 = 00:00): mỗi lần xe còn trong bãi lúc qua mốc này tính 1 đêm. */
  overnightCheckMin: number;
  /** Phụ thu mỗi đêm (0 = không thu). */
  overnightFee: number;
}

export type FeeLineKind = 'turn_day' | 'turn_night' | 'first' | 'next' | 'full_day' | 'cap' | 'overnight' | 'lost';

export interface FeeLine {
  kind: FeeLineKind;
  qty: number;
  unitPrice: number;
  amount: number;
}

export interface FeeResult {
  /** Thời gian gửi tính phí (ms). */
  durationMs: number;
  /** Số đêm (số lần qua mốc qua đêm). */
  nights: number;
  lines: FeeLine[];
  /** Phí gửi (chưa gồm qua đêm, mất vé). */
  base: number;
  overnight: number;
  lost: number;
  total: number;
  /** 'grace': ra trong thời gian miễn phí; 'pass': trong hiệu lực vé tháng; '' bình thường. */
  rule: '' | 'grace' | 'pass';
}

export const EMPTY_RATE: ParkingRate = {
  mode: 'turn',
  dayPrice: 0,
  nightPrice: 0,
  nightStartMin: 18 * 60,
  nightEndMin: 6 * 60,
  firstMinutes: 60,
  firstPrice: 0,
  nextMinutes: 60,
  nextPrice: 0,
  dailyCap: 0,
  graceMinutes: 0,
  overnightCheckMin: 0,
  overnightFee: 0,
};

/** Phút trong ngày có nằm trong khung [start, end) không; khung qua nửa đêm khi start > end (BR-F02). */
export function inWindow(minute: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** Số lần mốc qua đêm (giờ địa phương) rơi vào (from, to] — số đêm xe nằm trong bãi (BR-F05). */
export function countNights(from: number, to: number, checkMin: number, tz?: string): number {
  if (!(to > from)) return 0;
  let day = localClock(from, tz).day;
  let n = 0;
  for (let i = 0; i < 5000; i++) {
    const cp = localDayStart(day, tz) + checkMin * MINUTE;
    if (cp > to) break;
    if (cp > from) n++;
    day = nextDay(day);
  }
  return n;
}

/** Phí theo đoạn thời gian cho một khoảng ms (chưa áp trần): block đầu + số block sau (làm tròn lên) (BR-F03). */
export function blockLines(ms: number, r: ParkingRate): FeeLine[] {
  if (ms <= 0) return [];
  const first = Math.max(1, r.firstMinutes) * MINUTE;
  const lines: FeeLine[] = [{ kind: 'first', qty: 1, unitPrice: r.firstPrice, amount: r.firstPrice }];
  if (ms > first) {
    const step = Math.max(1, r.nextMinutes) * MINUTE;
    const n = Math.ceil((ms - first) / step);
    lines.push({ kind: 'next', qty: n, unitPrice: r.nextPrice, amount: n * r.nextPrice });
  }
  return lines;
}

const sum = (lines: FeeLine[]) => lines.reduce((n, l) => n + l.amount, 0);

/**
 * Tính phí một lượt gửi (BR-F01..F06):
 * - dưới thời gian miễn phí: 0đ (vẫn thu phí mất vé nếu có);
 * - theo lượt: giá ngày hoặc giá đêm theo GIỜ VÀO;
 * - theo đoạn thời gian: block đầu + các block sau; có trần ngày thì mỗi 24 giờ đủ tính bằng trần, phần lẻ
 *   tính lại từ block đầu nhưng không quá trần;
 * - cộng phụ thu mỗi đêm (mốc qua đêm theo giờ địa phương) và phí mất vé.
 */
export function computeFee(enteredAt: number, exitAt: number, r: ParkingRate, tz?: string, lostFee = 0): FeeResult {
  const durationMs = Math.max(0, exitAt - enteredAt);
  const lines: FeeLine[] = [];
  let rule: FeeResult['rule'] = '';
  let nights = 0;
  if (r.graceMinutes > 0 && durationMs < r.graceMinutes * MINUTE) {
    rule = 'grace';
  } else {
    if (r.mode === 'turn') {
      const night = inWindow(localClock(enteredAt, tz).minute, r.nightStartMin, r.nightEndMin);
      lines.push(night ? { kind: 'turn_night', qty: 1, unitPrice: r.nightPrice, amount: r.nightPrice } : { kind: 'turn_day', qty: 1, unitPrice: r.dayPrice, amount: r.dayPrice });
    } else if (r.dailyCap > 0) {
      const full = Math.floor(durationMs / DAY_MS);
      const rem = durationMs - full * DAY_MS;
      if (full > 0) lines.push({ kind: 'full_day', qty: full, unitPrice: r.dailyCap, amount: full * r.dailyCap });
      const remLines = blockLines(rem, r);
      if (sum(remLines) > r.dailyCap) lines.push({ kind: 'cap', qty: 1, unitPrice: r.dailyCap, amount: r.dailyCap });
      else lines.push(...remLines);
    } else {
      lines.push(...blockLines(durationMs, r));
    }
    nights = countNights(enteredAt, exitAt, r.overnightCheckMin, tz);
    if (nights > 0 && r.overnightFee > 0) lines.push({ kind: 'overnight', qty: nights, unitPrice: r.overnightFee, amount: nights * r.overnightFee });
  }
  if (lostFee > 0) lines.push({ kind: 'lost', qty: 1, unitPrice: lostFee, amount: lostFee });
  const overnight = sum(lines.filter((l) => l.kind === 'overnight'));
  const lost = sum(lines.filter((l) => l.kind === 'lost'));
  const total = sum(lines);
  return { durationMs, nights, lines, base: total - overnight - lost, overnight, lost, total, rule };
}

/** Kiểm tra biểu giá; trả câu lỗi hoặc '' (BR-L03). */
export function validateRate(r: ParkingRate): string {
  const prices = [r.dayPrice, r.nightPrice, r.firstPrice, r.nextPrice, r.dailyCap, r.overnightFee];
  if (prices.some((p) => !Number.isInteger(p) || p < 0)) return 'Giá phải là số nguyên không âm';
  if (r.mode === 'block' && (r.firstMinutes < 1 || r.nextMinutes < 1)) return 'Độ dài block tối thiểu 1 phút';
  for (const m of [r.nightStartMin, r.nightEndMin]) if (m < 0 || m > 1440) return 'Khung giờ không hợp lệ';
  if (r.overnightCheckMin < 0 || r.overnightCheckMin > 1439) return 'Mốc qua đêm không hợp lệ';
  if (r.graceMinutes < 0) return 'Thời gian miễn phí không hợp lệ';
  return '';
}

/** Chuẩn hóa biển số để so khớp: bỏ dấu, khoảng trắng, chấm, gạch; chữ in hoa (BR-G02). "51F-123.45" → "51F12345". */
export function normPlate(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const dayIdx = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return Math.floor(Date.UTC(y!, (m ?? 1) - 1, d ?? 1) / DAY_MS);
};
const idxDay = (i: number) => new Date(i * DAY_MS).toISOString().slice(0, 10);

/** Cộng n ngày vào ngày yyyy-mm-dd (n âm để lùi). */
export function addDays(day: string, n: number): string {
  return idxDay(dayIdx(day) + n);
}

/** Cộng n tháng; ngày vượt cuối tháng thì lấy ngày cuối tháng (31/01 + 1 tháng = 28/02). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const total = y! * 12 + (m! - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d!, last)).padStart(2, '0')}`;
}

/** Số ngày từ a tới b (b − a). */
export function daysBetween(a: string, b: string): number {
  return dayIdx(b) - dayIdx(a);
}

/** Ngày hết hạn của vé tháng mua n tháng kể từ ngày from: from + n tháng − 1 ngày (BR-P03). */
export function passEndDay(from: string, months: number): string {
  return addDays(addMonths(from, months), -1);
}
