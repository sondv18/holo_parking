// SPDX-License-Identifier: GPL-3.0-or-later
// Vé tháng: đăng ký xe theo biển số + loại xe, hiệu lực theo ngày địa phương, gia hạn, hủy, lượt ra vào,
// vé sắp hết hạn (docs/02-dac-ta.md mục 5, BR-P..).
import type { z } from 'zod';
import {
  daysBetween,
  localDayStart,
  nextDay,
  normPlate,
  passEndDay,
  type PassCancelInput,
  type PassCreateInput,
  type PassDto,
  type PassInput,
  type PassQuery,
  type PassRenewInput,
  type PassState,
} from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { nextSeq, shopTz } from './common.ts';
import { getType } from './lot.ts';
import { insertInvoice } from './money.ts';
import { requirePerm } from './perm.ts';
import { getShop, shopDay } from './shop.ts';

export function passState(r: Row, today: string, warnDays: number): { state: PassState; daysLeft: number } {
  const daysLeft = daysBetween(today, r.valid_to);
  if (r.status === 'cancelled') return { state: 'cancelled', daysLeft };
  if (today < r.valid_from) return { state: 'future', daysLeft };
  if (daysLeft < 0) return { state: 'expired', daysLeft };
  return { state: daysLeft < warnDays ? 'expiring' : 'active', daysLeft };
}

const PASS_SQL = 'SELECT p.*, t.name AS type_name FROM monthly_passes p JOIN vehicle_types t ON t.id = p.type_id';

export function passDto(ctx: AppContext, r: Row, withRenewals = false): PassDto {
  const { state, daysLeft } = passState(r, shopDay(ctx), getShop(ctx).passWarnDays);
  return {
    id: r.id,
    code: r.code,
    plate: r.plate,
    typeId: r.type_id,
    typeName: r.type_name ?? '',
    holderName: r.holder_name,
    phone: r.phone,
    note: r.note,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    state,
    daysLeft,
    inLot: !!ctx.db.get("SELECT 1 FROM parking_sessions WHERE pass_id = ? AND status = 'in'", r.id),
    visits: ctx.db.get<Row>("SELECT COUNT(*) AS n FROM parking_sessions WHERE pass_id = ? AND status <> 'void'", r.id)!.n as number,
    cancelReason: r.cancel_reason,
    renewals: withRenewals
      ? ctx.db
          .all<Row>('SELECT r.*, u.full_name FROM pass_renewals r LEFT JOIN users u ON u.id = r.user_id WHERE r.pass_id = ? ORDER BY r.created_at DESC', r.id)
          .map((x) => ({ id: x.id, months: x.months, fromDay: x.from_day, toDay: x.to_day, amount: x.amount, invoiceId: x.invoice_id, userName: x.full_name ?? '', createdAt: x.created_at }))
      : [],
    createdAt: r.created_at,
  };
}

export function getPass(ctx: AppContext, actor: Actor, id: string): PassDto {
  requirePerm(actor, 'pass.view');
  const r = ctx.db.get<Row>(`${PASS_SQL} WHERE p.id = ?`, id);
  if (!r) throw notFound('Vé tháng');
  return passDto(ctx, r, true);
}

export function listPasses(ctx: AppContext, actor: Actor, q: z.infer<typeof PassQuery>): PassDto[] {
  requirePerm(actor, 'pass.view');
  const where: string[] = [];
  const params: string[] = [];
  if (q.q) {
    where.push('(p.plate_norm LIKE ? OR p.code LIKE ? OR p.holder_name LIKE ? OR p.phone LIKE ?)');
    const like = `%${q.q.replace(/[%_]/g, '')}%`;
    params.push(`%${normPlate(q.q)}%`, like, like, like);
  }
  if (q.typeId) {
    where.push('p.type_id = ?');
    params.push(q.typeId);
  }
  const rows = ctx.db.all<Row>(`${PASS_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.status, p.valid_to`, ...params);
  const list = rows.map((r) => passDto(ctx, r));
  return q.status ? list.filter((p) => (q.status === 'active' ? p.state === 'active' || p.state === 'expiring' || p.state === 'future' : p.state === q.status)) : list;
}

/** Vé tháng đang dùng của một biển số, có hiệu lực ngày `day` (BR-P02). */
export function validPassFor(ctx: AppContext, plateNorm: string, day: string): Row | undefined {
  if (!plateNorm) return undefined;
  return ctx.db.get<Row>("SELECT * FROM monthly_passes WHERE plate_norm = ? AND status = 'active' AND valid_from <= ? AND valid_to >= ?", plateNorm, day, day);
}

/** Mốc hết hiệu lực (ms) của vé tháng: hết ngày valid_to theo giờ bãi, hoặc lúc hủy nếu đã hủy (BR-P05). */
export function passEndMs(ctx: AppContext, p: Row): number {
  const end = localDayStart(nextDay(p.valid_to), shopTz(ctx));
  return p.status === 'cancelled' && p.cancelled_at != null ? Math.min(end, p.cancelled_at) : end;
}

/** Tạo vé tháng + thu tiền tháng đầu (BR-P01, P03). clientKey chống tạo trùng khi gửi lại. */
export function createPass(ctx: AppContext, actor: Actor, i: z.infer<typeof PassCreateInput>): PassDto {
  requirePerm(actor, 'pass.manage');
  const plateNorm = normPlate(i.plate);
  if (plateNorm.length < 4) throw badRequest('Biển số không hợp lệ');
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM monthly_passes WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    const type = getType(ctx, i.typeId);
    if (ctx.db.get("SELECT 1 FROM monthly_passes WHERE plate_norm = ? AND status = 'active'", plateNorm)) throw conflict('PASS_EXISTS', 'Biển số này đã có vé tháng đang dùng. Gia hạn vé cũ thay vì tạo mới');
    const now = ctx.now();
    id = uuidv7();
    const code = `VT${String(nextSeq(ctx, 'pass')).padStart(5, '0')}`;
    const to = passEndDay(i.fromDay, i.months);
    ctx.db.run(
      `INSERT INTO monthly_passes(id, code, plate, plate_norm, type_id, holder_name, phone, note, valid_from, valid_to, status, client_key, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      code,
      i.plate.toUpperCase(),
      plateNorm,
      i.typeId,
      i.holderName,
      i.phone,
      i.note,
      i.fromDay,
      to,
      'active',
      i.clientKey,
      actor.userId,
      now,
      now,
    );
    const invoiceId = insertInvoice(ctx, actor, {
      kind: 'pass',
      clientKey: `pass:${i.clientKey}`,
      passId: id,
      plate: i.plate.toUpperCase(),
      typeName: type.name,
      fee: null,
      feeAmount: i.amount,
      discount: 0,
      discountReason: '',
      waived: false,
      approvedBy: null,
      total: i.amount,
      note: `${code} ${i.fromDay} → ${to}`,
      payments: [{ method: i.method, amount: i.amount }],
    });
    ctx.db.run('INSERT INTO pass_renewals(id, pass_id, client_key, months, from_day, to_day, amount, invoice_id, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', uuidv7(), id, i.clientKey, i.months, i.fromDay, to, i.amount, invoiceId, actor.userId, now);
    ctx.audit(actor, 'pass.create', 'pass', id, { code, plate: i.plate, from: i.fromDay, to, months: i.months, amount: i.amount });
  });
  ctx.notify('passes', 'money');
  return getPass(ctx, actor, id);
}

/** Sửa thông tin chủ xe / ghi chú (không đổi biển số, loại xe, hạn) — có nhật ký. */
export function updatePass(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof PassInput>): PassDto {
  requirePerm(actor, 'pass.manage');
  ctx.db.tx(() => {
    const p = ctx.db.get<Row>('SELECT * FROM monthly_passes WHERE id = ?', id);
    if (!p) throw notFound('Vé tháng');
    if (normPlate(i.plate) !== p.plate_norm || i.typeId !== p.type_id) throw badRequest('Không đổi biển số / loại xe của vé tháng. Hủy vé cũ và tạo vé mới');
    ctx.db.run('UPDATE monthly_passes SET holder_name = ?, phone = ?, note = ?, updated_at = ? WHERE id = ?', i.holderName, i.phone, i.note, ctx.now(), id);
    ctx.audit(actor, 'pass.update', 'pass', id, { old: { holderName: p.holder_name, phone: p.phone, note: p.note }, new: { holderName: i.holderName, phone: i.phone, note: i.note } });
  });
  ctx.notify('passes');
  return getPass(ctx, actor, id);
}

/**
 * Gia hạn (BR-P03): nối tiếp ngày hết hạn; vé đã hết hạn thì tính từ hôm nay (khoảng ngày bị gián đoạn
 * không được tính là có hiệu lực). Thu tiền, ghi lịch sử gia hạn.
 */
export function renewPass(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof PassRenewInput>): PassDto {
  requirePerm(actor, 'pass.manage');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM pass_renewals WHERE client_key = ?', i.clientKey)) return;
    const p = ctx.db.get<Row>(`${PASS_SQL} WHERE p.id = ?`, id);
    if (!p) throw notFound('Vé tháng');
    if (p.status !== 'active') throw conflict('PASS_CANCELLED', 'Vé tháng đã hủy, không gia hạn được');
    const today = shopDay(ctx);
    const cont = nextDay(p.valid_to);
    const from = cont >= today ? cont : today;
    const to = passEndDay(from, i.months);
    const now = ctx.now();
    const invoiceId = insertInvoice(ctx, actor, {
      kind: 'pass',
      clientKey: `renew:${i.clientKey}`,
      passId: id,
      plate: p.plate,
      typeName: p.type_name,
      fee: null,
      feeAmount: i.amount,
      discount: 0,
      discountReason: '',
      waived: false,
      approvedBy: null,
      total: i.amount,
      note: `${p.code} ${from} → ${to}`,
      payments: [{ method: i.method, amount: i.amount }],
    });
    ctx.db.run('UPDATE monthly_passes SET valid_from = ?, valid_to = ?, updated_at = ? WHERE id = ?', from > cont ? from : p.valid_from, to, now, id);
    ctx.db.run('INSERT INTO pass_renewals(id, pass_id, client_key, months, from_day, to_day, amount, invoice_id, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', uuidv7(), id, i.clientKey, i.months, from, to, i.amount, invoiceId, actor.userId, now);
    ctx.audit(actor, 'pass.renew', 'pass', id, { code: p.code, from, to, months: i.months, amount: i.amount });
  });
  ctx.notify('passes', 'money');
  return getPass(ctx, actor, id);
}

/** Hủy vé tháng (bắt buộc lý do). Hoàn tiền nếu có thì lập chứng từ điều chỉnh trên phiếu thu vé tháng. */
export function cancelPass(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof PassCancelInput>): PassDto {
  requirePerm(actor, 'pass.manage');
  ctx.db.tx(() => {
    const p = ctx.db.get<Row>('SELECT * FROM monthly_passes WHERE id = ?', id);
    if (!p) throw notFound('Vé tháng');
    if (p.status === 'cancelled') return;
    ctx.db.run("UPDATE monthly_passes SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?", i.reason, actor.userId, ctx.now(), ctx.now(), id);
    ctx.audit(actor, 'pass.cancel', 'pass', id, { code: p.code, plate: p.plate, reason: i.reason });
  });
  ctx.notify('passes');
  return getPass(ctx, actor, id);
}
