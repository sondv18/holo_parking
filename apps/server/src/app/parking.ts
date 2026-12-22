// SPDX-License-Identifier: GPL-3.0-or-later
// LƯỢT GỬI XE: ghi xe vào (biển số, ảnh, giờ, mã vé), tra cứu vé / biển số ở cổng ra, tính phí tạm, cho ra
// (thu tiền, mất vé, sai biển, miễn phí / giảm giá có duyệt), sửa giờ vào / biển số có lịch sử, hủy lượt vào
// nhầm, danh sách. Chống dùng lại vé và ghi ra hai lần. Quy tắc: docs/02-dac-ta.md mục 4 (BR-G..).
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import {
  computeFee,
  countNights,
  normPlate,
  roleCan,
  type ApproverInput,
  type EditEntryTimeInput,
  type EditPlateInput,
  type EntryInput,
  type ExitInput,
  type ExitResultDto,
  type FeeResult,
  type ParkingRate,
  type ParkingSessionDto,
  type QuoteDto,
  type SessionQuery,
  type VoidEntryInput,
} from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { AppError, badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { shortCode, uuidv7 } from '../core/ids.ts';
import { verifySecret } from '../core/security.ts';
import { shopTz } from './common.ts';
import { getType, getZone } from './lot.ts';
import { getInvoice, insertInvoice } from './money.ts';
import { passEndMs, validPassFor } from './passes.ts';
import { requirePerm } from './perm.ts';
import { getShop, shopDay } from './shop.ts';
import { dayRange } from './reports.ts';

const SESSION_SQL = `SELECT s.*, ue.full_name AS entered_name, ux.full_name AS exited_name, p.code AS pass_code, p.holder_name AS pass_holder
  FROM parking_sessions s LEFT JOIN users ue ON ue.id = s.entered_by LEFT JOIN users ux ON ux.id = s.exited_by LEFT JOIN monthly_passes p ON p.id = s.pass_id`;

const rateOf = (s: Row) => JSON.parse(s.rate_json) as ParkingRate;

export function sessionDto(ctx: AppContext, r: Row, withEdits = false): ParkingSessionDto {
  const nights = r.status === 'in' ? countNights(r.entered_at, ctx.now(), rateOf(r).overnightCheckMin, shopTz(ctx)) : r.nights;
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    kind: r.kind,
    passId: r.pass_id,
    passCode: r.pass_code ?? '',
    passHolder: r.pass_holder ?? '',
    typeId: r.type_id,
    typeName: r.type_name,
    zoneId: r.zone_id,
    zoneName: r.zone_name,
    plate: r.plate,
    hasPhoto: !!r.photo,
    note: r.note,
    enteredAt: r.entered_at,
    enteredByName: r.entered_name ?? '',
    exitedAt: r.exited_at,
    exitedByName: r.exited_name ?? '',
    exitPlate: r.exit_plate,
    lost: !!r.lost,
    waived: !!r.waived,
    plateMismatch: !!r.plate_mismatch,
    nights,
    total: r.total,
    invoiceId: r.invoice_id,
    voidReason: r.void_reason,
    edits: withEdits
      ? ctx.db
          .all<Row>('SELECT e.*, u.full_name FROM session_edits e LEFT JOIN users u ON u.id = e.user_id WHERE e.session_id = ? ORDER BY e.created_at', r.id)
          .map((e) => ({ id: e.id, field: e.field, oldValue: e.old_value, newValue: e.new_value, reason: e.reason, userName: e.full_name ?? '', createdAt: e.created_at }))
      : [],
  };
}

function row(ctx: AppContext, id: string): Row {
  const r = ctx.db.get<Row>(`${SESSION_SQL} WHERE s.id = ?`, id);
  if (!r) throw notFound('Lượt gửi');
  return r;
}

export function getSession(ctx: AppContext, actor: Actor, id: string): ParkingSessionDto {
  if (!roleCan(actor.role, 'lot.view') && !roleCan(actor.role, 'gate.exit')) throw forbidden();
  return sessionDto(ctx, row(ctx, id), true);
}

// ---------- ảnh lúc vào

const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
const photoDir = (ctx: AppContext) => path.join(ctx.opts.dataDir, 'photos');

/** Lưu ảnh chụp lúc vào ra file trong thư mục dữ liệu (photos/yyyymm/<id>.jpg); trả đường dẫn tương đối. */
function savePhoto(ctx: AppContext, id: string, dataUrl: string, day: string): string {
  if (!dataUrl) return '';
  const m = PHOTO_RE.exec(dataUrl);
  if (!m) throw badRequest('Ảnh không hợp lệ');
  const buf = Buffer.from(m[2]!, 'base64');
  if (buf.length > 2 * 1024 * 1024) throw badRequest('Ảnh quá lớn (tối đa 2 MB)');
  const rel = path.posix.join(day.slice(0, 7).replace('-', ''), `${id}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  const file = path.join(photoDir(ctx), rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return rel;
}

export function readPhoto(ctx: AppContext, actor: Actor, id: string): { type: string; data: Buffer } {
  if (!roleCan(actor.role, 'lot.view') && !roleCan(actor.role, 'gate.exit')) throw forbidden();
  const r = row(ctx, id);
  if (!r.photo || !/^[\w/.-]+$/.test(r.photo) || r.photo.includes('..')) throw notFound('Ảnh');
  const file = path.join(photoDir(ctx), r.photo);
  if (!fs.existsSync(file)) throw notFound('Ảnh');
  const ext = path.extname(file).slice(1);
  return { type: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`, data: fs.readFileSync(file) };
}

// ---------- xe vào

/** Mã vé ngẫu nhiên 6 ký tự không gây nhầm (không có 0/O, 1/I); UNIQUE trên mọi lượt, không bao giờ cấp lại (BR-G04). */
function newTicketCode(ctx: AppContext): string {
  for (let i = 0; i < 20; i++) {
    const c = shortCode(6);
    if (!ctx.db.get('SELECT 1 FROM parking_sessions WHERE code = ?', c)) return c;
  }
  throw new AppError(500, 'CODE_GEN', 'Không sinh được mã vé, thử lại');
}

/**
 * Ghi xe vào (BR-G01..G06): loại xe + khu + biển số (+ ảnh). Biển số trùng vé tháng còn hiệu lực cùng loại
 * xe thì là lượt vé tháng. Chặn: biển số đang trong bãi, vé tháng đang có xe trong bãi, khu đã đầy (trừ khi
 * bấm Vẫn cho vào). Biểu giá + phí mất vé chụp vào lượt lúc vào. clientKey chống ghi trùng khi gửi lại.
 */
export function enter(ctx: AppContext, actor: Actor, i: z.infer<typeof EntryInput>): ParkingSessionDto {
  requirePerm(actor, 'gate.entry');
  const dup = ctx.db.get<Row>('SELECT id FROM parking_sessions WHERE client_key = ?', i.clientKey);
  if (dup) return sessionDto(ctx, row(ctx, dup.id));
  const type = getType(ctx, i.typeId);
  const zone = getZone(ctx, i.zoneId);
  if (!type.active) throw badRequest('Loại xe đã ngừng nhận');
  if (!zone.active) throw badRequest('Khu đã ngừng nhận xe');
  const plate = i.plate.trim().toUpperCase();
  const plateNorm = normPlate(plate);
  if (type.require_plate && plateNorm.length < 4) throw badRequest('Nhập biển số xe');
  const now = ctx.now();
  const day = shopDay(ctx, now);

  // Kiểm tra trước, ngoài transaction, để còn ghi nhật ký cảnh báo khi chặn
  if (plateNorm) {
    const inLot = ctx.db.get<Row>("SELECT code, entered_at FROM parking_sessions WHERE plate_norm = ? AND status = 'in'", plateNorm);
    if (inLot) {
      ctx.audit(actor, 'gate.plate_in_lot', 'session', null, { plate, code: inLot.code });
      throw conflict('PLATE_IN_LOT', `Xe biển ${plate} đang trong bãi (vé ${inLot.code}). Kiểm tra lại hoặc cho xe đó ra trước`, { code: inLot.code, enteredAt: inLot.entered_at });
    }
  }
  const pass = validPassFor(ctx, plateNorm, day);
  const usePass = pass && pass.type_id === type.id ? pass : undefined;
  if (usePass && ctx.db.get("SELECT 1 FROM parking_sessions WHERE pass_id = ? AND status = 'in'", usePass.id)) {
    ctx.audit(actor, 'gate.passback', 'pass', usePass.id, { plate, pass: usePass.code });
    throw conflict('PASS_IN_LOT', `Vé tháng ${usePass.code} đang có xe trong bãi`);
  }
  const cap = ctx.db.get<Row>('SELECT capacity FROM zone_capacity WHERE zone_id = ? AND type_id = ?', zone.id, type.id)?.capacity ?? 0;
  if (cap > 0) {
    const n = ctx.db.get<Row>("SELECT COUNT(*) AS n FROM parking_sessions WHERE status = 'in' AND zone_id = ? AND type_id = ?", zone.id, type.id)!.n as number;
    if (n >= cap) {
      if (getShop(ctx).blockWhenFull && !i.force) throw conflict('ZONE_FULL', `Khu ${zone.name} đã đủ ${cap} chỗ cho ${type.name}`, { capacity: cap, inLot: n });
      ctx.audit(actor, 'gate.zone_full', 'zone', zone.id, { zone: zone.name, type: type.name, capacity: cap, inLot: n, plate });
    }
  }

  const id = uuidv7();
  const photo = savePhoto(ctx, id, i.photo, day);
  try {
    ctx.db.tx(() => {
      const code = newTicketCode(ctx);
      ctx.db.run(
        `INSERT INTO parking_sessions(id, code, client_key, status, kind, pass_id, type_id, type_name, zone_id, zone_name, plate, plate_norm, photo, note, rate_json, lost_ticket_fee, entered_at, entered_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        code,
        i.clientKey,
        'in',
        usePass ? 'pass' : 'ticket',
        usePass?.id ?? null,
        type.id,
        type.name,
        zone.id,
        zone.name,
        plate,
        plateNorm,
        photo,
        i.note,
        type.rate_json,
        type.lost_ticket_fee,
        now,
        actor.userId,
        now,
        now,
      );
      ctx.audit(actor, 'entry.create', 'session', id, { code, plate, type: type.name, zone: zone.name, pass: usePass?.code ?? null });
    });
  } catch (e) {
    if (photo) fs.rmSync(path.join(photoDir(ctx), photo), { force: true });
    // Hai cổng cùng ghi một biển số một lúc: chỉ mục duy nhất chặn ở tầng dữ liệu
    if (/UNIQUE/i.test(String((e as Error).message))) throw conflict('PLATE_IN_LOT', `Xe biển ${plate} đang trong bãi`);
    throw e;
  }
  ctx.notify('lot');
  return sessionDto(ctx, row(ctx, id));
}

// ---------- cổng ra: tra cứu, tính phí

/**
 * Tra cứu ở cổng ra theo mã vé hoặc biển số. Vé đã dùng cho xe ra / đã hủy thì từ chối và ghi cảnh báo
 * "dùng lại vé" vào nhật ký (BR-G07).
 */
export function lookup(ctx: AppContext, actor: Actor, q: { code: string; plate: string }): ParkingSessionDto[] {
  requirePerm(actor, 'gate.exit');
  const code = q.code.trim().toUpperCase();
  if (code) {
    const r = ctx.db.get<Row>(`${SESSION_SQL} WHERE s.code = ?`, code);
    if (!r) throw notFound('Vé');
    if (r.status === 'out') {
      ctx.audit(actor, 'gate.ticket_reuse', 'session', r.id, { code, plate: r.plate, exitedAt: r.exited_at });
      throw conflict('TICKET_USED', `Vé ${code} đã dùng để cho xe ra. Không cho ra lần nữa bằng vé này`, { exitedAt: r.exited_at, plate: r.plate });
    }
    if (r.status === 'void') throw conflict('TICKET_VOID', `Vé ${code} đã bị hủy`);
    return [sessionDto(ctx, r)];
  }
  const p = normPlate(q.plate);
  if (p.length < 2) throw badRequest('Nhập mã vé hoặc biển số');
  return ctx.db
    .all<Row>(`${SESSION_SQL} WHERE s.status = 'in' AND s.plate_norm LIKE ? ORDER BY s.entered_at DESC LIMIT 20`, `%${p}%`)
    .map((r) => sessionDto(ctx, r));
}

/** Phí của một lượt nếu ra lúc exitAt (BR-F.., BR-P05): vé tháng còn hiệu lực thì 0đ; hết hạn giữa chừng thì tính từ lúc hết hạn. */
export function feeOf(ctx: AppContext, s: Row, exitAt: number, lost: boolean): { fee: FeeResult; passValidTo: string; passValid: boolean } {
  const rate = rateOf(s);
  const tz = shopTz(ctx);
  if (s.kind === 'pass' && s.pass_id) {
    const p = ctx.db.get<Row>('SELECT * FROM monthly_passes WHERE id = ?', s.pass_id)!;
    const end = passEndMs(ctx, p);
    if (exitAt <= end) {
      const durationMs = Math.max(0, exitAt - s.entered_at);
      return {
        fee: { durationMs, nights: countNights(s.entered_at, exitAt, rate.overnightCheckMin, tz), lines: [], base: 0, overnight: 0, lost: 0, total: 0, rule: 'pass' },
        passValidTo: p.valid_to,
        passValid: true,
      };
    }
    const fee = computeFee(Math.max(s.entered_at, end), exitAt, rate, tz, 0);
    return { fee: { ...fee, durationMs: exitAt - s.entered_at, nights: countNights(s.entered_at, exitAt, rate.overnightCheckMin, tz) }, passValidTo: p.valid_to, passValid: false };
  }
  return { fee: computeFee(s.entered_at, exitAt, rate, tz, lost ? s.lost_ticket_fee : 0), passValidTo: '', passValid: false };
}

export function quote(ctx: AppContext, actor: Actor, id: string, lost: boolean): QuoteDto {
  requirePerm(actor, 'gate.exit');
  const s = row(ctx, id);
  if (s.status === 'out') throw conflict('ALREADY_EXITED', 'Xe này đã được ghi ra', { exitedAt: s.exited_at });
  if (s.status === 'void') throw conflict('TICKET_VOID', `Vé ${s.code} đã bị hủy`);
  const now = ctx.now();
  return { serverNow: now, session: sessionDto(ctx, s), ...feeOf(ctx, s, now, lost) };
}

/** Người duyệt: chính người thao tác nếu có quyền duyệt, hoặc tài khoản quản lý nhập tại cổng (BR-G10). */
function approverFor(ctx: AppContext, actor: Actor, a: z.infer<typeof ApproverInput> | undefined): string {
  if (roleCan(actor.role, 'fee.approve')) return actor.userId;
  if (!a) throw forbidden('Cần quản lý duyệt: nhập tài khoản và mật khẩu người duyệt');
  const now = ctx.now();
  const key = `approve:${a.username.toLowerCase()}`;
  const wait = ctx.loginLimiter.check(key, now);
  if (wait > 0) throw new AppError(429, 'TOO_MANY_ATTEMPTS', `Nhập sai nhiều lần, thử lại sau ${wait} giây`);
  const u = ctx.db.get<Row>('SELECT * FROM users WHERE username = ?', a.username);
  if (!u || !u.active || !verifySecret(a.password, u.password_hash)) {
    ctx.loginLimiter.fail(key, now);
    throw forbidden('Tài khoản duyệt không đúng');
  }
  ctx.loginLimiter.success(key);
  if (!roleCan(u.role, 'fee.approve')) throw forbidden('Tài khoản này không có quyền duyệt');
  return u.id;
}

/**
 * Cho xe ra (BR-G07..G12): tính phí tới lúc ra, đối chiếu biển số, mất vé (thu thêm phí mất vé, ghi giấy tờ
 * đã kiểm), miễn phí / giảm giá / sai biển phải có người duyệt và lý do; lập phiếu thu, ghi khoản thu.
 * Ghi ra hai lần bị chặn: gửi lại cùng clientKey thì trả lại kết quả cũ, clientKey khác thì báo lỗi và ghi cảnh báo.
 */
export function exit(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof ExitInput>): ExitResultDto {
  requirePerm(actor, 'gate.exit');
  const s = row(ctx, id);
  if (s.status === 'out') {
    if (s.exit_client_key === i.clientKey) return { session: sessionDto(ctx, s, true), invoice: s.invoice_id ? getInvoice(ctx, s.invoice_id) : null };
    ctx.audit(actor, 'gate.double_exit', 'session', s.id, { code: s.code, plate: s.plate, exitedAt: s.exited_at });
    throw conflict('ALREADY_EXITED', `Xe vé ${s.code} đã được ghi ra trước đó. Không ghi ra lần nữa`, { exitedAt: s.exited_at });
  }
  if (s.status === 'void') throw conflict('TICKET_VOID', `Vé ${s.code} đã bị hủy`);
  const exitPlate = i.exitPlate.trim().toUpperCase();
  const exitNorm = normPlate(exitPlate);
  const mismatch = !!s.plate_norm && !!exitNorm && exitNorm !== s.plate_norm;
  if (mismatch && i.mismatchNote.trim().length < 3) throw badRequest('Biển số lúc ra khác lúc vào. Nhập lý do cho ra (tối thiểu 3 ký tự)');
  const lost = i.lost && s.kind === 'ticket';
  if (lost && i.lostNote.trim().length < 3) throw badRequest('Mất vé: ghi giấy tờ đã kiểm tra (tối thiểu 3 ký tự)');
  if (i.waive && i.waiveReason.trim().length < 3) throw badRequest('Nhập lý do miễn phí (tối thiểu 3 ký tự)');
  if (i.discount > 0 && i.discountReason.trim().length < 3) throw badRequest('Nhập lý do giảm giá (tối thiểu 3 ký tự)');
  const approvedBy = i.waive || i.discount > 0 || mismatch ? approverFor(ctx, actor, i.approver) : null;

  const now = ctx.now();
  const { fee } = feeOf(ctx, s, now, lost);
  if (!i.waive && i.discount > fee.total) throw badRequest('Giảm giá vượt quá số tiền');
  const total = i.waive ? 0 : fee.total - i.discount;
  ctx.db.tx(() => {
    const invoiceId =
      fee.total > 0
        ? insertInvoice(ctx, actor, {
            kind: 'exit',
            clientKey: `exit:${i.clientKey}`,
            sessionId: s.id,
            plate: s.plate || exitPlate,
            typeName: s.type_name,
            fee,
            feeAmount: fee.total,
            discount: i.waive ? 0 : i.discount,
            discountReason: i.waive ? '' : i.discountReason,
            waived: i.waive,
            approvedBy,
            total,
            note: [i.note, i.waive ? i.waiveReason : ''].filter(Boolean).join(' · '),
            payments: i.payments,
          })
        : null;
    const r = ctx.db.run(
      `UPDATE parking_sessions SET status = 'out', exited_at = ?, exited_by = ?, exit_plate = ?, exit_client_key = ?, lost = ?, lost_note = ?, plate_mismatch = ?,
         mismatch_note = ?, waived = ?, waive_reason = ?, approved_by = ?, nights = ?, total = ?, invoice_id = ?, updated_at = ? WHERE id = ? AND status = 'in'`,
      now,
      actor.userId,
      exitPlate,
      i.clientKey,
      lost,
      lost ? i.lostNote : '',
      mismatch,
      mismatch ? i.mismatchNote : '',
      i.waive,
      i.waive ? i.waiveReason : '',
      approvedBy,
      fee.nights,
      total,
      invoiceId,
      now,
      s.id,
    );
    if (r.changes === 0) throw conflict('ALREADY_EXITED', `Xe vé ${s.code} đã được ghi ra trước đó. Không ghi ra lần nữa`);
    ctx.audit(actor, 'exit.create', 'session', s.id, { code: s.code, plate: s.plate, fee: fee.total, total, nights: fee.nights, rule: fee.rule });
    if (lost) ctx.audit(actor, 'gate.lost', 'session', s.id, { code: s.code, plate: s.plate, lostFee: fee.lost, note: i.lostNote });
    if (mismatch) ctx.audit(actor, 'gate.mismatch', 'session', s.id, { code: s.code, entryPlate: s.plate, exitPlate, note: i.mismatchNote, approvedBy });
    if (i.waive) ctx.audit(actor, 'fee.waive', 'session', s.id, { code: s.code, amount: fee.total, reason: i.waiveReason, approvedBy });
    if (!i.waive && i.discount > 0) ctx.audit(actor, 'fee.discount', 'session', s.id, { code: s.code, discount: i.discount, reason: i.discountReason, approvedBy });
  });
  ctx.notify('lot', 'money');
  const after = row(ctx, s.id);
  return { session: sessionDto(ctx, after, true), invoice: after.invoice_id ? getInvoice(ctx, after.invoice_id) : null };
}

// ---------- sửa giờ vào / biển số, hủy lượt

function requireIn(ctx: AppContext, id: string): Row {
  const s = row(ctx, id);
  if (s.status !== 'in') throw conflict('NOT_IN_LOT', 'Chỉ sửa được lượt đang trong bãi. Lượt đã ra thì lập chứng từ điều chỉnh trên phiếu thu');
  return s;
}

/** Sửa giờ vào (BR-G09): có quyền, có lý do, không sau giờ hiện tại; lưu giá trị cũ / mới. */
export function editEntryTime(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof EditEntryTimeInput>): ParkingSessionDto {
  requirePerm(actor, 'time.adjust');
  const now = ctx.now();
  if (i.enteredAt > now) throw badRequest('Giờ vào không được sau giờ hiện tại');
  if (i.enteredAt < now - 366 * 86_400_000) throw badRequest('Giờ vào không hợp lệ');
  ctx.db.tx(() => {
    const s = requireIn(ctx, id);
    ctx.db.run('UPDATE parking_sessions SET entered_at = ?, updated_at = ? WHERE id = ?', i.enteredAt, now, id);
    ctx.db.run('INSERT INTO session_edits(id, session_id, field, old_value, new_value, reason, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), id, 'entry', String(s.entered_at), String(i.enteredAt), i.reason, actor.userId, now);
    ctx.audit(actor, 'entry.edit_time', 'session', id, { code: s.code, old: s.entered_at, new: i.enteredAt, reason: i.reason });
  });
  ctx.notify('lot');
  return getSession(ctx, actor, id);
}

/** Sửa biển số ghi sai lúc vào (BR-G09). Không đổi loại lượt (vé lượt / vé tháng) đã xác định lúc vào. */
export function editPlate(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof EditPlateInput>): ParkingSessionDto {
  requirePerm(actor, 'time.adjust');
  const plate = i.plate.trim().toUpperCase();
  const norm = normPlate(plate);
  ctx.db.tx(() => {
    const s = requireIn(ctx, id);
    if (norm && ctx.db.get("SELECT 1 FROM parking_sessions WHERE plate_norm = ? AND status = 'in' AND id <> ?", norm, id)) throw conflict('PLATE_IN_LOT', `Xe biển ${plate} đang trong bãi`);
    ctx.db.run('UPDATE parking_sessions SET plate = ?, plate_norm = ?, updated_at = ? WHERE id = ?', plate, norm, ctx.now(), id);
    ctx.db.run('INSERT INTO session_edits(id, session_id, field, old_value, new_value, reason, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), id, 'plate', s.plate, plate, i.reason, actor.userId, ctx.now());
    ctx.audit(actor, 'entry.edit_plate', 'session', id, { code: s.code, old: s.plate, new: plate, reason: i.reason });
  });
  ctx.notify('lot');
  return getSession(ctx, actor, id);
}

/** Hủy lượt vào nhầm (BR-G11): có quyền, có lý do; mã vé bị khóa vĩnh viễn, không dùng để ra được. */
export function voidEntry(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof VoidEntryInput>): ParkingSessionDto {
  requirePerm(actor, 'entry.void');
  ctx.db.tx(() => {
    const s = requireIn(ctx, id);
    ctx.db.run("UPDATE parking_sessions SET status = 'void', void_reason = ?, voided_by = ?, voided_at = ?, updated_at = ? WHERE id = ?", i.reason, actor.userId, ctx.now(), ctx.now(), id);
    ctx.audit(actor, 'entry.void', 'session', id, { code: s.code, plate: s.plate, reason: i.reason });
  });
  ctx.notify('lot');
  return getSession(ctx, actor, id);
}

// ---------- danh sách

export function listSessions(ctx: AppContext, actor: Actor, q: z.infer<typeof SessionQuery>): ParkingSessionDto[] {
  requirePerm(actor, 'lot.view');
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.q) {
    where.push('(s.code = ? OR s.plate_norm LIKE ?)');
    params.push(q.q.trim().toUpperCase(), `%${normPlate(q.q)}%`);
  }
  if (q.status) {
    where.push('s.status = ?');
    params.push(q.status);
  }
  if (q.typeId) {
    where.push('s.type_id = ?');
    params.push(q.typeId);
  }
  if (q.zoneId) {
    where.push('s.zone_id = ?');
    params.push(q.zoneId);
  }
  if (q.from || q.to) {
    const [start, end] = dayRange(ctx, q.from || q.to, q.to || q.from);
    // Lượt có mặt trong khoảng ngày: vào trước cuối khoảng và (chưa ra hoặc ra sau đầu khoảng)
    where.push('s.entered_at < ? AND (s.exited_at IS NULL OR s.exited_at >= ?)');
    params.push(end, start);
  }
  if (q.flag === 'lost') where.push('s.lost = 1');
  if (q.flag === 'waived') where.push('s.waived = 1');
  if (q.flag === 'mismatch') where.push('s.plate_mismatch = 1');
  if (q.flag === 'pass') where.push("s.kind = 'pass'");
  if (q.flag === 'edited') where.push('EXISTS (SELECT 1 FROM session_edits e WHERE e.session_id = s.id)');
  const rows = ctx.db.all<Row>(`${SESSION_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.entered_at DESC LIMIT ?`, ...params, q.flag === 'overnight' ? 5000 : q.limit);
  const list = rows.map((r) => sessionDto(ctx, r));
  return q.flag === 'overnight' ? list.filter((s) => s.nights > 0).slice(0, q.limit) : list;
}
