// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo: tổng quan trong ngày (xe đang gửi, công suất, vé sắp hết hạn, cảnh báo cổng); báo cáo theo
// khoảng ngày — doanh thu vé lượt / vé tháng, lượt vào ra, công suất cao nhất, theo loại xe, theo giờ,
// ngoại lệ (mất vé, miễn phí, sai biển, sửa giờ, dùng lại vé…), ca thu ngân; xuất Excel (BR-R..).
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import {
  fmtDuration,
  GATE_ALERT_ACTIONS,
  localClock,
  localDayStart,
  nextDay,
  translate,
  type DashboardDto,
  type FeeResult,
  type Lang,
  type ReportDto,
  type SessionQuery,
} from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest } from '../core/errors.ts';
import { shopTz } from './common.ts';
import { occupancy } from './lot.ts';
import { listShifts } from './money.ts';
import { listSessions } from './parking.ts';
import { listPasses } from './passes.ts';
import { requirePerm } from './perm.ts';
import { getShop, shopDay } from './shop.ts';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** [đầu ngày from, đầu ngày sau to) theo múi giờ của bãi. */
export function dayRange(ctx: AppContext, from: string, to: string): [number, number] {
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) throw badRequest('Ngày không hợp lệ');
  if (from > to) throw badRequest('Từ ngày phải trước đến ngày');
  const tz = shopTz(ctx);
  return [localDayStart(from, tz), localDayStart(nextDay(to), tz)];
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = nextDay(d)) out.push(d);
  return out;
}

const count = (ctx: AppContext, sql: string, ...p: (string | number)[]) => ctx.db.get<Row>(sql, ...p)!.n as number;

export function dashboard(ctx: AppContext, actor: Actor): DashboardDto {
  requirePerm(actor, 'report.view');
  const now = ctx.now();
  const tz = shopTz(ctx);
  const [start, end] = dayRange(ctx, shopDay(ctx), shopDay(ctx));
  const occ = occupancy(ctx);
  const inv = ctx.db.all<Row>('SELECT kind, total FROM invoices WHERE created_at >= ? AND created_at < ?', start, end);
  const inLotRows = listSessions(ctx, actor, { q: '', status: 'in', typeId: '', zoneId: '', flag: '', from: '', to: '', limit: 2000 });
  const byHour = new Map<number, { entries: number; exits: number }>();
  const bump = (ms: number, k: 'entries' | 'exits') => {
    const h = Math.floor(localClock(ms, tz).minute / 60);
    const v = byHour.get(h) ?? { entries: 0, exits: 0 };
    v[k]++;
    byHour.set(h, v);
  };
  for (const r of ctx.db.all<Row>("SELECT entered_at FROM parking_sessions WHERE status <> 'void' AND entered_at >= ? AND entered_at < ?", start, end)) bump(r.entered_at, 'entries');
  for (const r of ctx.db.all<Row>('SELECT exited_at FROM parking_sessions WHERE exited_at >= ? AND exited_at < ?', start, end)) bump(r.exited_at, 'exits');
  const passes = listPasses(ctx, actor, { q: '', status: '', typeId: '' });
  return {
    serverNow: now,
    inLot: inLotRows.length,
    capacity: occ.reduce((n, o) => n + o.capacity, 0),
    occupancy: occ,
    entriesToday: count(ctx, "SELECT COUNT(*) AS n FROM parking_sessions WHERE status <> 'void' AND entered_at >= ? AND entered_at < ?", start, end),
    exitsToday: count(ctx, 'SELECT COUNT(*) AS n FROM parking_sessions WHERE exited_at >= ? AND exited_at < ?', start, end),
    overnightInLot: inLotRows.filter((s) => s.nights > 0).length,
    revenueToday: inv.reduce((n, r) => n + r.total, 0),
    ticketRevenueToday: inv.filter((r) => r.kind === 'exit').reduce((n, r) => n + r.total, 0),
    passRevenueToday: inv.filter((r) => r.kind === 'pass').reduce((n, r) => n + r.total, 0),
    activePasses: passes.filter((p) => p.state === 'active' || p.state === 'expiring').length,
    expiringPasses: passes.filter((p) => p.state === 'expiring').slice(0, 20),
    alertsToday: count(ctx, `SELECT COUNT(*) AS n FROM audit_log WHERE created_at >= ? AND created_at < ? AND action IN (${GATE_ALERT_ACTIONS.map(() => '?').join(',')})`, start, end, ...GATE_ALERT_ACTIONS),
    byHour: [...byHour.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, ...v })),
  };
}

/** Số xe cùng lúc nhiều nhất trong [start, end) (quét sự kiện vào / ra) (BR-R02). */
export function peakIn(ctx: AppContext, start: number, end: number): number {
  const rows = ctx.db.all<Row>("SELECT entered_at, exited_at FROM parking_sessions WHERE status <> 'void' AND entered_at < ? AND (exited_at IS NULL OR exited_at >= ?)", end, start);
  let cur = 0;
  const ev: [number, number][] = [];
  for (const r of rows) {
    if (r.entered_at < start) cur++;
    else ev.push([r.entered_at, 1]);
    if (r.exited_at != null && r.exited_at < end) ev.push([r.exited_at, -1]);
  }
  // Cùng thời điểm: xe ra trước rồi xe vào sau
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let peak = cur;
  for (const [, d] of ev) {
    cur += d;
    if (cur > peak) peak = cur;
  }
  return peak;
}

const feeOfRow = (r: Row): FeeResult | null => (r.fee_json ? (JSON.parse(r.fee_json) as FeeResult) : null);

export function report(ctx: AppContext, actor: Actor, from: string, to: string): ReportDto {
  requirePerm(actor, 'report.view');
  const [start, end] = dayRange(ctx, from, to);
  const tz = shopTz(ctx);
  const inv = ctx.db.all<Row>('SELECT * FROM invoices WHERE created_at >= ? AND created_at < ?', start, end);
  const exitsInv = inv.filter((r) => r.kind === 'exit');
  const fees = exitsInv.map(feeOfRow);
  const exits = ctx.db.all<Row>('SELECT * FROM parking_sessions WHERE exited_at >= ? AND exited_at < ?', start, end);
  const entries = ctx.db.all<Row>("SELECT * FROM parking_sessions WHERE status <> 'void' AND entered_at >= ? AND entered_at < ?", start, end);
  const sumOf = (rows: Row[], f: (r: Row) => number) => rows.reduce((n, r) => n + f(r), 0);
  const revenue = {
    tickets: fees.reduce((n, f) => n + (f?.base ?? 0), 0),
    overnight: fees.reduce((n, f) => n + (f?.overnight ?? 0), 0),
    lostFees: fees.reduce((n, f) => n + (f?.lost ?? 0), 0),
    passes: sumOf(inv.filter((r) => r.kind === 'pass'), (r) => r.total),
    discount: sumOf(exitsInv, (r) => r.fee_amount - r.total),
    adjust: sumOf(inv.filter((r) => r.kind === 'adjust'), (r) => r.total),
    total: sumOf(inv, (r) => r.total),
    exits: exits.length,
    freeExits: exits.filter((r) => r.total === 0).length,
  };
  const capacity = occupancy(ctx).reduce((n, o) => n + o.capacity, 0);
  const now = ctx.now();
  const byDay = daysBetween(from, to).map((day) => {
    const [s, e] = dayRange(ctx, day, day);
    const di = inv.filter((r) => r.created_at >= s && r.created_at < e);
    return {
      day,
      entries: entries.filter((r) => r.entered_at >= s && r.entered_at < e).length,
      exits: exits.filter((r) => r.exited_at >= s && r.exited_at < e).length,
      tickets: sumOf(di.filter((r) => r.kind === 'exit'), (r) => r.total),
      passes: sumOf(di.filter((r) => r.kind === 'pass'), (r) => r.total),
      total: sumOf(di, (r) => r.total),
      peak: s < now ? peakIn(ctx, s, Math.min(e, now)) : 0,
      capacity,
    };
  });
  const typeNames = [...new Set([...entries, ...exits].map((r) => r.type_name as string))];
  const byType = typeNames.map((typeName) => {
    const ex = exits.filter((r) => r.type_name === typeName);
    return {
      typeName,
      entries: entries.filter((r) => r.type_name === typeName).length,
      exits: ex.length,
      amount: sumOf(exitsInv.filter((r) => r.type_name === typeName), (r) => r.total),
      avgMs: ex.length ? Math.round(sumOf(ex, (r) => r.exited_at - r.entered_at) / ex.length) : 0,
    };
  });
  const hours = new Map<number, number>();
  for (const r of entries) {
    const h = Math.floor(localClock(r.entered_at, tz).minute / 60);
    hours.set(h, (hours.get(h) ?? 0) + 1);
  }
  const audits = (action: string) => count(ctx, 'SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND created_at >= ? AND created_at < ?', action, start, end);
  return {
    from,
    to,
    revenue,
    byDay,
    byType,
    byHour: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([hour, n]) => ({ hour, entries: n })),
    exceptions: {
      lost: exits.filter((r) => r.lost).length,
      waived: exits.filter((r) => r.waived).length,
      mismatch: exits.filter((r) => r.plate_mismatch).length,
      edits: count(ctx, 'SELECT COUNT(*) AS n FROM session_edits WHERE created_at >= ? AND created_at < ?', start, end),
      voids: count(ctx, 'SELECT COUNT(*) AS n FROM parking_sessions WHERE voided_at >= ? AND voided_at < ?', start, end),
      reuse: audits('gate.ticket_reuse'),
      doubleExit: audits('gate.double_exit'),
      passback: audits('gate.passback'),
    },
    shifts: listShifts(ctx, actor, from, to),
  };
}

// ---------- Excel
const MONEY = '#,##0';

function sheet(wb: ExcelJS.Workbook, name: string, title: string, head: string[], rows: (string | number)[][], moneyCols: number[]) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.addRow([]);
  const h = ws.addRow(head);
  h.font = { bold: true };
  h.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  });
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c, i) => {
    c.width = i === 0 ? 24 : 16;
    if (moneyCols.includes(i)) c.numFmt = MONEY;
  });
  return ws;
}

/** Thời điểm trong file Excel: dd/mm/yyyy HH:mm theo múi giờ của bãi (không ghi giờ UTC dạng ISO). */
export function localStamp(ms: number, tz?: string): string {
  const c = localClock(ms, tz);
  const [y, m, d] = c.day.split('-');
  return `${d}/${m}/${y} ${String(Math.floor(c.minute / 60)).padStart(2, '0')}:${String(c.minute % 60).padStart(2, '0')}`;
}

const hm = (ms: number) => fmtDuration(ms, false);

export async function reportXlsx(ctx: AppContext, actor: Actor, from: string, to: string, lang: Lang): Promise<Buffer> {
  const r = report(ctx, actor, from, to);
  const tr = (s: string) => translate(lang, s);
  const range = `${getShop(ctx).name} · ${from} → ${to}`;
  const tz = shopTz(ctx);
  const wb = new ExcelJS.Workbook();
  sheet(
    wb,
    tr('Doanh thu'),
    `${tr('Doanh thu')} ${range}`,
    [tr('Khoản'), tr('Số tiền')],
    [
      [tr('Phí gửi xe'), r.revenue.tickets],
      [tr('Phụ thu qua đêm'), r.revenue.overnight],
      [tr('Phí mất vé'), r.revenue.lostFees],
      [tr('Giảm giá / miễn phí'), -r.revenue.discount],
      [tr('Vé tháng'), r.revenue.passes],
      [tr('Điều chỉnh'), r.revenue.adjust],
      [tr('Tổng thu'), r.revenue.total],
      [tr('Lượt xe ra'), r.revenue.exits],
      [tr('Lượt ra không thu tiền'), r.revenue.freeExits],
    ],
    [1],
  );
  sheet(
    wb,
    tr('Theo ngày'),
    `${tr('Theo ngày')} ${range}`,
    [tr('Ngày'), tr('Xe vào'), tr('Xe ra'), tr('Vé lượt'), tr('Vé tháng'), tr('Tổng thu'), tr('Cao nhất cùng lúc'), tr('Sức chứa')],
    r.byDay.map((d) => [d.day, d.entries, d.exits, d.tickets, d.passes, d.total, d.peak, d.capacity]),
    [3, 4, 5],
  );
  sheet(wb, tr('Theo loại xe'), `${tr('Theo loại xe')} ${range}`, [tr('Loại xe'), tr('Xe vào'), tr('Xe ra'), tr('Tiền thu'), tr('Thời gian gửi trung bình')], r.byType.map((t) => [t.typeName, t.entries, t.exits, t.amount, hm(t.avgMs)]), [3]);
  sheet(wb, tr('Theo giờ'), `${tr('Xe vào theo giờ')} ${range}`, [tr('Giờ'), tr('Xe vào')], r.byHour.map((h) => [`${String(h.hour).padStart(2, '0')}:00`, h.entries]), []);
  const x = r.exceptions;
  sheet(
    wb,
    tr('Ngoại lệ'),
    `${tr('Ngoại lệ')} ${range}`,
    [tr('Loại'), tr('Số lần')],
    [
      [tr('Mất vé'), x.lost],
      [tr('Miễn phí có duyệt'), x.waived],
      [tr('Sai biển số'), x.mismatch],
      [tr('Sửa giờ vào / biển số'), x.edits],
      [tr('Hủy lượt vào'), x.voids],
      [tr('Dùng lại vé đã ra'), x.reuse],
      [tr('Ghi ra hai lần'), x.doubleExit],
      [tr('Vé tháng đang trong bãi'), x.passback],
    ],
    [],
  );
  sheet(
    wb,
    tr('Ca thu ngân'),
    `${tr('Ca thu ngân')} ${range}`,
    [tr('Thu ngân'), tr('Mở ca'), tr('Đóng ca'), tr('Tiền đầu ca'), tr('Tiền mặt'), tr('Chuyển khoản'), tr('Thẻ'), tr('Tiền mặt phải có'), tr('Tiền mặt đếm được'), tr('Chênh lệch'), tr('Xe trong bãi')],
    r.shifts.map((s) => [
      s.userName,
      localStamp(s.openedAt, tz),
      s.closedAt ? localStamp(s.closedAt, tz) : '',
      s.openingCash,
      s.byMethod.cash,
      s.byMethod.transfer,
      s.byMethod.card,
      s.expectedCash,
      s.countedCash ?? '',
      s.diff ?? '',
      s.vehiclesInLot,
    ]),
    [3, 4, 5, 6, 7, 8, 9],
  );
  const invs = ctx.db.all<Row>('SELECT i.*, u.full_name FROM invoices i LEFT JOIN users u ON u.id = i.created_by WHERE i.created_at >= ? AND i.created_at < ? ORDER BY i.created_at', ...dayRange(ctx, from, to));
  const kindLabel = (k: string) => (k === 'adjust' ? tr('Điều chỉnh') : k === 'pass' ? tr('Vé tháng') : tr('Phí gửi xe'));
  sheet(
    wb,
    tr('Phiếu thu'),
    `${tr('Phiếu thu')} ${range}`,
    [tr('Mã'), tr('Loại'), tr('Thời điểm'), tr('Biển số'), tr('Loại xe'), tr('Phí'), tr('Giảm'), tr('Thu'), tr('Thu ngân'), tr('Ghi chú')],
    invs.map((i) => [i.code, kindLabel(i.kind), localStamp(i.created_at, tz), i.plate, i.type_name, i.fee_amount, i.kind === 'exit' ? i.fee_amount - i.total : 0, i.total, i.full_name ?? '', i.note]),
    [5, 6, 7],
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Xuất danh sách lượt gửi đang lọc ra Excel (màn Lượt xe). */
export async function sessionsXlsx(ctx: AppContext, actor: Actor, q: z.infer<typeof SessionQuery>, lang: Lang): Promise<Buffer> {
  const list = listSessions(ctx, actor, { ...q, limit: 2000 });
  const tr = (s: string) => translate(lang, s);
  const tz = shopTz(ctx);
  const status = (s: string) => (s === 'in' ? tr('Trong bãi') : s === 'out' ? tr('Đã ra') : tr('Đã hủy'));
  const flags = (s: (typeof list)[number]) =>
    [s.kind === 'pass' ? tr('Vé tháng') : '', s.lost ? tr('Mất vé') : '', s.waived ? tr('Miễn phí') : '', s.plateMismatch ? tr('Sai biển số') : '', s.nights > 0 ? tr('Qua đêm') : ''].filter(Boolean).join(', ');
  const wb = new ExcelJS.Workbook();
  sheet(
    wb,
    tr('Lượt xe'),
    `${tr('Lượt xe')} · ${getShop(ctx).name}`,
    [tr('Mã vé'), tr('Biển số'), tr('Loại xe'), tr('Khu'), tr('Giờ vào'), tr('Giờ ra'), tr('Thời gian gửi'), tr('Số đêm'), tr('Trạng thái'), tr('Ghi chú'), tr('Thu')],
    list.map((s) => [
      s.code,
      s.plate,
      s.typeName,
      s.zoneName,
      localStamp(s.enteredAt, tz),
      s.exitedAt ? localStamp(s.exitedAt, tz) : '',
      hm((s.exitedAt ?? ctx.now()) - s.enteredAt),
      s.nights,
      status(s.status),
      flags(s),
      s.total,
    ]),
    [10],
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}
