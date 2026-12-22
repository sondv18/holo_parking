// SPDX-License-Identifier: GPL-3.0-or-later
// Chạy thử HOLO Parking với dữ liệu mẫu (chỉ để thử trên máy dev, không dùng cho bãi thật).
//   pnpm build && node scripts/demo.mjs
// - Máy chủ chạy cổng 48370 (PK_DEMO_PORT), dữ liệu ở .devdata/demo (PK_DEMO_DATA, xóa đi để làm lại từ đầu).
// - Mật khẩu chủ bãi lấy từ PK_DEMO_OWNER_PASSWORD; bỏ trống thì tự sinh. Mật khẩu các tài khoản thử ghi
//   vào .devdata/test-credentials.txt (thư mục .devdata không vào git), KHÔNG in ra màn hình.
// - Lần đầu: thiết lập chủ bãi, tạo dữ liệu mẫu, thêm 1 quản lý / 1 thu ngân / 1 bảo vệ, mở ca và cho vài
//   xe ra (một lượt mất vé) để Tổng quan, Báo cáo, Ca thu ngân có số liệu.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PK_DEMO_PORT || 48370);
const dataDir = path.resolve(root, process.env.PK_DEMO_DATA || '.devdata/demo');
const credFile = path.join(root, '.devdata', 'test-credentials.txt');
const base = `http://127.0.0.1:${port}/api/v1`;

fs.mkdirSync(dataDir, { recursive: true });

function loadCreds() {
  const out = {};
  if (!fs.existsSync(credFile)) return out;
  for (const line of fs.readFileSync(credFile, 'utf8').split(/\r?\n/)) {
    const m = /^(\w+)\s+(\S+)\s+(\S+)$/.exec(line.trim());
    if (m) out[m[1]] = { username: m[2], password: m[3] };
  }
  return out;
}
const pw = () => crypto.randomBytes(9).toString('base64url');
const creds = loadCreds();
creds.owner ??= { username: 'chubai', password: process.env.PK_DEMO_OWNER_PASSWORD || pw() };
if (process.env.PK_DEMO_OWNER_PASSWORD) creds.owner.password = process.env.PK_DEMO_OWNER_PASSWORD;
creds.manager ??= { username: 'quanly', password: pw() };
creds.cashier ??= { username: 'thungan', password: pw() };
creds.guard ??= { username: 'baove', password: pw() };
fs.writeFileSync(
  credFile,
  '# Tài khoản thử HOLO Parking (chỉ dữ liệu mẫu trên máy dev)\n' +
    Object.entries(creds).map(([role, c]) => `${role} ${c.username} ${c.password}`).join('\n') + '\n',
  { mode: 0o600 },
);

const server = spawn(process.execPath, [path.join(root, 'apps/server/dist/main.cjs')], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PK_PORT: String(port), PK_DATA_DIR: dataDir, PK_WEB_DIR: path.join(root, 'apps/web/dist') },
});
const stop = () => { server.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));

let cookie = '';
let csrf = '';
async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf, Origin: `http://127.0.0.1:${port}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${data.message ?? data.error ?? ''}`);
  return data;
}
const key = () => crypto.randomUUID();

async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/health')).ok) return; } catch { /* chưa lên */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Máy chủ không lên');
}

async function seed() {
  await waitUp();
  const st = await call('GET', '/setup/status');
  if (st.setup) { console.log(`[demo] Đã có dữ liệu ở ${path.relative(root, dataDir)} — mở http://127.0.0.1:${port}`); return; }
  await call('POST', '/setup', { fullName: 'Chủ bãi (thử)', username: creds.owner.username, password: creds.owner.password });
  const me = await call('POST', '/auth/login', creds.owner);
  csrf = me.csrfToken ?? (await call('GET', '/auth/me')).csrfToken;
  await call('POST', '/demo/seed', {});
  await call('POST', '/users', { username: creds.manager.username, fullName: 'Quản lý (thử)', role: 'manager', password: creds.manager.password, active: true });
  await call('POST', '/users', { username: creds.cashier.username, fullName: 'Thu ngân (thử)', role: 'cashier', password: creds.cashier.password, active: true });
  await call('POST', '/users', { username: creds.guard.username, fullName: 'Bảo vệ (thử)', role: 'guard', password: creds.guard.password, active: true });
  await call('POST', '/shifts', { openingCash: 500000, note: 'Ca thử' });
  const inLot = (await call('GET', '/parking?status=in')).filter((s) => s.kind === 'ticket');
  for (const [i, s] of inLot.slice(0, 3).entries()) {
    const lost = i === 2;
    const q = await call('GET', `/parking/${s.id}/quote?lost=${lost ? 1 : 0}`);
    await call('POST', `/parking/${s.id}/exit`, {
      clientKey: key(), exitPlate: s.plate, lost, lostNote: lost ? 'Đã kiểm giấy đăng ký xe' : '',
      payments: q.fee.total > 0 ? [{ method: 'cash', amount: q.fee.total }] : [],
    });
  }
  console.log(`[demo] Đã tạo dữ liệu mẫu — mở http://127.0.0.1:${port} (tài khoản trong ${path.relative(root, credFile)})`);
}

seed().catch((e) => { console.error('[demo]', e.message); });
