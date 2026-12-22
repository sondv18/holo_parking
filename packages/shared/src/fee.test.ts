// SPDX-License-Identifier: GPL-3.0-or-later
// Lõi tính phí gửi xe (docs/02-dac-ta.md mục 3, mã BR-F..). Mọi phép tính truyền múi giờ của bãi
// tường minh nên kết quả không phụ thuộc múi giờ của máy chạy test (TZ=UTC pnpm test vẫn đúng).
import { describe, expect, it } from 'vitest';
import { addMonths, computeFee, countNights, EMPTY_RATE, inWindow, localDayStart, MINUTE, normPlate, passEndDay, validateRate, type ParkingRate } from './index.ts';

const VN = 'Asia/Ho_Chi_Minh';
const at = (day: string, hhmm: string, tz = VN) => {
  const [h, m] = hhmm.split(':').map(Number);
  return localDayStart(day, tz) + (h! * 60 + m!) * MINUTE;
};
const D = '2026-12-16';

const bike: ParkingRate = { ...EMPTY_RATE, mode: 'turn', dayPrice: 5_000, nightPrice: 10_000, nightStartMin: 18 * 60, nightEndMin: 6 * 60, overnightCheckMin: 0, overnightFee: 15_000, graceMinutes: 5 };
const car: ParkingRate = { ...EMPTY_RATE, mode: 'block', firstMinutes: 120, firstPrice: 30_000, nextMinutes: 60, nextPrice: 15_000, dailyCap: 150_000, overnightCheckMin: 0, overnightFee: 0, graceMinutes: 10 };

describe('BR-F tính phí gửi xe', () => {
  it('BR-F01 vé lượt: giá ngày / giá đêm theo GIỜ VÀO', () => {
    expect(computeFee(at(D, '08:00'), at(D, '17:00'), bike, VN).total).toBe(5_000);
    // vào 19:00 (khung đêm 18:00–06:00) ra 23:00 cùng đêm
    const n = computeFee(at(D, '19:00'), at(D, '23:00'), bike, VN);
    expect(n.lines).toEqual([{ kind: 'turn_night', qty: 1, unitPrice: 10_000, amount: 10_000 }]);
    // vào 17:59 vẫn là giá ngày dù ra lúc tối
    expect(computeFee(at(D, '17:59'), at(D, '20:00'), bike, VN).total).toBe(5_000);
  });

  it('BR-F02 khung đêm qua nửa đêm', () => {
    expect(inWindow(23 * 60, 18 * 60, 6 * 60)).toBe(true);
    expect(inWindow(5 * 60 + 59, 18 * 60, 6 * 60)).toBe(true);
    expect(inWindow(6 * 60, 18 * 60, 6 * 60)).toBe(false);
    expect(inWindow(10 * 60, 0, 0)).toBe(false);
  });

  it('BR-F03 theo đoạn thời gian: block đầu + block sau làm tròn lên', () => {
    // 2 giờ đầu 30k; 2h01 → thêm 1 block 15k; 4h30 → 3 block
    expect(computeFee(at(D, '08:00'), at(D, '10:00'), car, VN).total).toBe(30_000);
    expect(computeFee(at(D, '08:00'), at(D, '10:01'), car, VN).total).toBe(45_000);
    const r = computeFee(at(D, '08:00'), at(D, '12:30'), car, VN);
    expect(r.lines).toEqual([
      { kind: 'first', qty: 1, unitPrice: 30_000, amount: 30_000 },
      { kind: 'next', qty: 3, unitPrice: 15_000, amount: 45_000 },
    ]);
  });

  it('BR-F04 trần mỗi 24 giờ: ngày đủ tính bằng trần, phần lẻ không quá trần', () => {
    // 12 giờ: 30k + 10×15k = 180k > trần 150k
    expect(computeFee(at(D, '08:00'), at(D, '20:00'), car, VN).lines).toEqual([{ kind: 'cap', qty: 1, unitPrice: 150_000, amount: 150_000 }]);
    // 1 ngày 3 giờ: 150k + (30k + 15k)
    const r = computeFee(at(D, '08:00'), at('2026-12-17', '11:00'), car, VN);
    expect(r.lines.map((l) => [l.kind, l.qty, l.amount])).toEqual([
      ['full_day', 1, 150_000],
      ['first', 1, 30_000],
      ['next', 1, 15_000],
    ]);
    expect(r.total).toBe(195_000);
  });

  it('BR-F05 qua đêm: mỗi lần qua mốc 00:00 giờ địa phương tính một đêm', () => {
    // vào 20:00 ngày 16, ra 07:00 ngày 17: 1 đêm → 10k (đêm) + 15k
    const r = computeFee(at(D, '20:00'), at('2026-12-17', '07:00'), bike, VN);
    expect(r.nights).toBe(1);
    expect(r.overnight).toBe(15_000);
    expect(r.total).toBe(25_000);
    // gửi 3 đêm
    expect(countNights(at(D, '20:00'), at('2026-12-19', '09:00'), 0, VN)).toBe(3);
    // mốc qua đêm 23:00: vào 22:00 ra 23:30 cùng ngày → 1 đêm; vào 23:10 ra 06:00 hôm sau → 0
    expect(countNights(at(D, '22:00'), at(D, '23:30'), 23 * 60, VN)).toBe(1);
    expect(countNights(at(D, '23:10'), at('2026-12-17', '06:00'), 23 * 60, VN)).toBe(0);
  });

  it('BR-F05 mốc qua đêm theo múi giờ của bãi, không theo UTC', () => {
    // 20:00 → 06:30 giờ Việt Nam: qua 00:00 giờ VN (17:00 UTC) một lần
    expect(countNights(at(D, '20:00'), at('2026-12-17', '06:30'), 0, VN)).toBe(1);
    // cùng khoảng thời gian thực, đổi múi giờ bãi sang UTC: 13:00 → 23:30 UTC, chưa qua 00:00 UTC
    expect(countNights(at(D, '20:00'), at('2026-12-17', '06:30'), 0, 'UTC')).toBe(0);
  });

  it('BR-F06 thời gian miễn phí (vào nhầm), phí mất vé vẫn thu', () => {
    const r = computeFee(at(D, '08:00'), at(D, '08:04'), bike, VN);
    expect(r).toMatchObject({ total: 0, rule: 'grace' });
    const lost = computeFee(at(D, '08:00'), at(D, '08:04'), bike, VN, 50_000);
    expect(lost.total).toBe(50_000);
    expect(lost.lost).toBe(50_000);
    expect(computeFee(at(D, '08:00'), at(D, '09:00'), bike, VN, 50_000).total).toBe(55_000);
  });

  it('BR-L03 kiểm tra biểu giá', () => {
    expect(validateRate(bike)).toBe('');
    expect(validateRate({ ...car, nextMinutes: 0 })).not.toBe('');
    expect(validateRate({ ...car, firstPrice: -1 })).not.toBe('');
  });

  it('BR-G02 chuẩn hóa biển số', () => {
    expect(normPlate('51F-123.45')).toBe('51F12345');
    expect(normPlate(' 29 b1 - 999.99 ')).toBe('29B199999');
    expect(normPlate('đ')).toBe('D');
  });

  it('BR-P03 hạn vé tháng: từ ngày + n tháng − 1 ngày, cuối tháng lấy ngày cuối', () => {
    expect(passEndDay('2026-12-16', 1)).toBe('2027-01-15');
    expect(passEndDay('2026-12-01', 3)).toBe('2027-02-28');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  });
});
