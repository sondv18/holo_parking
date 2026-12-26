// SPDX-License-Identifier: GPL-3.0-or-later
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import {
  AuditQuery,
  ChangePasswordInput,
  CloseShiftInput,
  EditEntryTimeInput,
  EditPlateInput,
  EntryInput,
  ExitInput,
  InvoiceAdjustInput,
  InvoiceQuery,
  LoginInput,
  LookupQuery,
  OpenShiftInput,
  PassCancelInput,
  PassCreateInput,
  PassInput,
  PassQuery,
  PassRenewInput,
  QuoteQuery,
  ReportQuery,
  SessionQuery,
  SetupInput,
  ShopInput,
  UserInput,
  VehicleTypeInput,
  VoidEntryInput,
  ZoneInput,
  permissionsOf,
  roleCan,
  type MeDto,
} from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import { forbidden, unauthorized } from '../core/errors.ts';
import * as auth from '../app/auth.ts';
import { resetTopPassword, topAccounts } from '../app/recovery.ts';
import * as users from '../app/users.ts';
import * as shop from '../app/shop.ts';
import * as lot from '../app/lot.ts';
import * as parking from '../app/parking.ts';
import * as passes from '../app/passes.ts';
import * as money from '../app/money.ts';
import * as system from '../app/system.ts';
import { EXIT_INSTALL_UPDATE, prepareInstall, startUpdate, updateState } from '../app/selfUpdate.ts';
import * as audit from '../app/audit.ts';
import * as demo from '../app/demo.ts';
import * as reports from '../app/reports.ts';
import { requirePerm } from '../app/perm.ts';
import { reqLang, SESSION_COOKIE } from './app.ts';
import { backupOptions, createBackup, listBackups } from '../core/backup.ts';
import * as ordersExcel from '../app/ordersExcel.ts';

const actorOf = (req: FastifyRequest): Actor => {
  if (!req.actor) throw unauthorized();
  return req.actor;
};
const Id = z.object({ id: z.string().min(1).max(64) });

export async function registerRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /** Đóng máy chủ sau khi trả lời xong; launcher đọc mã thoát để biết việc tiếp theo. */
  const exitSoon = (code: number) => {
    if (ctx.opts.exit) return ctx.opts.exit(code);
    setTimeout(() => {
      app.close().finally(() => {
        ctx.db.close();
        process.exit(code);
      });
    }, 100);
  };
  /** Máy khác trong mạng LAN không được đóng phần mềm và mở bộ cài trên máy này. */
  const onThisPc = (req: FastifyRequest) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
  const ownerHere = (req: FastifyRequest) => {
    if (actorOf(req).role !== 'owner') throw forbidden();
    if (!onThisPc(req)) throw forbidden('Chỉ cập nhật được trên chính máy cài phần mềm');
  };
  const P = '/api/v1';
  const xlsx = (reply: FastifyReply, name: string, buf: Buffer) =>
    reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(buf);

  // ---------- hệ thống / xác thực
  app.get(`${P}/health`, async () => ({ ok: true, version: ctx.opts.version }));

  // ---------- launcher bản Windows (xác thực bằng token trong file cục bộ, xem app.ts)
  app.post(`${P}/launcher/backup`, async () => {
    if (!auth.isSetupDone(ctx)) return { ok: false };
    return { ok: true, file: path.basename(createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thu-cong')) };
  });
  // Đặt lại mật khẩu khi chủ quên (biểu tượng cạnh đồng hồ). Danh sách dạng văn bản: mỗi dòng tên đăng nhập<TAB>họ tên.
  app.get(`${P}/launcher/accounts`, async (_req, reply) => {
    const list = auth.isSetupDone(ctx) ? topAccounts(ctx) : [];
    return reply.type('text/plain; charset=utf-8').send(list.map((a) => `${a.username}\t${a.fullName.replace(/\s+/g, ' ')}\n`).join(''));
  });
  app.post(`${P}/launcher/reset-password`, async (req) => {
    const b = (req.body ?? {}) as { username?: unknown; password?: unknown };
    resetTopPassword(ctx, String(b.username ?? ''), String(b.password ?? ''), 'launcher');
    return { ok: true };
  });
  app.post(`${P}/launcher/shutdown`, async (_req, reply) => {
    if (auth.isSetupDone(ctx)) {
      try {
        createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thoat');
      } catch (e) {
        app.log.error(e);
      }
    }
    reply.send({ ok: true });
    exitSoon(0);
    return reply;
  });
  // Mở trang hiện tại trong trình duyệt mặc định (chỉ bản chạy trên máy, chỉ từ chính máy đó).
  app.post(`${P}/system/open-browser`, async (req) => {
    if (ctx.isServer) throw forbidden('Chức năng này chỉ dùng khi chạy trên một máy');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip)) throw forbidden('Chỉ mở được trình duyệt trên chính máy chạy HOLO Parking');
    const b = z.object({ path: z.string().max(500).regex(/^\/[\w\-/?=&.%]*$/) }).parse(req.body);
    const url = `http://${req.headers.host ?? '127.0.0.1'}${b.path}`;
    if (process.env.PK_NO_OPEN !== '1') {
      if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    return { ok: true, url };
  });

  app.get(`${P}/setup/status`, async () => ({
    setup: auth.isSetupDone(ctx),
    mode: ctx.isServer ? 'server' : 'desktop',
    needsToken: !!ctx.opts.server?.setupToken,
    version: ctx.opts.version,
  }));
  app.post(`${P}/setup`, async (req) => {
    auth.setup(ctx, SetupInput.parse(req.body));
    return { ok: true };
  });
  app.post(`${P}/auth/login`, async (req, reply) => {
    const r = auth.login(ctx, LoginInput.parse(req.body), req.ip, String(req.headers['user-agent'] ?? ''));
    reply.setCookie(SESSION_COOKIE, r.token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !!ctx.opts.server?.secureCookie, maxAge: 30 * 24 * 3600 });
    return r.me;
  });
  app.post(`${P}/auth/logout`, async (req, reply) => {
    auth.logout(ctx, actorOf(req));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
  app.get(`${P}/auth/me`, async (req) => {
    const a = actorOf(req);
    const me: MeDto = { id: a.userId, username: a.username, fullName: a.fullName, role: a.role, permissions: permissionsOf(a.role), csrfToken: req.csrf ?? '' };
    return me;
  });
  app.post(`${P}/auth/password`, async (req) => {
    auth.changePassword(ctx, actorOf(req), ChangePasswordInput.parse(req.body));
    return { ok: true };
  });

  // ---------- thông tin bãi xe
  app.get(`${P}/shop`, async (req) => {
    actorOf(req);
    return shop.getShop(ctx);
  });
  app.put(`${P}/shop`, async (req) => shop.saveShop(ctx, actorOf(req), ShopInput.parse(req.body)));

  // ---------- tài khoản
  app.get(`${P}/users`, async (req) => users.listUsers(ctx, actorOf(req)));
  app.post(`${P}/users`, async (req) => users.saveUser(ctx, actorOf(req), null, UserInput.parse(req.body)));
  app.put(`${P}/users/:id`, async (req) => users.saveUser(ctx, actorOf(req), Id.parse(req.params).id, UserInput.parse(req.body)));

  // ---------- khu, loại xe & biểu giá, sức chứa
  app.get(`${P}/zones`, async (req) => {
    actorOf(req);
    return lot.listZones(ctx);
  });
  app.post(`${P}/zones`, async (req) => lot.saveZone(ctx, actorOf(req), null, ZoneInput.parse(req.body)));
  app.put(`${P}/zones/:id`, async (req) => lot.saveZone(ctx, actorOf(req), Id.parse(req.params).id, ZoneInput.parse(req.body)));
  app.get(`${P}/vehicle-types`, async (req) => {
    actorOf(req);
    return lot.listTypes(ctx);
  });
  app.post(`${P}/vehicle-types`, async (req) => lot.saveType(ctx, actorOf(req), null, VehicleTypeInput.parse(req.body)));
  app.put(`${P}/vehicle-types/:id`, async (req) => lot.saveType(ctx, actorOf(req), Id.parse(req.params).id, VehicleTypeInput.parse(req.body)));
  app.get(`${P}/occupancy`, async (req) => {
    const a = actorOf(req);
    if (!roleCan(a.role, 'lot.view') && !roleCan(a.role, 'report.view')) throw forbidden();
    return { serverNow: ctx.now(), occupancy: lot.occupancy(ctx) };
  });
  app.post(`${P}/demo/seed`, async (req) => demo.seedDemo(ctx, actorOf(req)));
  app.get(`${P}/time`, async () => ({ serverNow: ctx.now() }));

  // ---------- LƯỢT GỬI: cổng vào, cổng ra, xe trong bãi
  app.post(`${P}/entries`, async (req) => parking.enter(ctx, actorOf(req), EntryInput.parse(req.body)));
  app.get(`${P}/gate/lookup`, async (req) => parking.lookup(ctx, actorOf(req), LookupQuery.parse(req.query)));
  app.get(`${P}/parking`, async (req) => parking.listSessions(ctx, actorOf(req), SessionQuery.parse(req.query)));
  app.get(`${P}/parking/export`, async (req, reply) => {
    const q = SessionQuery.parse(req.query);
    return xlsx(reply, `luot-xe_${q.from || 'tat-ca'}_${q.to || ''}.xlsx`, await reports.sessionsXlsx(ctx, actorOf(req), q, reqLang(req)));
  });
  app.get(`${P}/parking/:id`, async (req) => parking.getSession(ctx, actorOf(req), Id.parse(req.params).id));
  app.get(`${P}/parking/:id/photo`, async (req, reply) => {
    const p = parking.readPhoto(ctx, actorOf(req), Id.parse(req.params).id);
    return reply.header('Content-Type', p.type).header('Cache-Control', 'private, max-age=3600').send(p.data);
  });
  app.get(`${P}/parking/:id/quote`, async (req) => parking.quote(ctx, actorOf(req), Id.parse(req.params).id, QuoteQuery.parse(req.query).lost === '1'));
  app.post(`${P}/parking/:id/exit`, async (req) => parking.exit(ctx, actorOf(req), Id.parse(req.params).id, ExitInput.parse(req.body)));
  app.post(`${P}/parking/:id/entry-time`, async (req) => parking.editEntryTime(ctx, actorOf(req), Id.parse(req.params).id, EditEntryTimeInput.parse(req.body)));
  app.post(`${P}/parking/:id/plate`, async (req) => parking.editPlate(ctx, actorOf(req), Id.parse(req.params).id, EditPlateInput.parse(req.body)));
  app.post(`${P}/parking/:id/void`, async (req) => parking.voidEntry(ctx, actorOf(req), Id.parse(req.params).id, VoidEntryInput.parse(req.body)));

  // ---------- vé tháng
  app.get(`${P}/passes`, async (req) => passes.listPasses(ctx, actorOf(req), PassQuery.parse(req.query)));
  app.post(`${P}/passes`, async (req) => passes.createPass(ctx, actorOf(req), PassCreateInput.parse(req.body)));
  app.get(`${P}/passes/:id`, async (req) => passes.getPass(ctx, actorOf(req), Id.parse(req.params).id));
  app.put(`${P}/passes/:id`, async (req) => passes.updatePass(ctx, actorOf(req), Id.parse(req.params).id, PassInput.parse(req.body)));
  app.post(`${P}/passes/:id/renew`, async (req) => passes.renewPass(ctx, actorOf(req), Id.parse(req.params).id, PassRenewInput.parse(req.body)));
  app.post(`${P}/passes/:id/cancel`, async (req) => passes.cancelPass(ctx, actorOf(req), Id.parse(req.params).id, PassCancelInput.parse(req.body)));

  // ---------- phiếu thu
  app.get(`${P}/invoices`, async (req) => money.listInvoices(ctx, actorOf(req), InvoiceQuery.parse(req.query)));
  app.get(`${P}/invoices/:id`, async (req) => {
    const a = actorOf(req);
    if (!permissionsOf(a.role).some((p) => p === 'gate.exit' || p === 'pass.manage' || p === 'report.view')) throw forbidden();
    return money.getInvoice(ctx, Id.parse(req.params).id);
  });
  app.post(`${P}/invoices/:id/adjust`, async (req) => money.adjustInvoice(ctx, actorOf(req), Id.parse(req.params).id, InvoiceAdjustInput.parse(req.body)));

  // ---------- ca thu ngân
  app.get(`${P}/shifts/current`, async (req) => ({ shift: money.myShift(ctx, actorOf(req)) }));
  app.get(`${P}/shifts`, async (req) => {
    const r = ReportQuery.parse(req.query);
    return money.listShifts(ctx, actorOf(req), r.from, r.to);
  });
  app.post(`${P}/shifts`, async (req) => money.openShift(ctx, actorOf(req), OpenShiftInput.parse(req.body)));
  app.post(`${P}/shifts/:id/close`, async (req) => money.closeShift(ctx, actorOf(req), Id.parse(req.params).id, CloseShiftInput.parse(req.body)));

  // ---------- báo cáo, xuất Excel, nhật ký, sao lưu
  app.get(`${P}/dashboard`, async (req) => reports.dashboard(ctx, actorOf(req)));
  app.get(`${P}/reports`, async (req) => {
    const r = ReportQuery.parse(req.query);
    return reports.report(ctx, actorOf(req), r.from, r.to);
  });
  app.get(`${P}/reports/export`, async (req, reply) => {
    const r = ReportQuery.parse(req.query);
    return xlsx(reply, `bao-cao-bai-xe_${r.from}_${r.to}.xlsx`, await reports.reportXlsx(ctx, actorOf(req), r.from, r.to, reqLang(req)));
  });
  // Cập nhật ngay (bản cài Windows): tải, sao lưu, rồi thoát để launcher mở bộ cài
  app.post(`${P}/system/update/start`, async (req) => {
    ownerHere(req);
    return startUpdate(ctx);
  });
  app.get(`${P}/system/update/status`, async (req) => {
    ownerHere(req);
    return updateState(ctx);
  });
  app.post(`${P}/system/update/install`, async (req, reply) => {
    ownerHere(req);
    const r = await prepareInstall(ctx, actorOf(req));
    reply.send({ ok: true, ...r });
    exitSoon(EXIT_INSTALL_UPDATE);
    return reply;
  });
  app.get(`${P}/system/update-check`, async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    const u = await system.checkForUpdate(ctx, z.object({ force: z.enum(['0', '1']).default('0') }).parse(req.query).force === '1');
    return onThisPc(req) ? u : { ...u, canInstall: false };
  });
  app.get(`${P}/audit`, async (req) => audit.listAudit(ctx, actorOf(req), AuditQuery.parse(req.query)));
  app.get(`${P}/backups`, async (req) => {
    requirePerm(actorOf(req), 'backup.manage');
    return listBackups(backupOptions(ctx.opts.dataDir));
  });
  app.post(`${P}/backups`, async (req) => {
    const a = actorOf(req);
    requirePerm(a, 'backup.manage');
    const file = path.basename(createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thu-cong'));
    ctx.audit(a, 'backup.create', null, null, { file });
    return { file };
  });
  // Excel đơn hàng hằng ngày (tùy chọn trong Sao lưu, mặc định bật, giữ 5 bản)
  app.get(`${P}/backups/orders-excel`, async (req) => {
    requirePerm(actorOf(req), 'backup.manage');
    return { enabled: ordersExcel.ordersExcelEnabled(ctx), keep: ordersExcel.ORDERS_EXCEL_KEEP, items: ordersExcel.listOrdersExcel(ctx) };
  });
  app.put(`${P}/backups/orders-excel`, async (req) => {
    const a = actorOf(req);
    requirePerm(a, 'settings.manage');
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    ordersExcel.setOrdersExcelEnabled(ctx, enabled);
    ctx.audit(a, 'settings.orders_excel', 'settings', 'backupOrdersExcel', { enabled });
    return { enabled };
  });
  app.get(`${P}/backups/orders-excel/:name/download`, async (req, reply) => {
    requirePerm(actorOf(req), 'backup.manage');
    const name = (req.params as { name: string }).name;
    return xlsx(reply, name, ordersExcel.readOrdersExcel(ctx, name));
  });

  // ---------- cập nhật tức thời cho các màn hình đang mở (cổng, xe trong bãi, vé tháng, tổng quan)
  const streams = new Set<() => void>();
  app.addHook('onClose', async () => {
    for (const end of [...streams]) end();
  });
  app.get(`${P}/events`, async (req, reply) => {
    actorOf(req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('event: hello\ndata: {}\n\n');
    const onChange = (kind: string) => res.write(`event: change\ndata: ${JSON.stringify({ kind })}\n\n`);
    ctx.events.on('change', onChange);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    const stop = () => {
      clearInterval(ping);
      ctx.events.off('change', onChange);
      streams.delete(end);
    };
    const end = () => {
      stop();
      res.end();
    };
    streams.add(end);
    req.raw.on('close', stop);
  });
}
