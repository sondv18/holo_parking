// SPDX-License-Identifier: GPL-3.0-or-later
// Migration chỉ THÊM MỚI, không sửa migration đã phát hành. Thời gian lưu mili-giây UTC.
// Mô hình: bãi (zones, vehicle_types, zone_capacity) — vé tháng (monthly_passes, pass_renewals) — LƯỢT GỬI
// (parking_sessions, session_edits) — tiền (shifts, invoices, payments). Xem docs/02-dac-ta.md.

export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    name: '0001_init',
    sql: `
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','guard')),
  active INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  meta_json TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_time ON audit_log(created_at);
`,
  },
  {
    // Khu, loại xe (biểu giá chụp vào rate_json), sức chứa theo khu × loại xe.
    name: '0002_lot',
    sql: `
CREATE TABLE zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE vehicle_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  require_plate INTEGER NOT NULL DEFAULT 1,
  lost_ticket_fee INTEGER NOT NULL DEFAULT 0,
  monthly_price INTEGER NOT NULL DEFAULT 0,
  rate_json TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE zone_capacity (
  zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  type_id TEXT NOT NULL REFERENCES vehicle_types(id),
  capacity INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (zone_id, type_id)
);
`,
  },
  {
    // Vé tháng: xe đăng ký theo biển số + loại xe, hiệu lực theo NGÀY ĐỊA PHƯƠNG [valid_from, valid_to].
    name: '0003_passes',
    sql: `
CREATE TABLE monthly_passes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  plate TEXT NOT NULL,
  plate_norm TEXT NOT NULL,
  type_id TEXT NOT NULL REFERENCES vehicle_types(id),
  holder_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  cancelled_by TEXT,
  cancelled_at INTEGER,
  client_key TEXT UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Một biển số chỉ có một vé tháng đang dùng (BR-P01).
CREATE UNIQUE INDEX uq_pass_active_plate ON monthly_passes(plate_norm) WHERE status = 'active';
CREATE INDEX idx_pass_valid_to ON monthly_passes(valid_to);

CREATE TABLE pass_renewals (
  id TEXT PRIMARY KEY,
  pass_id TEXT NOT NULL REFERENCES monthly_passes(id) ON DELETE CASCADE,
  client_key TEXT UNIQUE,
  months INTEGER NOT NULL,
  from_day TEXT NOT NULL,
  to_day TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  invoice_id TEXT,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_pass_renewals_pass ON pass_renewals(pass_id, created_at);
`,
  },
  {
    // LƯỢT GỬI: mỗi lần xe vào là một dòng; mã vé không bao giờ dùng lại (code UNIQUE, không xóa lượt).
    name: '0004_parking',
    sql: `
CREATE TABLE parking_sessions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  client_key TEXT UNIQUE,
  exit_client_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'in' CHECK (status IN ('in','out','void')),
  kind TEXT NOT NULL DEFAULT 'ticket' CHECK (kind IN ('ticket','pass')),
  pass_id TEXT REFERENCES monthly_passes(id),
  type_id TEXT NOT NULL REFERENCES vehicle_types(id),
  type_name TEXT NOT NULL,
  zone_id TEXT NOT NULL REFERENCES zones(id),
  zone_name TEXT NOT NULL,
  plate TEXT NOT NULL DEFAULT '',
  plate_norm TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  rate_json TEXT NOT NULL,
  lost_ticket_fee INTEGER NOT NULL DEFAULT 0,
  entered_at INTEGER NOT NULL,
  entered_by TEXT,
  exited_at INTEGER,
  exited_by TEXT,
  exit_plate TEXT NOT NULL DEFAULT '',
  lost INTEGER NOT NULL DEFAULT 0,
  lost_note TEXT NOT NULL DEFAULT '',
  plate_mismatch INTEGER NOT NULL DEFAULT 0,
  mismatch_note TEXT NOT NULL DEFAULT '',
  waived INTEGER NOT NULL DEFAULT 0,
  waive_reason TEXT NOT NULL DEFAULT '',
  approved_by TEXT,
  nights INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  invoice_id TEXT,
  void_reason TEXT NOT NULL DEFAULT '',
  voided_by TEXT,
  voided_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_parking_status ON parking_sessions(status, entered_at);
CREATE INDEX idx_parking_entered ON parking_sessions(entered_at);
CREATE INDEX idx_parking_exited ON parking_sessions(exited_at);
CREATE INDEX idx_parking_plate ON parking_sessions(plate_norm);
CREATE INDEX idx_parking_pass ON parking_sessions(pass_id);
-- Chống ghi vào trùng ở tầng dữ liệu: một biển số chỉ có một lượt đang trong bãi (BR-G03),
-- một vé tháng chỉ có một xe đang trong bãi (chống dùng chung vé tháng, BR-P04).
CREATE UNIQUE INDEX uq_parking_plate_in ON parking_sessions(plate_norm) WHERE status = 'in' AND plate_norm <> '';
CREATE UNIQUE INDEX uq_parking_pass_in ON parking_sessions(pass_id) WHERE status = 'in' AND pass_id IS NOT NULL;

-- Lịch sử sửa giờ vào / biển số: giá trị cũ, mới, lý do, người, lúc (BR-G09).
CREATE TABLE session_edits (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES parking_sessions(id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('entry','plate')),
  old_value TEXT NOT NULL,
  new_value TEXT NOT NULL,
  reason TEXT NOT NULL,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_session_edits_session ON session_edits(session_id);
`,
  },
  {
    // Tiền: ca thu ngân, phiếu thu (phí gửi xe lúc ra, bán / gia hạn vé tháng, chứng từ điều chỉnh liên kết),
    // các khoản thu / chi — mọi khoản gắn ca để đối soát cuối ca (BR-C..).
    name: '0005_money',
    sql: `
CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opening_cash INTEGER NOT NULL DEFAULT 0,
  counted_cash INTEGER,
  expected_cash INTEGER,
  note TEXT NOT NULL DEFAULT '',
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT
);
CREATE UNIQUE INDEX uq_shift_open_user ON shifts(user_id) WHERE status = 'open';

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('exit','pass','adjust')),
  ref_invoice_id TEXT REFERENCES invoices(id),
  session_id TEXT REFERENCES parking_sessions(id),
  pass_id TEXT REFERENCES monthly_passes(id),
  client_key TEXT UNIQUE,
  plate TEXT NOT NULL DEFAULT '',
  type_name TEXT NOT NULL DEFAULT '',
  fee_json TEXT,
  fee_amount INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  discount_reason TEXT NOT NULL DEFAULT '',
  waived INTEGER NOT NULL DEFAULT 0,
  approved_by TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  shift_id TEXT REFERENCES shifts(id),
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_invoices_time ON invoices(created_at);
CREATE INDEX idx_invoices_session ON invoices(session_id);
CREATE INDEX idx_invoices_pass ON invoices(pass_id);
CREATE INDEX idx_invoices_ref ON invoices(ref_invoice_id);

-- amount có dấu: thu vào dương, chi ra (tiền thối, hoàn tiền) âm.
CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('payment','refund','adjust')),
  invoice_id TEXT REFERENCES invoices(id),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','card')),
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  shift_id TEXT REFERENCES shifts(id),
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_payments_invoice ON payments(invoice_id);
CREATE INDEX idx_payments_shift ON payments(shift_id);
`,
  },
];
