// SPDX-License-Identifier: GPL-3.0-or-later
// Nhật ký thao tác: ai làm gì, lúc nào, giá trị cũ / mới, lý do. Lọc theo loại thao tác, ngày, từ khóa.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ROLE_LABELS, type AuditRowDto, type SystemRole } from '@parking/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtNum, fmtVnd, todayIso } from '../lib/format.ts';
import { Card, Empty, Input, Loading, PageHeader, Select } from '../components/ui.tsx';

const ACTIONS: { id: string; label: string }[] = [
  { id: '', label: 'Tất cả' },
  { id: 'gate.', label: 'Cảnh báo cổng (dùng lại vé, ra hai lần, sai biển, mất vé, khu đầy)' },
  { id: 'entry.', label: 'Xe vào (ghi, sửa giờ / biển số, hủy lượt)' },
  { id: 'entry.edit', label: 'Sửa giờ vào / biển số' },
  { id: 'exit.', label: 'Xe ra' },
  { id: 'fee.', label: 'Miễn phí / giảm giá' },
  { id: 'pass.', label: 'Vé tháng' },
  { id: 'invoice.', label: 'Điều chỉnh phiếu thu' },
  { id: 'shift.', label: 'Ca thu ngân' },
  { id: 'type.', label: 'Loại xe & biểu giá' },
  { id: 'zone.', label: 'Khu & sức chứa' },
  { id: 'user.', label: 'Tài khoản' },
];

/** Tên thao tác hiện trong bảng; thao tác lạ thì hiện mã gốc. */
const ACTION_LABELS: Record<string, string> = {
  setup: 'Thiết lập lần đầu',
  login: 'Đăng nhập',
  change_password: 'Đổi mật khẩu',
  'demo.seed': 'Nạp dữ liệu mẫu',
  'type.create': 'Thêm loại xe',
  'type.update': 'Sửa loại xe, biểu giá',
  'zone.create': 'Thêm khu',
  'zone.update': 'Sửa khu, sức chứa',
  'shift.open': 'Mở ca',
  'shift.close': 'Đóng ca',
  'invoice.adjust': 'Điều chỉnh phiếu thu',
  'gate.plate_in_lot': 'Biển số đang có trong bãi',
  'gate.passback': 'Vé tháng dùng lại khi xe chưa ra',
  'gate.zone_full': 'Khu hết chỗ',
  'gate.ticket_reuse': 'Dùng lại vé đã ra',
  'gate.double_exit': 'Ghi ra hai lần',
  'gate.lost': 'Mất vé',
  'gate.mismatch': 'Sai biển số khi ra',
  'entry.create': 'Xe vào',
  'entry.edit_time': 'Sửa giờ vào',
  'entry.edit_plate': 'Sửa biển số',
  'entry.void': 'Hủy lượt vào',
  'exit.create': 'Xe ra',
  'fee.waive': 'Miễn phí',
  'fee.discount': 'Giảm giá',
  'pass.create': 'Bán vé tháng',
  'pass.update': 'Sửa vé tháng',
  'pass.renew': 'Gia hạn vé tháng',
  'pass.cancel': 'Hủy vé tháng',
  'shop.update': 'Sửa cài đặt bãi xe',
  'user.create': 'Thêm tài khoản',
  'user.update': 'Sửa tài khoản',
  'backup.create': 'Sao lưu dữ liệu',
  'settings.orders_excel': 'Xuất Excel phiếu thu',
};

type Kind = 'text' | 'money' | 'time' | 'day';
/** Trường hiện ở cột Chi tiết: nhãn và cách hiện. Trường không có ở đây (mã nội bộ…) thì bỏ qua. */
const FIELDS: Record<string, [string, Kind?]> = {
  code: ['Mã'],
  ref: ['Mã'],
  plate: ['Biển số'],
  entryPlate: ['Biển số lúc vào'],
  exitPlate: ['Biển số lúc ra'],
  type: ['Loại xe'],
  zone: ['Khu'],
  pass: ['Vé tháng'],
  capacity: ['Sức chứa'],
  inLot: ['Đang trong bãi'],
  exitedAt: ['Giờ ra', 'time'],
  fee: ['Phí', 'money'],
  total: ['Tổng cộng', 'money'],
  lostFee: ['Phí mất vé', 'money'],
  amount: ['Số tiền', 'money'],
  discount: ['Giảm giá', 'money'],
  from: ['Từ ngày', 'day'],
  to: ['Đến ngày', 'day'],
  months: ['Số tháng'],
  expected: ['Tiền theo sổ', 'money'],
  counted: ['Tiền đếm được', 'money'],
  diff: ['Chênh lệch', 'money'],
  openingCash: ['Tiền đầu ca', 'money'],
  vehiclesInLot: ['Đang trong bãi'],
  name: ['Tên'],
  holderName: ['Chủ xe'],
  phone: ['Điện thoại'],
  username: ['Tên đăng nhập'],
  role: ['Vai trò'],
  active: ['Đang dùng'],
  enabled: ['Đang dùng'],
  requirePlate: ['Bắt buộc biển số'],
  lostTicketFee: ['Phí mất vé', 'money'],
  monthlyPrice: ['Giá vé tháng', 'money'],
  rate: ['Biểu giá'],
  file: ['File'],
  note: ['Ghi chú'],
  reason: ['Lý do'],
};

function show(v: unknown, key: string, kind: Kind = 'text'): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? t('Có') : t('Không');
  if (key === 'role' && typeof v === 'string') return t(ROLE_LABELS[v as SystemRole] ?? v);
  if (typeof v === 'number') return kind === 'money' ? fmtVnd(v) : kind === 'time' ? fmtDateTime(v) : fmtNum(v);
  if (kind === 'day' && typeof v === 'string') return fmtDate(v);
  return typeof v === 'object' ? t('đã đổi') : String(v);
}

/** Chi tiết dễ đọc: nhãn và giá trị; sửa thì chỉ hiện chỗ đã đổi (cũ → mới). */
function details(action: string, meta: unknown): string[] {
  if (!meta || typeof meta !== 'object') return [];
  const m = meta as Record<string, unknown>;
  const out: string[] = [];
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  for (const [k, [label, kind]] of Object.entries(FIELDS)) if (k in m && m[k] !== null && m[k] !== '') out.push(`${t(label)}: ${show(m[k], k, kind)}`);
  if (isObj(m.old) && isObj(m.new)) {
    const [a, b] = [m.old, m.new];
    for (const [k, [label, kind]] of Object.entries(FIELDS)) {
      if (!(k in b) || JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      out.push(isObj(b[k]) ? `${t(label)}: ${t('đã đổi')}` : `${t(label)}: ${show(a[k], k, kind)} → ${show(b[k], k, kind)}`);
    }
  } else if ('new' in m) {
    const kind: Kind = action === 'entry.edit_time' ? 'time' : 'text';
    out.unshift(`${show(m.old, 'old', kind)} → ${show(m.new, 'new', kind)}`);
  }
  return out;
}

export default function Audit() {
  const [action, setAction] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const list = useQuery({ queryKey: ['audit', action, q, from, to], queryFn: () => api.get<AuditRowDto[]>(`/audit?action=${encodeURIComponent(action)}&q=${encodeURIComponent(q)}&from=${from}&to=${to}`) });
  return (
    <div>
      <PageHeader title={t('Nhật ký thao tác')} />
      <Card tour="audit-list">
        <div data-tour="audit-filter" className="mb-3 flex flex-wrap gap-2">
          <Select value={action} onChange={(e) => setAction(e.target.value)} className="w-64">
            {ACTIONS.map((a) => <option key={a.id} value={a.id}>{t(a.label)}</option>)}
          </Select>
          <Input placeholder={t('Từ khóa, người làm…')} value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        </div>
        {!list.data ? <Loading /> : list.data.length === 0 ? <Empty title={t('Không có thao tác')} /> : (
          <table className="w-full text-sm">
            <thead className="text-left text-slate-500"><tr><th className="py-2">{t('Thời điểm')}</th><th>{t('Người làm')}</th><th>{t('Thao tác')}</th><th>{t('Chi tiết')}</th></tr></thead>
            <tbody>
              {list.data.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="whitespace-nowrap py-2 pr-3">{fmtDateTime(r.createdAt)}</td>
                  <td className="py-2 pr-3">{r.userName}</td>
                  <td className="py-2 pr-3">{ACTION_LABELS[r.action] ? t(ACTION_LABELS[r.action]!) : r.action}</td>
                  <td className="max-w-xl break-words py-2 text-slate-600">{details(r.action, r.meta).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
