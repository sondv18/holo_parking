// SPDX-License-Identifier: GPL-3.0-or-later
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { Db } from '../apps/server/src/db/database.ts';
import { AppContext } from '../apps/server/src/core/context.ts';
import { buildApp } from '../apps/server/src/http/app.ts';

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
}

/** Đồng hồ giả lập cho test tính phí: clock.now đổi được giữa các bước. */
export interface Clock {
  now: number;
}

export async function makeApp(opts: { clock?: Clock; dbPath?: string } = {}): Promise<TestApp> {
  const db = new Db(opts.dbPath ?? ':memory:');
  db.migrate();
  const clock = opts.clock;
  // Thư mục dữ liệu tạm (ảnh lúc vào ghi vào đây), không ghi vào thư mục mã nguồn
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-test-'));
  const ctx = new AppContext(db, { dataDir, version: 'test', masterKey: randomBytes(32), now: clock ? () => clock.now : undefined });
  const app = await buildApp(ctx);
  return { app, ctx };
}

/** Phiên đăng nhập: giữ cookie + CSRF, gọi API gọn. */
export class Client {
  cookie = '';
  csrf = '';
  constructor(private app: FastifyInstance) {}

  async login(username: string, password: string) {
    const r = await this.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { host: '127.0.0.1' }, payload: { username, password } });
    if (r.statusCode !== 200) throw new Error(`login ${r.statusCode} ${r.body}`);
    this.cookie = String(r.headers['set-cookie']).split(';')[0]!;
    this.csrf = r.json().csrfToken;
    return r.json();
  }

  async req(method: string, url: string, payload?: unknown) {
    const r = await this.app.inject({
      method: method as any,
      url: '/api/v1' + url,
      headers: { host: '127.0.0.1', cookie: this.cookie, 'x-csrf-token': this.csrf },
      ...(payload === undefined ? {} : { payload: payload as any }),
    });
    return r;
  }
  async ok<T = any>(method: string, url: string, payload?: unknown): Promise<T> {
    const r = await this.req(method, url, payload);
    if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode} ${r.body}`);
    return r.json() as T;
  }
}

export async function setupOwner(app: FastifyInstance): Promise<Client> {
  const r = await app.inject({
    method: 'POST',
    url: '/api/v1/setup',
    headers: { host: '127.0.0.1' },
    payload: { fullName: 'Chủ', username: 'owner', password: 'owner12345' },
  });
  if (r.statusCode !== 200) throw new Error(r.body);
  const c = new Client(app);
  await c.login('owner', 'owner12345');
  return c;
}

export const TZ = 'Asia/Ho_Chi_Minh';

/**
 * Bãi mẫu cho test: xe máy vé lượt (ngày 5k, đêm 18:00–06:00 10k, qua đêm 00:00 thêm 15k, miễn phí 5 phút,
 * mất vé 50k, vé tháng 120k); ô tô theo block (2 giờ đầu 30k, mỗi giờ sau 15k, trần 150k/24 giờ, miễn phí 10 phút,
 * mất vé 200k). Khu A: 2 chỗ xe máy; khu B: 5 chỗ ô tô.
 */
export async function seedLot(cl: Client) {
  await cl.ok('PUT', '/shop', { name: 'Bãi xe Test', timezone: TZ, requireShift: true, blockWhenFull: true, passWarnDays: 7 });
  const base = { nightStartMin: 18 * 60, nightEndMin: 6 * 60, overnightCheckMin: 0 };
  const moto = await cl.ok<{ id: string }>('POST', '/vehicle-types', {
    name: 'Xe máy',
    code: 'XM',
    lostTicketFee: 50_000,
    monthlyPrice: 120_000,
    rate: { ...base, mode: 'turn', dayPrice: 5_000, nightPrice: 10_000, overnightFee: 15_000, graceMinutes: 5 },
  });
  const car = await cl.ok<{ id: string }>('POST', '/vehicle-types', {
    name: 'Ô tô',
    code: 'OTO',
    lostTicketFee: 200_000,
    monthlyPrice: 1_500_000,
    rate: { ...base, mode: 'block', firstMinutes: 120, firstPrice: 30_000, nextMinutes: 60, nextPrice: 15_000, dailyCap: 150_000, graceMinutes: 10 },
  });
  const zoneA = await cl.ok<{ id: string }>('POST', '/zones', { name: 'Khu A', capacities: [{ typeId: moto.id, capacity: 2 }] });
  const zoneB = await cl.ok<{ id: string }>('POST', '/zones', { name: 'Khu B', capacities: [{ typeId: car.id, capacity: 5 }] });
  return { moto: moto.id, car: car.id, zoneA: zoneA.id, zoneB: zoneB.id };
}
