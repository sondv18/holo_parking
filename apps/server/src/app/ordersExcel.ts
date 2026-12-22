// SPDX-License-Identifier: GPL-3.0-or-later
// Xuất Excel danh sách đơn hằng ngày, cất cạnh bản sao lưu (tùy chọn trong Sao lưu, mặc định bật).
// File Excel đọc được bằng Excel/Google Sheets mà không cần phần mềm: phòng khi máy hỏng hoặc cần đối chiếu nhanh.
//
// KHUÔN CHUNG cho các app HOLO (mẫu: HOLO POS): phần riêng của từng ngành chỉ là hàm dailyOrderSheets() bên dưới
// (đơn là gì, cột nào). Phần còn lại (lịch xuất, tên file, giữ 5 bản, tải về) giữ nguyên.
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { localClock, localDayStart, nextDay, fmtDuration, type FeeLine, type FeeResult } from '@parking/shared';
import type { AppContext } from '../core/context.ts';
import { backupOptions } from '../core/backup.ts';
import { badRequest, notFound } from '../core/errors.ts';
import type { Row } from '../db/database.ts';
import { shopDay } from './shop.ts';
import { shopTz } from './common.ts';

/** Số file Excel giữ lại. */
export const ORDERS_EXCEL_KEEP = 5;
/** Khi máy tắt nhiều ngày, lúc bật lại xuất bù tối đa từng này ngày gần nhất. */
const CATCH_UP_DAYS = ORDERS_EXCEL_KEEP;
const NAME_RE = /^DonHang_\d{4}-\d{2}-\d{2}\.xlsx$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export interface SheetColumn {
  key: string;
  header: string;
  type?: 'text' | 'money' | 'number' | 'datetime';
}
export interface Sheet {
  title: string;
  columns: SheetColumn[];
  rows: Record<string, string | number | null | undefined>[];
}

export function ordersExcelEnabled(ctx: AppContext): boolean {
  return ctx.getSetting<boolean>('backupOrdersExcel', true);
}

export function setOrdersExcelEnabled(ctx: AppContext, on: boolean): void {
  ctx.setSetting('backupOrdersExcel', on);
}

export function ordersExcelDir(ctx: AppContext): string {
  const d = path.join(backupOptions(ctx.opts.dataDir).dir, 'excel');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const fileName = (day: string) => `DonHang_${day}.xlsx`;

/** Ngày (yyyy-mm-dd) cách hôm nay `back` ngày theo múi giờ của quán (lấy giữa trưa ngày trước: an toàn với giờ mùa hè). */
function dayBefore(ctx: AppContext, back: number): string {
  const tz = shopTz(ctx);
  return shopDay(ctx, localDayStart(shopDay(ctx), tz) - back * DAY_MS + 12 * 3600_000);
}

/** Nhãn dòng phí (giống phiếu in ở màn ra bãi). */
function feeLineLabel(l: FeeLine): string {
  const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
  switch (l.kind) {
    case 'turn_day':
      return 'Vé lượt ban ngày';
    case 'turn_night':
      return 'Vé lượt ban đêm';
    case 'first':
      return 'Block đầu';
    case 'next':
      return `${l.qty} block tiếp theo × ${vnd(l.unitPrice)}`;
    case 'full_day':
      return `${l.qty} ngày × giá trần ${vnd(l.unitPrice)}`;
    case 'cap':
      return 'Phần lẻ (tính bằng giá trần ngày)';
    case 'overnight':
      return `Qua đêm ${l.qty} đêm × ${vnd(l.unitPrice)}`;
    case 'lost':
      return 'Phí mất vé';
    default:
      return String(l.kind);
  }
}

/**
 * PHẦN RIÊNG TỪNG APP: các trang tính cho đơn của một ngày.
 * HOLO Parking: trang Phiếu thu (phí gửi xe lúc ra, bán / gia hạn vé tháng, chứng từ điều chỉnh kèm lý do)
 * + trang Lượt xe (mỗi lượt ra bãi hoặc bị hủy trong ngày, kể cả xe vé tháng / ra trong thời gian miễn phí không
 * có phiếu thu) + trang Chi tiết phí (các dòng phí của phiếu thu ra bãi).
 */
export function dailyOrderSheets(ctx: AppContext, day: string): Sheet[] {
  const tz = shopTz(ctx);
  const start = localDayStart(day, tz);
  const end = localDayStart(nextDay(day), tz);
  const method: Record<string, string> = { cash: 'Tiền mặt', transfer: 'Chuyển khoản', card: 'Thẻ' };
  const kindLabel: Record<string, string> = { exit: 'Phí gửi xe', pass: 'Vé tháng', adjust: 'Điều chỉnh' };
  const invs = ctx.db.all<Row>(
    `SELECT i.*, u.full_name AS cashier, r.code AS ref_code, ap.full_name AS approver, s.code AS ticket, mp.code AS pass_code,
            (SELECT GROUP_CONCAT(DISTINCT p.method) FROM payments p WHERE p.invoice_id = i.id AND p.kind IN ('payment','adjust')) AS methods
     FROM invoices i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN invoices r ON r.id = i.ref_invoice_id
       LEFT JOIN users ap ON ap.id = i.approved_by LEFT JOIN parking_sessions s ON s.id = i.session_id
       LEFT JOIN monthly_passes mp ON mp.id = i.pass_id
     WHERE i.created_at >= ? AND i.created_at < ? ORDER BY i.created_at, i.kind DESC, i.code`,
    start,
    end,
  );
  const visits = ctx.db.all<Row>(
    `SELECT s.*, i.code AS invoice_code, ue.full_name AS exit_user, uv.full_name AS void_user, ap.full_name AS approver, mp.code AS pass_code
     FROM parking_sessions s LEFT JOIN invoices i ON i.id = s.invoice_id LEFT JOIN users ue ON ue.id = s.exited_by
       LEFT JOIN users uv ON uv.id = s.voided_by LEFT JOIN users ap ON ap.id = s.approved_by LEFT JOIN monthly_passes mp ON mp.id = s.pass_id
     WHERE (s.status = 'out' AND s.exited_at >= ? AND s.exited_at < ?) OR (s.status = 'void' AND s.voided_at >= ? AND s.voided_at < ?)
     ORDER BY COALESCE(s.exited_at, s.voided_at), s.code`,
    start,
    end,
    start,
    end,
  );
  const details: Sheet['rows'] = [];
  for (const i of invs) {
    if (!i.fee_json) continue;
    const fee = JSON.parse(i.fee_json) as FeeResult;
    for (const l of fee.lines ?? []) details.push({ code: i.code, plate: i.plate, name: feeLineLabel(l), qty: l.qty, price: l.unitPrice, amount: l.amount });
  }
  return [
    {
      title: 'Phiếu thu',
      columns: [
        { key: 'code', header: 'Số phiếu' },
        { key: 'at', header: 'Giờ thu', type: 'datetime' },
        { key: 'kind', header: 'Loại' },
        { key: 'ticket', header: 'Mã vé / vé tháng' },
        { key: 'plate', header: 'Biển số' },
        { key: 'type', header: 'Loại xe' },
        { key: 'fee', header: 'Phí', type: 'money' },
        { key: 'discount', header: 'Giảm giá', type: 'money' },
        { key: 'total', header: 'Thực thu', type: 'money' },
        { key: 'methods', header: 'Hình thức' },
        { key: 'status', header: 'Trạng thái' },
        { key: 'cashier', header: 'Thu ngân' },
        { key: 'approver', header: 'Người duyệt' },
        { key: 'ref', header: 'Phiếu gốc' },
        { key: 'note', header: 'Ghi chú / lý do' },
      ],
      rows: invs.map((i) => ({
        code: i.code,
        at: i.created_at,
        kind: kindLabel[i.kind] ?? i.kind,
        ticket: i.ticket ?? i.pass_code ?? '',
        plate: i.plate,
        type: i.type_name,
        fee: i.fee_amount,
        discount: i.discount,
        total: i.total,
        methods: String(i.methods ?? '')
          .split(',')
          .filter(Boolean)
          .map((m) => method[m] ?? m)
          .join(', '),
        status: i.waived ? 'Miễn phí' : i.total < 0 ? 'Đã hoàn' : 'Đã thu',
        cashier: i.cashier ?? '',
        approver: i.approver ?? '',
        ref: i.ref_code ?? '',
        note: [i.discount_reason ? `Giảm giá: ${i.discount_reason}` : '', i.note].filter(Boolean).join('; '),
      })),
    },
    {
      title: 'Lượt xe',
      columns: [
        { key: 'code', header: 'Mã vé' },
        { key: 'kind', header: 'Loại vé' },
        { key: 'status', header: 'Trạng thái' },
        { key: 'plate', header: 'Biển số' },
        { key: 'type', header: 'Loại xe' },
        { key: 'zone', header: 'Khu' },
        { key: 'in', header: 'Giờ vào', type: 'datetime' },
        { key: 'out', header: 'Giờ ra / hủy', type: 'datetime' },
        { key: 'duration', header: 'Thời gian gửi' },
        { key: 'nights', header: 'Số đêm', type: 'number' },
        { key: 'total', header: 'Thực thu', type: 'money' },
        { key: 'invoice', header: 'Số phiếu thu' },
        { key: 'user', header: 'Người ghi' },
        { key: 'note', header: 'Ghi chú / lý do' },
      ],
      rows: visits.map((v) => {
        const voided = v.status === 'void';
        return {
          code: v.code,
          kind: v.kind === 'pass' ? `Vé tháng ${v.pass_code ?? ''}`.trim() : 'Vé lượt',
          status: voided ? 'Đã hủy' : v.waived ? 'Miễn phí' : v.lost ? 'Mất vé' : 'Đã ra',
          plate: v.exit_plate && v.exit_plate !== v.plate ? `${v.plate} → ${v.exit_plate}` : v.plate,
          type: v.type_name,
          zone: v.zone_name,
          in: v.entered_at,
          out: voided ? v.voided_at : v.exited_at,
          duration: voided ? '' : fmtDuration(v.exited_at - v.entered_at, false),
          nights: voided ? null : v.nights,
          total: voided ? null : v.total,
          invoice: v.invoice_code ?? '',
          user: (voided ? v.void_user : v.exit_user) ?? '',
          note: voided
            ? v.void_reason
            : [v.waived ? `Miễn phí: ${v.waive_reason}` : '', v.lost ? `Mất vé: ${v.lost_note}` : '', v.plate_mismatch ? `Sai biển: ${v.mismatch_note}` : '', v.note]
                .filter(Boolean)
                .join('; '),
        };
      }),
    },
    {
      title: 'Chi tiết phí',
      columns: [
        { key: 'code', header: 'Số phiếu' },
        { key: 'plate', header: 'Biển số' },
        { key: 'name', header: 'Nội dung' },
        { key: 'qty', header: 'Số lượng', type: 'number' },
        { key: 'price', header: 'Đơn giá', type: 'money' },
        { key: 'amount', header: 'Thành tiền', type: 'money' },
      ],
      rows: details,
    },
  ];
}

/** Giờ địa phương của quán dưới dạng ngày Excel (Excel không có múi giờ: ghi đúng giờ treo tường). */
function excelDate(ms: number, tz: string | undefined): Date {
  const c = localClock(ms, tz);
  const [y, m, d] = c.day.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, Math.floor(c.minute / 60), c.minute % 60));
}

async function toXlsx(ctx: AppContext, sheets: Sheet[]): Promise<Buffer> {
  const tz = shopTz(ctx);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HOLO';
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = s.columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.type === 'datetime' ? 18 : c.type === 'money' ? 14 : Math.min(40, Math.max(12, c.header.length + 2)),
      style: c.type === 'money' || c.type === 'number' ? { numFmt: '#,##0' } : c.type === 'datetime' ? { numFmt: 'hh:mm dd/mm/yyyy' } : {},
    }));
    ws.getRow(1).font = { bold: true };
    for (const r of s.rows) {
      const out: Record<string, unknown> = {};
      for (const c of s.columns) {
        const v = r[c.key];
        if (v === null || v === undefined || v === '') out[c.key] = null;
        else if (c.type === 'datetime') out[c.key] = typeof v === 'number' ? excelDate(v, tz) : v;
        else if (c.type === 'money' || c.type === 'number') out[c.key] = Number(v);
        else out[c.key] = v;
      }
      ws.addRow(out);
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function prune(dir: string): void {
  const files = fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .reverse();
  for (const f of files.slice(ORDERS_EXCEL_KEEP)) fs.rmSync(path.join(dir, f), { force: true });
}

/** Ghi file Excel của một ngày (ghi đè nếu đã có). Ngày không có đơn thì không tạo file. Trả tên file hoặc null. */
export async function exportOrdersExcel(ctx: AppContext, day: string): Promise<string | null> {
  if (!DAY_RE.test(day)) throw badRequest('Ngày không hợp lệ');
  const sheets = dailyOrderSheets(ctx, day);
  if (sheets.every((s) => s.rows.length === 0)) return null;
  const name = fileName(day);
  const buf = await toXlsx(ctx, sheets);
  const dir = ordersExcelDir(ctx);
  fs.writeFileSync(path.join(dir, name), buf);
  prune(dir);
  return name;
}

/**
 * Gọi định kỳ (cùng nhịp sao lưu hằng ngày). Xuất các ngày đã kết thúc chưa xuất, tối đa CATCH_UP_DAYS ngày gần nhất.
 * Ngày hôm nay chưa xuất vì quán còn đang bán.
 */
export async function runDailyOrdersExcel(ctx: AppContext): Promise<string[]> {
  if (!ordersExcelEnabled(ctx)) return [];
  const yesterday = dayBefore(ctx, 1);
  const last = ctx.getMeta('orders_excel_last_day') ?? '';
  if (last >= yesterday) return [];
  const done: string[] = [];
  for (let back = CATCH_UP_DAYS; back >= 1; back--) {
    const day = dayBefore(ctx, back);
    if (day <= last) continue;
    const name = await exportOrdersExcel(ctx, day);
    if (name) done.push(name);
  }
  ctx.setMeta('orders_excel_last_day', yesterday);
  return done;
}

/** Hẹn giờ: kiểm tra mỗi giờ (lần đầu sau 1 phút). */
export function scheduleDailyOrdersExcel(ctx: AppContext, log: (msg: string, err?: unknown) => void): NodeJS.Timeout {
  const tick = () => {
    runDailyOrdersExcel(ctx).then(
      (files) => files.length && log(`orders excel ok: ${files.join(', ')}`),
      (e) => log('orders excel failed', e),
    );
  };
  setTimeout(tick, 60_000).unref();
  const t = setInterval(tick, 3600_000);
  t.unref();
  return t;
}

export function listOrdersExcel(ctx: AppContext): { name: string; size: number; createdAt: number }[] {
  const dir = ordersExcelDir(ctx);
  return fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .reverse()
    .map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { name, size: st.size, createdAt: st.mtimeMs };
    });
}

export function readOrdersExcel(ctx: AppContext, name: string): Buffer {
  if (!NAME_RE.test(name)) throw badRequest('Tên file không hợp lệ');
  const f = path.join(ordersExcelDir(ctx), name);
  if (!fs.existsSync(f)) throw notFound('File');
  return fs.readFileSync(f);
}
