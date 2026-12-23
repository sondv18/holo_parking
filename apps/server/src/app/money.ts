// SPDX-License-Identifier: GPL-3.0-or-later
// Tiền: ca thu ngân, phiếu thu (phí gửi xe lúc ra, bán / gia hạn vé tháng), chứng từ điều chỉnh liên kết,
// danh sách phiếu thu. Quy tắc: docs/02-dac-ta.md mục 6–7 (BR-C.., BR-K03).
import type { z } from 'zod';
import { roleCan, type CloseShiftInput, type FeeResult, type InvoiceAdjustInput, type InvoiceDto, type InvoiceKind, type InvoiceQuery, type InvoiceRowDto, type OpenShiftInput, type PayMethod, type ShiftDto } from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { genCode, nextDailySeq } from './common.ts';
import { requirePerm } from './perm.ts';
import { getShop, shopDay } from './shop.ts';
import { dayRange } from './reports.ts';

// ---------- ca thu ngân

const emptyByMethod = (): Record<PayMethod, number> => ({ cash: 0, transfer: 0, card: 0 });

export function shiftDto(ctx: AppContext, r: Row): ShiftDto {
  const byMethod = emptyByMethod();
  for (const p of ctx.db.all<Row>('SELECT method, amount FROM payments WHERE shift_id = ?', r.id)) byMethod[p.method as PayMethod] += p.amount;
  const inv = ctx.db.all<Row>("SELECT kind, total, waived FROM invoices WHERE shift_id = ? AND kind IN ('exit','pass')", r.id);
  const expectedCash = r.status === 'closed' && r.expected_cash != null ? r.expected_cash : r.opening_cash + byMethod.cash;
  return {
    id: r.id,
    userId: r.user_id,
    userName: r.full_name ?? '',
    status: r.status,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    openingCash: r.opening_cash,
    byMethod,
    exits: inv.filter((i) => i.kind === 'exit' && i.total > 0).length,
    freeExits: inv.filter((i) => i.kind === 'exit' && i.total === 0).length,
    passSales: inv.filter((i) => i.kind === 'pass').length,
    expectedCash,
    countedCash: r.counted_cash,
    diff: r.counted_cash == null ? null : r.counted_cash - expectedCash,
    note: r.note,
    vehiclesInLot: ctx.db.get<Row>("SELECT COUNT(*) AS n FROM parking_sessions WHERE status = 'in'")!.n as number,
  };
}

const SHIFT_SQL = 'SELECT sh.*, u.full_name FROM shifts sh LEFT JOIN users u ON u.id = sh.user_id';

export function myShift(ctx: AppContext, actor: Actor): ShiftDto | null {
  const r = ctx.db.get<Row>(`${SHIFT_SQL} WHERE sh.user_id = ? AND sh.status = 'open'`, actor.userId);
  return r ? shiftDto(ctx, r) : null;
}

export function openShift(ctx: AppContext, actor: Actor, i: z.infer<typeof OpenShiftInput>): ShiftDto {
  requirePerm(actor, 'shift.own');
  const id = uuidv7();
  ctx.db.tx(() => {
    if (ctx.db.get("SELECT 1 FROM shifts WHERE user_id = ? AND status = 'open'", actor.userId)) throw conflict('SHIFT_OPEN', 'Bạn đang có ca chưa đóng');
    ctx.db.run('INSERT INTO shifts(id, user_id, status, opening_cash, note, opened_at) VALUES (?,?,?,?,?,?)', id, actor.userId, 'open', i.openingCash, i.note, ctx.now());
    ctx.audit(actor, 'shift.open', 'shift', id, i);
  });
  ctx.notify('money');
  return shiftDto(ctx, ctx.db.get<Row>(`${SHIFT_SQL} WHERE sh.id = ?`, id)!);
}

/** Đóng ca: đếm tiền mặt thực tế, so với tiền mặt phải có (đầu ca + thu − chi tiền mặt) → chênh lệch (BR-C02). */
export function closeShift(ctx: AppContext, actor: Actor, shiftId: string, i: z.infer<typeof CloseShiftInput>): ShiftDto {
  ctx.db.tx(() => {
    const r = ctx.db.get<Row>(`${SHIFT_SQL} WHERE sh.id = ?`, shiftId);
    if (!r) throw notFound('Ca');
    if (r.user_id === actor.userId) requirePerm(actor, 'shift.own');
    else requirePerm(actor, 'shift.all');
    if (r.status !== 'open') throw conflict('SHIFT_CLOSED', 'Ca đã đóng');
    const dto = shiftDto(ctx, r);
    ctx.db.run("UPDATE shifts SET status = 'closed', counted_cash = ?, expected_cash = ?, note = ?, closed_at = ?, closed_by = ? WHERE id = ?", i.countedCash, dto.expectedCash, i.note, ctx.now(), actor.userId, shiftId);
    ctx.audit(actor, 'shift.close', 'shift', shiftId, { expected: dto.expectedCash, counted: i.countedCash, diff: i.countedCash - dto.expectedCash, vehiclesInLot: dto.vehiclesInLot });
  });
  ctx.notify('money');
  return shiftDto(ctx, ctx.db.get<Row>(`${SHIFT_SQL} WHERE sh.id = ?`, shiftId)!);
}

export function listShifts(ctx: AppContext, actor: Actor, from: string, to: string): ShiftDto[] {
  const all = roleCan(actor.role, 'shift.all') || roleCan(actor.role, 'report.view');
  if (!all) requirePerm(actor, 'shift.own');
  const [start, end] = dayRange(ctx, from, to);
  const rows = ctx.db.all<Row>(`${SHIFT_SQL} WHERE (sh.opened_at >= ? AND sh.opened_at < ? OR sh.status = 'open') ${all ? '' : 'AND sh.user_id = ?'} ORDER BY sh.opened_at DESC`, start, end, ...(all ? [] : [actor.userId]));
  return rows.map((r) => shiftDto(ctx, r));
}

/** Ca đang mở của người thu; cài đặt bắt buộc ca mà chưa mở thì chặn (BR-C01). Không thu tiền thì không cần ca. */
export function shiftFor(ctx: AppContext, actor: Actor, amount: number): string | null {
  const r = ctx.db.get<Row>("SELECT id FROM shifts WHERE user_id = ? AND status = 'open'", actor.userId);
  if (r) return r.id;
  if (amount !== 0 && getShop(ctx).requireShift) throw conflict('NO_SHIFT', 'Chưa mở ca thu ngân. Mở ca trước khi thu tiền');
  return null;
}

// ---------- phiếu thu

export interface NewInvoice {
  kind: Exclude<InvoiceKind, 'adjust'>;
  clientKey: string;
  sessionId?: string | null;
  passId?: string | null;
  plate: string;
  typeName: string;
  fee: FeeResult | null;
  feeAmount: number;
  discount: number;
  discountReason: string;
  waived: boolean;
  approvedBy: string | null;
  total: number;
  note: string;
  payments: { method: PayMethod; amount: number }[];
}

/**
 * Lập phiếu thu đã chốt + các khoản thu (nằm trong transaction gọi ngoài). Thiếu tiền thì từ chối; trả dư
 * thì ghi khoản chi tiền thối bằng tiền mặt. Không nhập khoản thu nào mà phải thu thì coi như tiền mặt đủ.
 */
export function insertInvoice(ctx: AppContext, actor: Actor, i: NewInvoice): string {
  const pays = i.payments.filter((p) => p.amount > 0);
  if (i.total > 0 && pays.length === 0) pays.push({ method: 'cash', amount: i.total });
  const paid = pays.reduce((n, p) => n + p.amount, 0);
  if (paid < i.total) throw badRequest(`Khách trả thiếu ${(i.total - paid).toLocaleString('vi-VN')}đ`);
  const shiftId = shiftFor(ctx, actor, i.total);
  const now = ctx.now();
  const day = shopDay(ctx, now);
  const id = uuidv7();
  const code = genCode(i.kind === 'pass' ? 'VT' : 'PT', day, nextDailySeq(ctx, `invoice-${i.kind}`, day));
  ctx.db.run(
    `INSERT INTO invoices(id, code, kind, session_id, pass_id, client_key, plate, type_name, fee_json, fee_amount, discount, discount_reason, waived, approved_by, total, note, shift_id, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    code,
    i.kind,
    i.sessionId ?? null,
    i.passId ?? null,
    i.clientKey,
    i.plate,
    i.typeName,
    i.fee ? JSON.stringify(i.fee) : null,
    i.feeAmount,
    i.discount,
    i.discountReason,
    i.waived,
    i.approvedBy,
    i.total,
    i.note,
    shiftId,
    actor.userId,
    now,
  );
  for (const p of pays)
    ctx.db.run('INSERT INTO payments(id, kind, invoice_id, method, amount, shift_id, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), 'payment', id, p.method, p.amount, shiftId, actor.userId, now);
  if (paid > i.total)
    ctx.db.run('INSERT INTO payments(id, kind, invoice_id, method, amount, note, shift_id, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), 'refund', id, 'cash', i.total - paid, 'Tiền thối', shiftId, actor.userId, now);
  return id;
}

export function getInvoice(ctx: AppContext, id: string): InvoiceDto {
  const r = ctx.db.get<Row>(
    `SELECT i.*, u.full_name, a.full_name AS approver, ref.code AS ref_code, s.code AS session_code, s.entered_at, s.exited_at
     FROM invoices i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN users a ON a.id = i.approved_by
     LEFT JOIN invoices ref ON ref.id = i.ref_invoice_id LEFT JOIN parking_sessions s ON s.id = i.session_id WHERE i.id = ?`,
    id,
  );
  if (!r) throw notFound('Phiếu thu');
  return {
    id: r.id,
    code: r.code,
    kind: r.kind,
    refCode: r.ref_code ?? '',
    refInvoiceId: r.ref_invoice_id,
    sessionId: r.session_id,
    sessionCode: r.session_code ?? '',
    passId: r.pass_id,
    plate: r.plate,
    typeName: r.type_name,
    enteredAt: r.entered_at ?? null,
    exitedAt: r.exited_at ?? null,
    fee: r.fee_json ? (JSON.parse(r.fee_json) as FeeResult) : null,
    feeAmount: r.fee_amount,
    discount: r.discount,
    discountReason: r.discount_reason,
    waived: !!r.waived,
    approvedByName: r.approver ?? '',
    total: r.total,
    note: r.note,
    payments: ctx.db.all<Row>('SELECT method, amount, created_at FROM payments WHERE invoice_id = ? ORDER BY created_at', id).map((p) => ({ method: p.method, amount: p.amount, createdAt: p.created_at })),
    adjustments: ctx.db
      .all<Row>("SELECT id, code, total, note, created_at FROM invoices WHERE ref_invoice_id = ? AND kind = 'adjust' ORDER BY created_at", id)
      .map((a) => ({ id: a.id, code: a.code, total: a.total, note: a.note, createdAt: a.created_at })),
    cashierName: r.full_name ?? '',
    createdAt: r.created_at,
    serverNow: ctx.now(),
  };
}

/**
 * Phiếu thu đã chốt không sửa / xóa; muốn điều chỉnh (tính sai phí, hoàn tiền vé tháng…) phải lập CHỨNG TỪ
 * ĐIỀU CHỈNH liên kết tới phiếu gốc: số tiền dương = thu thêm, âm = hoàn khách; bắt buộc lý do (BR-K03).
 */
export function adjustInvoice(ctx: AppContext, actor: Actor, invoiceId: string, i: z.infer<typeof InvoiceAdjustInput>): InvoiceDto {
  requirePerm(actor, 'invoice.adjust');
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM invoices WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    const orig = ctx.db.get<Row>('SELECT * FROM invoices WHERE id = ?', invoiceId);
    if (!orig) throw notFound('Phiếu thu');
    if (orig.kind === 'adjust') throw badRequest('Chỉ điều chỉnh phiếu thu gốc');
    const already = ctx.db.get<Row>("SELECT COALESCE(SUM(total),0) AS n FROM invoices WHERE ref_invoice_id = ? AND kind = 'adjust'", invoiceId)!.n as number;
    if (orig.total + already + i.amount < 0) throw badRequest('Hoàn vượt quá số tiền của phiếu thu');
    const shiftId = shiftFor(ctx, actor, i.amount);
    const now = ctx.now();
    const day = shopDay(ctx, now);
    id = uuidv7();
    const code = genCode('DC', day, nextDailySeq(ctx, 'adjust', day));
    ctx.db.run(
      `INSERT INTO invoices(id, code, kind, ref_invoice_id, session_id, pass_id, client_key, plate, type_name, total, note, shift_id, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      code,
      'adjust',
      invoiceId,
      orig.session_id,
      orig.pass_id,
      i.clientKey,
      orig.plate,
      orig.type_name,
      i.amount,
      i.reason,
      shiftId,
      actor.userId,
      now,
    );
    ctx.db.run('INSERT INTO payments(id, kind, invoice_id, method, amount, note, shift_id, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), 'adjust', id, i.method, i.amount, i.reason, shiftId, actor.userId, now);
    ctx.audit(actor, 'invoice.adjust', 'invoice', id, { ref: orig.code, amount: i.amount, reason: i.reason });
  });
  ctx.notify('money');
  return getInvoice(ctx, id);
}

/** Danh sách phiếu thu: tìm theo mã / biển số, lọc ngày và loại. */
export function listInvoices(ctx: AppContext, actor: Actor, q: z.infer<typeof InvoiceQuery>): InvoiceRowDto[] {
  if (!roleCan(actor.role, 'report.view') && !roleCan(actor.role, 'gate.exit')) throw forbidden();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.from || q.to) {
    const [start, end] = dayRange(ctx, q.from || q.to, q.to || q.from);
    where.push('i.created_at >= ? AND i.created_at < ?');
    params.push(start, end);
  }
  if (q.kind) {
    where.push('i.kind = ?');
    params.push(q.kind);
  }
  if (q.q) {
    where.push('(i.code LIKE ? OR i.plate LIKE ?)');
    const like = `%${q.q.replace(/[%_]/g, '')}%`;
    params.push(like, like);
  }
  const rows = ctx.db.all<Row>(
    `SELECT i.*, u.full_name, r.code AS ref_code FROM invoices i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN invoices r ON r.id = i.ref_invoice_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.created_at DESC LIMIT ?`,
    ...params,
    q.limit,
  );
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    kind: r.kind,
    refCode: r.ref_code ?? '',
    plate: r.plate,
    typeName: r.type_name,
    feeAmount: r.fee_amount,
    discount: r.discount,
    waived: !!r.waived,
    total: r.total,
    cashierName: r.full_name ?? '',
    createdAt: r.created_at,
  }));
}
