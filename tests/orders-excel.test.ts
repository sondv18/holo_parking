// SPDX-License-Identifier: GPL-3.0-or-later
// Excel đơn hàng hằng ngày: tùy chọn trong Sao lưu, mặc định bật, giữ 5 bản gần nhất.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../apps/server/src/core/context.ts';
import { exportOrdersExcel, ordersExcelDir, runDailyOrdersExcel } from '../apps/server/src/app/ordersExcel.ts';
import { localDayStart, MINUTE, type ExitResultDto, type ParkingSessionDto } from '../packages/shared/src/index.ts';
import { Client, makeApp, seedLot, setupOwner, TZ, type Clock } from './helpers.ts';

const D = '2026-12-16';
const at = (hhmm: string, day = D) => {
  const [h, m] = hhmm.split(':').map(Number);
  return localDayStart(day, TZ) + (h! * 60 + m!) * MINUTE;
};

let app: FastifyInstance;
let ctx: AppContext;
let c: Client;
let clock: Clock;
let ids: Awaited<ReturnType<typeof seedLot>>;
let k = 0;
const key = () => `k${++k}`;
let dir: string;
const prevDir = process.env.PK_BACKUP_DIR;
// exceljs là phụ thuộc của apps/server, nạp từ đó để đọc lại file đã xuất.
const ExcelJS = createRequire(new URL('../apps/server/package.json', import.meta.url))('exceljs') as typeof import('exceljs');

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parking-xl-'));
  process.env.PK_BACKUP_DIR = dir;
  clock = { now: at('08:00') };
  ({ app, ctx } = await makeApp({ clock }));
  c = await setupOwner(app);
  ids = await seedLot(c);
});
afterEach(async () => {
  await app.close();
  if (prevDir === undefined) delete process.env.PK_BACKUP_DIR;
  else process.env.PK_BACKUP_DIR = prevDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Một ngày: xe máy vào 08:00 ra 10:00 (vé lượt ngày 5k), bán 1 vé tháng 120k chuyển khoản, hủy 1 lượt ghi nhầm. */
async function playOne(): Promise<ExitResultDto> {
  await c.ok('POST', '/shifts', { openingCash: 0 });
  const s = await c.ok<ParkingSessionDto>('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '00A1-000.01' });
  const wrong = await c.ok<ParkingSessionDto>('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '00A1-000.02' });
  await c.ok('POST', `/parking/${wrong.id}/void`, { reason: 'Ghi nhầm xe' });
  clock.now = at('10:00');
  await c.ok('POST', '/passes', { clientKey: key(), plate: '00B1-111.11', typeId: ids.moto, holderName: 'Nguyễn Văn A', fromDay: D, months: 1, amount: 120_000, method: 'transfer' });
  return c.ok<ExitResultDto>('POST', `/parking/${s.id}/exit`, { clientKey: key() });
}

describe('Excel đơn hàng hằng ngày', () => {
  it('mặc định bật; hôm nay chưa xuất, qua ngày thì xuất đúng 1 file có hóa đơn và chi tiết; chạy lại không xuất trùng', async () => {
    expect((await c.ok('GET', '/backups/orders-excel')).enabled).toBe(true);
    const ex = await playOne();
    expect(ex.invoice!.total).toBe(5_000);
    expect(await runDailyOrdersExcel(ctx)).toEqual([]); // ngày đang bán chưa xuất
    clock.now = at('09:00', '2026-12-17');
    expect(await runDailyOrdersExcel(ctx)).toEqual([`DonHang_${D}.xlsx`]);
    expect(await runDailyOrdersExcel(ctx)).toEqual([]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(ordersExcelDir(ctx), `DonHang_${D}.xlsx`));
    const table = (name: string) => {
      const ws = wb.getWorksheet(name)!;
      const head = (ws.getRow(1).values as unknown[]).slice(1) as string[];
      return { ws, rows: ws.getSheetValues().slice(2).map((r) => Object.fromEntries(head.map((h, i) => [h, (r as unknown[])[i + 1]]))) };
    };
    const inv = table('Phiếu thu');
    expect(inv.rows.map((r) => [r['Loại'], r['Thực thu'], r['Hình thức']])).toEqual([
      ['Vé tháng', 120_000, 'Chuyển khoản'],
      ['Phí gửi xe', 5_000, 'Tiền mặt'],
    ]);
    expect(inv.rows[1]!['Số phiếu']).toBe(ex.invoice!.code);
    expect(inv.ws.getRow(2).getCell(9).numFmt).toBe('#,##0');
    // Giờ treo tường của bãi (10:00), không phụ thuộc múi giờ của máy chạy test
    expect(inv.ws.getRow(3).getCell(2).numFmt).toBe('hh:mm dd/mm/yyyy');
    expect((inv.rows[1]!['Giờ thu'] as Date).toISOString()).toBe('2026-12-16T10:00:00.000Z');
    const visits = table('Lượt xe');
    expect(visits.rows.map((r) => [r['Biển số'], r['Trạng thái'], r['Thực thu'] ?? null, r['Ghi chú / lý do'] ?? null])).toEqual([
      ['00A1-000.02', 'Đã hủy', null, 'Ghi nhầm xe'],
      ['00A1-000.01', 'Đã ra', 5_000, null],
    ]);
    expect(table('Chi tiết phí').rows.map((r) => [r['Nội dung'], r['Thành tiền']])).toEqual([['Vé lượt ban ngày', 5_000]]);
  });

  it('API liệt kê và tải về; quản lý không có quyền; tên file lạ bị chặn', async () => {
    await playOne();
    clock.now = at('09:00', '2026-12-17');
    await runDailyOrdersExcel(ctx);
    await c.login('owner', 'owner12345');
    const list = await c.ok('GET', '/backups/orders-excel');
    expect(list.keep).toBe(5);
    expect(list.items.map((f: { name: string }) => f.name)).toEqual([`DonHang_${D}.xlsx`]);
    const dl = await c.req('GET', `/backups/orders-excel/DonHang_${D}.xlsx/download`);
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toContain('spreadsheetml');
    expect((await c.req('GET', '/backups/orders-excel/..%2Fparking.db/download')).statusCode).toBe(422);
    expect((await c.req('GET', '/backups/orders-excel/DonHang_2020-01-01.xlsx/download')).statusCode).toBe(404);
    await c.ok('POST', '/users', { username: 'quanly', fullName: 'Quản lý', role: 'manager', password: 'matkhau-test-1' });
    const m = new Client(app);
    await m.login('quanly', 'matkhau-test-1');
    expect((await m.req('GET', '/backups/orders-excel')).statusCode).toBe(403);
    expect((await m.req('PUT', '/backups/orders-excel', { enabled: false })).statusCode).toBe(403);
  });

  it('giữ 5 bản gần nhất, không xóa file khác', async () => {
    await playOne();
    const xdir = ordersExcelDir(ctx);
    for (let d = 1; d <= 6; d++) fs.writeFileSync(path.join(xdir, `DonHang_2026-12-0${d}.xlsx`), 'x');
    fs.writeFileSync(path.join(xdir, 'ghi-chu.txt'), 'không phải file Excel đơn, không được xóa');
    expect(await exportOrdersExcel(ctx, D)).toBe(`DonHang_${D}.xlsx`);
    expect(fs.readdirSync(xdir).filter((f) => f.startsWith('DonHang_')).sort()).toEqual([
      'DonHang_2026-12-03.xlsx',
      'DonHang_2026-12-04.xlsx',
      'DonHang_2026-12-05.xlsx',
      'DonHang_2026-12-06.xlsx',
      `DonHang_${D}.xlsx`,
    ]);
    expect(fs.existsSync(path.join(xdir, 'ghi-chu.txt'))).toBe(true);
  });

  it('máy tắt nhiều ngày: xuất bù, ngày không có đơn không tạo file; tắt tùy chọn thì không xuất', async () => {
    expect(await exportOrdersExcel(ctx, D)).toBeNull();
    await playOne();
    clock.now = at('09:00', '2026-12-20');
    expect(await runDailyOrdersExcel(ctx)).toEqual([`DonHang_${D}.xlsx`]);
    expect(ctx.getMeta('orders_excel_last_day')).toBe('2026-12-19');

    await c.login('owner', 'owner12345');
    expect((await c.ok('PUT', '/backups/orders-excel', { enabled: false })).enabled).toBe(false);
    expect((await c.ok('GET', '/backups/orders-excel')).enabled).toBe(false);
    fs.rmSync(path.join(ordersExcelDir(ctx), `DonHang_${D}.xlsx`));
    ctx.setMeta('orders_excel_last_day', '');
    expect(await runDailyOrdersExcel(ctx)).toEqual([]);
    expect(fs.readdirSync(ordersExcelDir(ctx))).toEqual([]);
  });
});
