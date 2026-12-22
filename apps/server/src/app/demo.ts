// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ liệu mẫu để dùng thử: loại xe + biểu giá (xe máy vé lượt ngày/đêm, ô tô theo block có trần ngày, xe đạp),
// khu + sức chứa, vài vé tháng, vài xe đang gửi (có xe qua đêm). Biển số mẫu dùng mã tỉnh 00 (không có thật).
// Chỉ chủ bãi tạo được và chỉ khi CHƯA có loại xe nào (không ghi đè dữ liệu thật).
import { addDays, normPlate, passEndDay } from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import { conflict } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { nextSeq } from './common.ts';
import { saveType, saveZone } from './lot.ts';
import { enter } from './parking.ts';
import { requirePerm } from './perm.ts';
import { shopDay } from './shop.ts';

const H = (h: number) => h * 60;
const HOUR = 3_600_000;

export function seedDemo(ctx: AppContext, actor: Actor): { types: number; vehicles: number } {
  requirePerm(actor, 'settings.manage');
  if (ctx.db.get('SELECT 1 FROM vehicle_types LIMIT 1')) throw conflict('HAS_DATA', 'Bãi đã có loại xe, không tạo dữ liệu mẫu');
  const base = { nightStartMin: H(18), nightEndMin: H(6), overnightCheckMin: 0, firstMinutes: 60, firstPrice: 0, nextMinutes: 60, nextPrice: 0, dailyCap: 0, dayPrice: 0, nightPrice: 0 };
  const moto = saveType(ctx, actor, null, {
    name: 'Xe máy',
    code: 'XM',
    requirePlate: true,
    lostTicketFee: 50_000,
    monthlyPrice: 120_000,
    rate: { ...base, mode: 'turn', dayPrice: 5_000, nightPrice: 10_000, graceMinutes: 5, overnightFee: 15_000 },
    sort: 1,
    active: true,
  });
  const car = saveType(ctx, actor, null, {
    name: 'Ô tô',
    code: 'OTO',
    requirePlate: true,
    lostTicketFee: 200_000,
    monthlyPrice: 1_500_000,
    rate: { ...base, mode: 'block', firstMinutes: 120, firstPrice: 30_000, nextMinutes: 60, nextPrice: 15_000, dailyCap: 150_000, graceMinutes: 10, overnightFee: 20_000 },
    sort: 2,
    active: true,
  });
  const bike = saveType(ctx, actor, null, {
    name: 'Xe đạp',
    code: 'XD',
    requirePlate: false,
    lostTicketFee: 20_000,
    monthlyPrice: 50_000,
    rate: { ...base, mode: 'turn', dayPrice: 2_000, nightPrice: 3_000, graceMinutes: 5, overnightFee: 5_000 },
    sort: 3,
    active: true,
  });
  const zoneA = saveZone(ctx, actor, null, {
    name: 'Khu A (hầm xe máy)',
    sort: 1,
    active: true,
    capacities: [
      { typeId: moto.id, capacity: 150 },
      { typeId: bike.id, capacity: 30 },
    ],
  });
  const zoneB = saveZone(ctx, actor, null, { name: 'Khu B (sân ô tô)', sort: 2, active: true, capacities: [{ typeId: car.id, capacity: 12 }] });

  const now = ctx.now();
  const today = shopDay(ctx, now);
  return ctx.db.tx(() => {
    // Vé tháng mẫu: một vé còn dài, một vé sắp hết hạn, một vé ô tô
    const pass = (plate: string, typeId: string, holder: string, phone: string, from: string, months: number) => {
      ctx.db.run(
        `INSERT INTO monthly_passes(id, code, plate, plate_norm, type_id, holder_name, phone, note, valid_from, valid_to, status, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        uuidv7(),
        `VT${String(nextSeq(ctx, 'pass')).padStart(5, '0')}`,
        plate,
        normPlate(plate),
        typeId,
        holder,
        phone,
        'Dữ liệu mẫu',
        from,
        passEndDay(from, months),
        'active',
        actor.userId,
        now,
        now,
      );
    };
    pass('00B1-111.11', moto.id, 'Nguyễn Văn A', '0900000001', addDays(today, -10), 3);
    pass('00C1-222.22', moto.id, 'Trần Thị B', '0900000002', addDays(today, -27), 1);
    pass('00A-333.33', car.id, 'Công ty Mẫu', '0900000003', addDays(today, -40), 6);

    // Xe đang gửi: vài xe máy, một ô tô qua đêm, một xe vé tháng, một xe đạp
    const vehicles: [string, string, string, number][] = [
      [moto.id, zoneA.id, '00F1-123.45', 2.5],
      [moto.id, zoneA.id, '00G1-678.90', 1],
      [moto.id, zoneA.id, '00H1-246.80', 0.3],
      [moto.id, zoneA.id, '00B1-111.11', 4],
      [moto.id, zoneA.id, '00K1-135.79', 14],
      [car.id, zoneB.id, '00A-555.55', 26],
      [car.id, zoneB.id, '00A-777.77', 3.2],
      [bike.id, zoneA.id, '', 1.5],
    ];
    for (const [typeId, zoneId, plate, hoursAgo] of vehicles) {
      const s = enter(ctx, actor, { clientKey: uuidv7(), typeId, zoneId, plate, photo: '', note: '', force: true });
      const at = now - Math.round(hoursAgo * HOUR);
      ctx.db.run('UPDATE parking_sessions SET entered_at = ?, created_at = ? WHERE id = ?', at, at, s.id);
    }
    ctx.audit(actor, 'demo.seed', null, null, { types: 3, vehicles: vehicles.length });
    return { types: 3, vehicles: vehicles.length };
  });
}
