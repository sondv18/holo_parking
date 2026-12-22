// SPDX-License-Identifier: GPL-3.0-or-later
// Xe vào / ra, vé lượt, vé tháng, mất vé, sai biển, miễn phí có duyệt, sửa giờ, chống dùng lại vé và ghi ra
// hai lần, ca thu ngân, chứng từ điều chỉnh, báo cáo (docs/02-dac-ta.md, mã BR-G.., BR-P.., BR-C.., BR-K.., BR-R..).
// Giờ trong test tính theo múi giờ của bãi (TZ) nên không phụ thuộc múi giờ máy chạy test.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { localDayStart, MINUTE, type DashboardDto, type ExitResultDto, type InvoiceDto, type ParkingSessionDto, type PassDto, type QuoteDto, type ReportDto, type ShiftDto } from '../packages/shared/src/index.ts';
import { Client, makeApp, seedLot, setupOwner, TZ, type Clock } from './helpers.ts';

const D = '2026-12-16';
const at = (hhmm: string, day = D) => {
  const [h, m] = hhmm.split(':').map(Number);
  return localDayStart(day, TZ) + (h! * 60 + m!) * MINUTE;
};

let app: FastifyInstance;
let c: Client;
let clock: Clock;
let ids: Awaited<ReturnType<typeof seedLot>>;
let k = 0;
const key = () => `k${++k}`;

beforeEach(async () => {
  clock = { now: at('08:00') };
  ({ app } = await makeApp({ clock }));
  c = await setupOwner(app);
  ids = await seedLot(c);
});
afterEach(() => app.close());

async function addUser(username: string, role: 'manager' | 'cashier' | 'guard'): Promise<Client> {
  await c.ok('POST', '/users', { username, fullName: username, role, password: `${username}-pass-123` });
  const u = new Client(app);
  await u.login(username, `${username}-pass-123`);
  return u;
}

const enter = (cl: Client, plate: string, typeId = ids.moto, zoneId = ids.zoneA, extra: object = {}) =>
  cl.ok<ParkingSessionDto>('POST', '/entries', { clientKey: key(), typeId, zoneId, plate, ...extra });
const exitOk = (cl: Client, id: string, body: object = {}) => cl.ok<ExitResultDto>('POST', `/parking/${id}/exit`, { clientKey: key(), ...body });
const openShift = (cl: Client, openingCash = 0) => cl.ok<ShiftDto>('POST', '/shifts', { openingCash });

describe('BR-G xe vào', () => {
  it('BR-G01 ghi xe vào: mã vé 6 ký tự, biển số in hoa, chụp biểu giá; BR-K04 gửi lại cùng clientKey không tạo lượt mới', async () => {
    const body = { clientKey: 'same', typeId: ids.moto, zoneId: ids.zoneA, plate: '00f1-123.45' };
    const s = await c.ok<ParkingSessionDto>('POST', '/entries', body);
    expect(s).toMatchObject({ status: 'in', kind: 'ticket', plate: '00F1-123.45', typeName: 'Xe máy', zoneName: 'Khu A', enteredAt: at('08:00') });
    expect(s.code).toMatch(/^[A-Z2-9]{6}$/);
    const again = await c.ok<ParkingSessionDto>('POST', '/entries', body);
    expect(again.id).toBe(s.id);
    expect((await c.ok<ParkingSessionDto[]>('GET', '/parking?status=in')).length).toBe(1);
  });

  it('BR-G02 / G03 biển số đang trong bãi (so khớp bỏ dấu chấm, gạch) thì không ghi vào lần nữa', async () => {
    await enter(c, '00F1-123.45');
    const r = await c.req('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '00 F1 12345' });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('PLATE_IN_LOT');
  });

  it('BR-G05 loại xe bắt buộc biển số', async () => {
    const r = await c.req('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '' });
    expect(r.statusCode).toBe(422);
  });

  it('BR-G06 khu đầy thì chặn, bấm Vẫn cho vào thì ghi nhật ký cảnh báo', async () => {
    await enter(c, '00A1-000.01');
    await enter(c, '00A1-000.02');
    const r = await c.req('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '00A1-000.03' });
    expect(r.json().code).toBe('ZONE_FULL');
    await enter(c, '00A1-000.03', ids.moto, ids.zoneA, { force: true });
    const audit = await c.ok<{ action: string }[]>('GET', '/audit?action=gate.zone_full');
    expect(audit.length).toBe(1);
  });

  it('BR-G13 ảnh lúc vào lưu ra file, xem lại được', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const s = await enter(c, '00A1-000.09', ids.moto, ids.zoneA, { photo: png });
    expect(s.hasPhoto).toBe(true);
    const r = await c.req('GET', `/parking/${s.id}/photo`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    const bad = await c.req('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '00A1-000.10', photo: 'data:text/html;base64,PGI+' });
    expect(bad.statusCode).toBe(422);
  });
});

describe('BR-G xe ra', () => {
  it('BR-G07 cho ra bằng mã vé, thu tiền; vé đã dùng thì từ chối và ghi cảnh báo dùng lại vé', async () => {
    await openShift(c);
    const s = await enter(c, '00F1-123.45');
    clock.now = at('10:30');
    const [found] = await c.ok<ParkingSessionDto[]>('GET', `/gate/lookup?code=${s.code.toLowerCase()}`);
    expect(found!.id).toBe(s.id);
    const q = await c.ok<QuoteDto>('GET', `/parking/${s.id}/quote`);
    expect(q.fee.total).toBe(5_000);
    const r = await exitOk(c, s.id, { exitPlate: '00F1-12345', payments: [{ method: 'cash', amount: 10_000 }] });
    expect(r.session).toMatchObject({ status: 'out', total: 5_000, exitedAt: at('10:30') });
    expect(r.invoice!.total).toBe(5_000);
    expect(r.invoice!.payments.map((p) => p.amount)).toEqual([10_000, -5_000]); // tiền thối
    const reuse = await c.req('GET', `/gate/lookup?code=${s.code}`);
    expect(reuse.statusCode).toBe(409);
    expect(reuse.json().code).toBe('TICKET_USED');
    expect((await c.ok<unknown[]>('GET', '/audit?action=gate.ticket_reuse')).length).toBe(1);
    // ra rồi thì cùng biển số vào lại được (lượt mới, mã vé mới)
    const again = await enter(c, '00F1-123.45');
    expect(again.code).not.toBe(s.code);
  });

  it('BR-G08 chống ghi ra hai lần: gửi lại cùng clientKey trả kết quả cũ, clientKey khác bị chặn và ghi cảnh báo', async () => {
    await openShift(c);
    const s = await enter(c, '00F1-123.45');
    clock.now = at('09:00');
    const body = { clientKey: 'exit-1', payments: [{ method: 'cash', amount: 5_000 }] };
    const a = await c.ok<ExitResultDto>('POST', `/parking/${s.id}/exit`, body);
    const b = await c.ok<ExitResultDto>('POST', `/parking/${s.id}/exit`, body);
    expect(b.invoice!.id).toBe(a.invoice!.id);
    const dbl = await c.req('POST', `/parking/${s.id}/exit`, { clientKey: 'exit-2' });
    expect(dbl.statusCode).toBe(409);
    expect(dbl.json().code).toBe('ALREADY_EXITED');
    expect((await c.ok<unknown[]>('GET', '/audit?action=gate.double_exit')).length).toBe(1);
    const shift = (await c.ok<{ shift: ShiftDto }>('GET', '/shifts/current')).shift;
    expect(shift.byMethod.cash).toBe(5_000); // chỉ thu một lần
  });

  it('BR-F01..F05 qua API: xe máy vào ban đêm, qua đêm; ô tô theo block có trần ngày', async () => {
    await openShift(c);
    clock.now = at('20:00');
    const m = await enter(c, '00F1-123.45');
    const car = await enter(c, '00A-555.55', ids.car, ids.zoneB);
    clock.now = at('11:00', '2026-12-17');
    const qm = await c.ok<QuoteDto>('GET', `/parking/${m.id}/quote`);
    expect(qm.fee).toMatchObject({ nights: 1, base: 10_000, overnight: 15_000, total: 25_000 });
    const qc = await c.ok<QuoteDto>('GET', `/parking/${car.id}/quote`);
    // 15 giờ: 30k + 13×15k = 225k > trần 150k
    expect(qc.fee.total).toBe(150_000);
  });

  it('BR-L04 đổi biểu giá sau khi xe vào: lượt đang gửi giữ biểu giá lúc vào', async () => {
    await openShift(c);
    const s = await enter(c, '00F1-123.45');
    const types = await c.ok<{ id: string; rate: object }[]>('GET', '/vehicle-types');
    const moto = types.find((t) => t.id === ids.moto)!;
    await c.ok('PUT', `/vehicle-types/${ids.moto}`, { ...moto, rate: { ...moto.rate, dayPrice: 8_000 } });
    clock.now = at('09:00');
    expect((await c.ok<QuoteDto>('GET', `/parking/${s.id}/quote`)).fee.total).toBe(5_000);
    const s2 = await enter(c, '00G1-678.90');
    clock.now = at('10:00');
    expect((await c.ok<QuoteDto>('GET', `/parking/${s2.id}/quote`)).fee.total).toBe(8_000);
  });

  it('BR-F06 ra trong thời gian miễn phí: không lập phiếu thu, không cần ca', async () => {
    const s = await enter(c, '00F1-123.45');
    clock.now = at('08:03');
    const r = await exitOk(c, s.id);
    expect(r.session.total).toBe(0);
    expect(r.invoice).toBeNull();
  });

  it('BR-G12 mất vé: tìm theo biển số, ghi giấy tờ đã kiểm, cộng phí mất vé', async () => {
    await openShift(c);
    const s = await enter(c, '00F1-123.45');
    clock.now = at('12:00');
    const found = await c.ok<ParkingSessionDto[]>('GET', '/gate/lookup?plate=12345');
    expect(found.map((x) => x.id)).toEqual([s.id]);
    expect((await c.ok<QuoteDto>('GET', `/parking/${s.id}/quote?lost=1`)).fee.total).toBe(55_000);
    const noNote = await c.req('POST', `/parking/${s.id}/exit`, { clientKey: key(), lost: true });
    expect(noNote.statusCode).toBe(422);
    const r = await exitOk(c, s.id, { lost: true, lostNote: 'Đã xem đăng ký xe + CCCD chủ xe' });
    expect(r.session).toMatchObject({ lost: true, total: 55_000 });
    expect((await c.ok<unknown[]>('GET', '/audit?action=gate.lost')).length).toBe(1);
  });

  it('BR-G10 miễn phí / giảm giá phải có quản lý duyệt (nhập tài khoản tại cổng)', async () => {
    await c.ok('POST', '/users', { username: 'quanly', fullName: 'Quản lý', role: 'manager', password: 'quanly-pass-123' });
    const cashier = await addUser('thungan', 'cashier');
    await openShift(cashier);
    const s = await enter(cashier, '00F1-123.45');
    clock.now = at('10:00');
    const no = await cashier.req('POST', `/parking/${s.id}/exit`, { clientKey: key(), waive: true, waiveReason: 'Khách của ban quản lý' });
    expect(no.statusCode).toBe(403);
    const wrong = await cashier.req('POST', `/parking/${s.id}/exit`, { clientKey: key(), waive: true, waiveReason: 'Khách của ban quản lý', approver: { username: 'quanly', password: 'sai-mat-khau' } });
    expect(wrong.statusCode).toBe(403);
    const notMgr = await cashier.req('POST', `/parking/${s.id}/exit`, { clientKey: key(), waive: true, waiveReason: 'Khách của ban quản lý', approver: { username: 'thungan', password: 'thungan-pass-123' } });
    expect(notMgr.statusCode).toBe(403);
    const r = await exitOk(cashier, s.id, { waive: true, waiveReason: 'Khách của ban quản lý', approver: { username: 'quanly', password: 'quanly-pass-123' } });
    expect(r.session).toMatchObject({ waived: true, total: 0 });
    expect(r.invoice).toMatchObject({ waived: true, feeAmount: 5_000, total: 0, approvedByName: 'Quản lý' });
    const sh = (await cashier.ok<{ shift: ShiftDto }>('GET', '/shifts/current')).shift;
    expect(sh).toMatchObject({ exits: 0, freeExits: 1 });
  });

  it('BR-G10 biển số lúc ra khác lúc vào: phải ghi lý do và có người duyệt', async () => {
    await openShift(c);
    const cashier = await addUser('thungan', 'cashier');
    await openShift(cashier);
    const s = await enter(c, '00F1-123.45');
    clock.now = at('09:00');
    const noNote = await cashier.req('POST', `/parking/${s.id}/exit`, { clientKey: key(), exitPlate: '00F1-123.46' });
    expect(noNote.statusCode).toBe(422);
    const noApprove = await cashier.req('POST', `/parking/${s.id}/exit`, { clientKey: key(), exitPlate: '00F1-123.46', mismatchNote: 'Ghi nhầm số cuối lúc vào' });
    expect(noApprove.statusCode).toBe(403);
    const r = await exitOk(c, s.id, { exitPlate: '00F1-123.46', mismatchNote: 'Ghi nhầm số cuối lúc vào' });
    expect(r.session.plateMismatch).toBe(true);
    expect((await c.ok<unknown[]>('GET', '/audit?action=gate.mismatch')).length).toBe(1);
  });

  it('BR-G09 sửa giờ vào / biển số: cần quyền + lý do, lưu lịch sử cũ / mới, phí tính theo giờ mới', async () => {
    const cashier = await addUser('thungan', 'cashier');
    const s = await enter(c, '00A-555.55', ids.car, ids.zoneB);
    clock.now = at('12:00');
    const denied = await cashier.req('POST', `/parking/${s.id}/entry-time`, { enteredAt: at('10:30'), reason: 'Ghi trễ' });
    expect(denied.statusCode).toBe(403);
    const noReason = await c.req('POST', `/parking/${s.id}/entry-time`, { enteredAt: at('10:30'), reason: '' });
    expect(noReason.statusCode).toBe(422);
    const future = await c.req('POST', `/parking/${s.id}/entry-time`, { enteredAt: at('13:00'), reason: 'Thử giờ tương lai' });
    expect(future.statusCode).toBe(422);
    const r = await c.ok<ParkingSessionDto>('POST', `/parking/${s.id}/entry-time`, { enteredAt: at('10:30'), reason: 'Bảo vệ ghi xe trễ, xem camera' });
    expect(r.enteredAt).toBe(at('10:30'));
    expect(r.edits[0]).toMatchObject({ field: 'entry', oldValue: String(at('08:00')), newValue: String(at('10:30')) });
    expect((await c.ok<QuoteDto>('GET', `/parking/${s.id}/quote`)).fee.total).toBe(30_000);
    const p = await c.ok<ParkingSessionDto>('POST', `/parking/${s.id}/plate`, { plate: '00A-555.56', reason: 'Gõ nhầm biển số' });
    expect(p.plate).toBe('00A-555.56');
    expect(p.edits.map((e) => e.field)).toEqual(['entry', 'plate']);
    expect((await c.ok<ParkingSessionDto[]>('GET', '/parking?flag=edited')).length).toBe(1);
  });

  it('BR-G11 hủy lượt vào nhầm: có lý do, mã vé bị khóa', async () => {
    const s = await enter(c, '00F1-123.45');
    await c.ok('POST', `/parking/${s.id}/void`, { reason: 'Bấm nhầm loại xe' });
    const r = await c.req('GET', `/gate/lookup?code=${s.code}`);
    expect(r.json().code).toBe('TICKET_VOID');
    expect((await c.ok<ParkingSessionDto[]>('GET', '/parking?status=in')).length).toBe(0);
  });

  it('BR-K02 bảo vệ ghi xe vào được, không cho ra / thu tiền được', async () => {
    const guard = await addUser('baove', 'guard');
    const s = await enter(guard, '00F1-123.45');
    expect((await guard.req('POST', `/parking/${s.id}/exit`, { clientKey: key() })).statusCode).toBe(403);
    expect((await guard.req('GET', `/gate/lookup?code=${s.code}`)).statusCode).toBe(403);
    expect((await guard.req('GET', '/reports?from=2026-12-16&to=2026-12-16')).statusCode).toBe(403);
  });
});

describe('BR-P vé tháng', () => {
  const createPass = (cl: Client, plate: string, fromDay: string, months = 1, amount = 120_000) =>
    cl.ok<PassDto>('POST', '/passes', { clientKey: key(), plate, typeId: ids.moto, holderName: 'Nguyễn Văn A', phone: '0900000001', fromDay, months, amount, method: 'cash' });

  it('BR-P01..P03 tạo vé tháng thu tiền, một biển một vé; xe vào là lượt vé tháng, ra 0đ không cần ca', async () => {
    const cashier = await addUser('thungan', 'cashier');
    expect((await cashier.req('POST', '/passes', { clientKey: key(), plate: '00B1-111.11', typeId: ids.moto, holderName: 'A', fromDay: D, months: 1, amount: 120_000 })).json().code).toBe('NO_SHIFT');
    await openShift(cashier);
    const p = await createPass(cashier, '00B1-111.11', D);
    expect(p).toMatchObject({ code: 'VT00001', validFrom: D, validTo: '2027-01-15', state: 'active' });
    expect((await cashier.req('POST', '/passes', { clientKey: key(), plate: '00b1 11111', typeId: ids.moto, holderName: 'B', fromDay: D, months: 1, amount: 0 })).json().code).toBe('PASS_EXISTS');
    const s = await enter(c, '00B1-111.11');
    expect(s).toMatchObject({ kind: 'pass', passCode: 'VT00001' });
    clock.now = at('20:00');
    const r = await exitOk(c, s.id);
    expect(r.session.total).toBe(0);
    expect(r.invoice).toBeNull();
    expect((await c.ok<PassDto>('GET', `/passes/${p.id}`)).visits).toBe(1);
  });

  it('BR-P02 vé tháng chưa tới ngày hiệu lực / khác loại xe thì tính vé lượt', async () => {
    await openShift(c);
    await createPass(c, '00B1-111.11', '2026-12-20');
    expect((await enter(c, '00B1-111.11')).kind).toBe('ticket');
  });

  it('BR-P04 vé tháng chỉ một xe trong bãi (chống dùng chung)', async () => {
    await openShift(c);
    await createPass(c, '00B1-111.11', D);
    const s = await enter(c, '00B1-111.11');
    await c.ok('POST', `/parking/${s.id}/plate`, { plate: '00B1-111.19', reason: 'Thử sửa biển số' });
    const r = await c.req('POST', '/entries', { clientKey: key(), typeId: ids.moto, zoneId: ids.zoneA, plate: '00B1-111.11' });
    expect(r.json().code).toBe('PASS_IN_LOT');
    expect((await c.ok<unknown[]>('GET', '/audit?action=gate.passback')).length).toBe(1);
  });

  it('BR-P05 vé hết hạn khi xe còn trong bãi: tính phí từ lúc hết hạn', async () => {
    await openShift(c);
    clock.now = at('08:00', '2026-11-16');
    await createPass(c, '00B1-111.11', '2026-11-16'); // hết hạn 2026-12-15
    clock.now = at('20:00', '2026-12-15');
    const s = await enter(c, '00B1-111.11');
    expect(s.kind).toBe('pass');
    clock.now = at('09:00', '2026-12-16');
    const q = await c.ok<QuoteDto>('GET', `/parking/${s.id}/quote`);
    expect(q.passValid).toBe(false);
    // tính từ 00:00 ngày 16 (giờ đêm 10k) — mốc qua đêm 00:00 trùng lúc bắt đầu tính nên không thu qua đêm
    expect(q.fee.total).toBe(10_000);
  });

  it('BR-P03 gia hạn: nối tiếp ngày hết hạn; vé đã hết hạn thì tính từ hôm nay', async () => {
    await openShift(c);
    const p = await createPass(c, '00B1-111.11', D);
    const r1 = await c.ok<PassDto>('POST', `/passes/${p.id}/renew`, { clientKey: 'renew-1', months: 2, amount: 240_000 });
    expect(r1).toMatchObject({ validFrom: D, validTo: '2027-03-15' });
    // gửi lại cùng clientKey không gia hạn hai lần
    expect((await c.ok<PassDto>('POST', `/passes/${p.id}/renew`, { clientKey: 'renew-1', months: 2, amount: 240_000 })).validTo).toBe('2027-03-15');
    clock.now = at('09:00', '2027-04-10');
    await c.login('owner', 'owner12345'); // phiên đăng nhập 30 ngày đã hết
    const r2 = await c.ok<PassDto>('POST', `/passes/${p.id}/renew`, { clientKey: key(), months: 1, amount: 120_000 });
    expect(r2).toMatchObject({ validFrom: '2027-04-10', validTo: '2027-05-09' });
    expect(r2.renewals.length).toBe(3);
  });

  it('BR-P06 vé sắp hết hạn hiện ở Tổng quan; hủy vé có lý do', async () => {
    await openShift(c);
    const p = await createPass(c, '00B1-111.11', '2026-11-20'); // hết hạn 2026-12-19, còn 3 ngày
    const d = await c.ok<DashboardDto>('GET', '/dashboard');
    expect(d.expiringPasses.map((x) => x.id)).toEqual([p.id]);
    expect((await c.ok<PassDto[]>('GET', '/passes?status=expiring')).length).toBe(1);
    const cancelled = await c.ok<PassDto>('POST', `/passes/${p.id}/cancel`, { reason: 'Khách chuyển chỗ ở' });
    expect(cancelled.state).toBe('cancelled');
    expect((await enter(c, '00B1-111.11')).kind).toBe('ticket');
  });
});

describe('BR-C ca thu ngân, BR-K chứng từ điều chỉnh, BR-R báo cáo', () => {
  it('BR-C01 phải mở ca mới thu được tiền', async () => {
    const s = await enter(c, '00F1-123.45');
    clock.now = at('10:00');
    const r = await c.req('POST', `/parking/${s.id}/exit`, { clientKey: key() });
    expect(r.json().code).toBe('NO_SHIFT');
  });

  it('BR-C02 đóng ca: tiền mặt phải có = đầu ca + thu − thối, chênh lệch; còn xe trong bãi để bàn giao', async () => {
    await openShift(c, 200_000);
    const a = await enter(c, '00F1-123.45');
    await enter(c, '00G1-678.90');
    clock.now = at('10:00');
    await exitOk(c, a.id, { payments: [{ method: 'cash', amount: 50_000 }] });
    const sh = (await c.ok<{ shift: ShiftDto }>('GET', '/shifts/current')).shift;
    expect(sh).toMatchObject({ expectedCash: 205_000, exits: 1, vehiclesInLot: 1 });
    const closed = await c.ok<ShiftDto>('POST', `/shifts/${sh.id}/close`, { countedCash: 204_000 });
    expect(closed).toMatchObject({ status: 'closed', diff: -1_000 });
  });

  it('BR-K03 phiếu thu đã chốt chỉ điều chỉnh bằng chứng từ liên kết', async () => {
    await openShift(c);
    const s = await enter(c, '00F1-123.45');
    clock.now = at('10:00');
    const r = await exitOk(c, s.id);
    const adj = await c.ok<InvoiceDto>('POST', `/invoices/${r.invoice!.id}/adjust`, { clientKey: key(), amount: -5_000, method: 'cash', reason: 'Khách là cư dân, hoàn phí' });
    expect(adj).toMatchObject({ kind: 'adjust', total: -5_000, refCode: r.invoice!.code });
    const over = await c.req('POST', `/invoices/${r.invoice!.id}/adjust`, { clientKey: key(), amount: -1_000, method: 'cash', reason: 'Hoàn thêm' });
    expect(over.statusCode).toBe(422);
    expect((await c.ok<InvoiceDto>('GET', `/invoices/${r.invoice!.id}`)).adjustments.length).toBe(1);
  });

  it('BR-R01 báo cáo: doanh thu vé lượt / vé tháng, ngoại lệ, công suất cao nhất, xuất Excel', async () => {
    await openShift(c);
    await c.ok('POST', '/passes', { clientKey: key(), plate: '00B1-111.11', typeId: ids.moto, holderName: 'A', fromDay: D, months: 1, amount: 120_000 });
    const a = await enter(c, '00F1-123.45');
    const b = await enter(c, '00G1-678.90');
    clock.now = at('11:00');
    await exitOk(c, a.id);
    await exitOk(c, b.id, { lost: true, lostNote: 'Xem đăng ký xe' });
    clock.now = at('12:00');
    const r = await c.ok<ReportDto>('GET', `/reports?from=${D}&to=${D}`);
    expect(r.revenue).toMatchObject({ tickets: 10_000, lostFees: 50_000, passes: 120_000, total: 180_000, exits: 2 });
    expect(r.exceptions.lost).toBe(1);
    expect(r.byDay[0]).toMatchObject({ entries: 2, exits: 2, peak: 2 });
    const x = await c.req('GET', `/reports/export?from=${D}&to=${D}`);
    expect(x.statusCode).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    const y = await c.req('GET', `/parking/export?from=${D}&to=${D}`);
    expect(y.statusCode).toBe(200);
  });

  it('BR-R03 tổng quan: xe đang gửi, xe qua đêm, công suất theo khu', async () => {
    clock.now = at('20:00', '2026-12-15');
    await enter(c, '00F1-123.45');
    clock.now = at('09:00');
    await enter(c, '00A-555.55', ids.car, ids.zoneB);
    const d = await c.ok<DashboardDto>('GET', '/dashboard');
    expect(d).toMatchObject({ inLot: 2, capacity: 7, overnightInLot: 1, entriesToday: 1 });
    expect(d.occupancy.find((o) => o.typeId === ids.moto)).toMatchObject({ capacity: 2, inLot: 1 });
  });

  it('BR-D01 dữ liệu mẫu chỉ tạo khi chưa có loại xe', async () => {
    const r = await c.req('POST', '/demo/seed');
    expect(r.json().code).toBe('HAS_DATA');
    const { app: app2 } = await makeApp({ clock });
    const c2 = await setupOwner(app2);
    const seeded = await c2.ok<{ vehicles: number }>('POST', '/demo/seed');
    expect(seeded.vehicles).toBe(8);
    const d = await c2.ok<DashboardDto>('GET', '/dashboard');
    expect(d.inLot).toBe(8);
    expect(d.overnightInLot).toBeGreaterThan(0);
    await app2.close();
  });
});
