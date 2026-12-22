// SPDX-License-Identifier: GPL-3.0-or-later
// Vé tháng: xe đăng ký (biển số, loại xe, chủ xe), hiệu lực, bán mới / gia hạn có thu tiền, hủy vé, lượt ra
// vào; lọc còn hạn / sắp hết hạn / hết hạn (BR-P01..P06).
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Plus } from 'lucide-react';
import { addDays, PAY_METHOD_LABELS, PAY_METHODS, passEndDay, type PassDto, type PassState, type PayMethod, type VehicleTypeDto } from '@parking/shared';
import { api, errMsg } from '../lib/api.ts';
import { useStableKey } from '../lib/live.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtVnd, todayIso } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select } from '../components/ui.tsx';

const STATE: Record<PassState, { label: string; color: string }> = {
  active: { label: 'Còn hiệu lực', color: 'emerald' },
  expiring: { label: 'Sắp hết hạn', color: 'amber' },
  expired: { label: 'Hết hạn', color: 'red' },
  cancelled: { label: 'Đã hủy', color: 'slate' },
  future: { label: 'Chưa tới hạn', color: 'blue' },
};

export default function Passes() {
  const can = useApp((s) => s.can);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [typeId, setTypeId] = useState('');
  const [open, setOpen] = useState<PassDto | 'new' | null>(null);
  const types = useQuery({ queryKey: ['vehicle-types'], queryFn: () => api.get<VehicleTypeDto[]>('/vehicle-types') });
  const params = new URLSearchParams({ q, status, typeId });
  const list = useQuery({ queryKey: ['passes', params.toString()], queryFn: () => api.get<PassDto[]>(`/passes?${params}`) });
  return (
    <div>
      <PageHeader
        title={t('Vé tháng')}
        subtitle={list.data ? t('{n} vé', { n: list.data.length }) : undefined}
        actions={
          can('pass.manage') && (
            <Button data-tour="pass-new" onClick={() => setOpen('new')}>
              <Plus size={16} /> {t('Bán vé tháng')}
            </Button>
          )
        }
      />
      <Card tour="pass-list">
        <div className="mb-3 flex flex-wrap gap-2">
          <Input placeholder={t('Biển số, tên, điện thoại, mã vé…')} value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
            <option value="">{t('Mọi trạng thái')}</option>
            <option value="active">{t('Còn hiệu lực')}</option>
            <option value="expiring">{t('Sắp hết hạn')}</option>
            <option value="expired">{t('Hết hạn')}</option>
            <option value="cancelled">{t('Đã hủy')}</option>
          </Select>
          <Select value={typeId} onChange={(e) => setTypeId(e.target.value)} className="w-40">
            <option value="">{t('Mọi loại xe')}</option>
            {types.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        {!list.data ? (
          <Loading />
        ) : list.data.length === 0 ? (
          <Empty title={t('Chưa có vé tháng nào')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm [&_td:not(:last-child)]:pr-4 [&_th:not(:last-child)]:pr-4">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-2">{t('Mã')}</th>
                  <th>{t('Biển số')}</th>
                  <th>{t('Loại xe')}</th>
                  <th>{t('Chủ xe')}</th>
                  <th>{t('Hiệu lực')}</th>
                  <th>{t('Trạng thái')}</th>
                  <th className="text-right">{t('Lượt vào')}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((p) => (
                  <tr key={p.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setOpen(p)}>
                    <td className="py-2 font-mono">{p.code}</td>
                    <td className="font-semibold">{p.plate}</td>
                    <td>{p.typeName}</td>
                    <td>
                      {p.holderName}
                      {p.phone && <span className="text-slate-500"> · {p.phone}</span>}
                    </td>
                    <td>
                      {fmtDate(p.validFrom)} – {fmtDate(p.validTo)}
                    </td>
                    <td>
                      <span className="inline-flex gap-1">
                        <Badge color={STATE[p.state].color}>{t(STATE[p.state].label)}</Badge>
                        {p.state !== 'cancelled' && p.daysLeft >= 0 && p.daysLeft <= 31 && <Badge color="slate">{t('Còn {n} ngày', { n: p.daysLeft })}</Badge>}
                        {p.inLot && <Badge color="blue">{t('Trong bãi')}</Badge>}
                      </span>
                    </td>
                    <td className="text-right tabular-nums">{p.visits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <PassModal pass={open === 'new' ? null : open} types={types.data ?? []} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PassModal({ pass, types, onClose }: { pass: PassDto | null; types: VehicleTypeDto[]; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const active = types.filter((x) => x.active);
  const [f, setF] = useState({
    plate: pass?.plate ?? '',
    typeId: pass?.typeId ?? active[0]?.id ?? '',
    holderName: pass?.holderName ?? '',
    phone: pass?.phone ?? '',
    note: pass?.note ?? '',
  });
  const type = types.find((x) => x.id === f.typeId);
  const [fromDay, setFromDay] = useState(todayIso());
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [mode, setMode] = useState<'' | 'renew' | 'cancel'>(pass ? '' : 'renew');
  const [reason, setReason] = useState('');
  const [key, resetKey] = useStableKey();
  const price = amount ?? (type?.monthlyPrice ?? 0) * months;
  // Gia hạn nối tiếp: còn hạn thì từ ngày sau hạn cũ; đã hết hạn thì từ hôm nay
  const renewFrom = pass ? (pass.state === 'expired' ? todayIso() : addDays(pass.validTo, 1)) : fromDay;
  const renewTo = passEndDay(renewFrom, months);
  const done = (msg: string) => {
    resetKey();
    toast(msg);
    void qc.invalidateQueries({ queryKey: ['passes'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['shift'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      if (!pass) return api.post('/passes', { ...f, clientKey: key(), fromDay, months, amount: price, method });
      if (mode === 'renew') return api.post(`/passes/${pass.id}/renew`, { clientKey: key(), months, amount: price, method });
      if (mode === 'cancel') return api.post(`/passes/${pass.id}/cancel`, { reason });
      return api.put(`/passes/${pass.id}`, f);
    },
    onSuccess: () => done(!pass ? t('Đã bán vé tháng') : mode === 'renew' ? t('Đã gia hạn vé tháng') : mode === 'cancel' ? t('Đã hủy vé tháng') : t('Đã lưu')),
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const editable = can('pass.manage') && pass?.state !== 'cancelled';
  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={pass ? `${t('Vé tháng')} ${pass.code} · ${pass.plate}` : t('Bán vé tháng')}
      footer={
        editable && (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('Đóng')}
            </Button>
            <Button variant={mode === 'cancel' ? 'danger' : 'primary'} loading={save.isPending} disabled={mode === 'cancel' && reason.trim().length < 3} onClick={() => save.mutate()}>
              {!pass ? t('Thu {v} và bán vé', { v: fmtVnd(price) }) : mode === 'renew' ? t('Thu {v} và gia hạn', { v: fmtVnd(price) }) : mode === 'cancel' ? t('Hủy vé tháng') : t('Lưu')}
            </Button>
          </>
        )
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <Field label={t('Biển số')}>
            <Input value={f.plate} disabled={!!pass} onChange={(e) => setF({ ...f, plate: e.target.value.toUpperCase() })} />
          </Field>
          <Field label={t('Loại xe')}>
            <Select value={f.typeId} disabled={!!pass} onChange={(e) => setF({ ...f, typeId: e.target.value })}>
              {active.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {fmtVnd(x.monthlyPrice)}/{t('tháng')}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('Chủ xe')}>
            <Input value={f.holderName} disabled={!editable} onChange={(e) => setF({ ...f, holderName: e.target.value })} />
          </Field>
          <Field label={t('Điện thoại')}>
            <Input value={f.phone} disabled={!editable} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </Field>
          <Field label={t('Ghi chú')}>
            <Input value={f.note} disabled={!editable} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </div>
        <div className="space-y-3">
          {pass && (
            <div className="rounded-lg bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap gap-1">
                <Badge color={STATE[pass.state].color}>{t(STATE[pass.state].label)}</Badge>
                {pass.inLot && <Badge color="blue">{t('Trong bãi')}</Badge>}
              </div>
              <div className="mt-2">
                {t('Hiệu lực')}: {fmtDate(pass.validFrom)} – {fmtDate(pass.validTo)}
              </div>
              <div>{t('{n} lượt vào', { n: pass.visits })}</div>
              {pass.cancelReason && <div className="text-red-700">{t('Lý do hủy')}: {pass.cancelReason}</div>}
              {pass.renewals.length > 0 && (
                <div className="mt-2 space-y-0.5 text-xs text-slate-600">
                  {pass.renewals.map((r) => (
                    <div key={r.id}>
                      {fmtDateTime(r.createdAt)} · {r.userName} · {fmtDate(r.fromDay)} – {fmtDate(r.toDay)} · {fmtVnd(r.amount)}
                    </div>
                  ))}
                </div>
              )}
              {editable && (
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant={mode === 'renew' ? 'primary' : 'outline'} onClick={() => setMode(mode === 'renew' ? '' : 'renew')}>
                    <CalendarPlus size={14} /> {t('Gia hạn')}
                  </Button>
                  <Button size="sm" variant={mode === 'cancel' ? 'danger' : 'outline'} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>
                    {t('Hủy vé')}
                  </Button>
                </div>
              )}
            </div>
          )}
          {mode === 'renew' && editable && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-3">
              {!pass && (
                <Field label={t('Hiệu lực từ ngày')}>
                  <Input type="date" value={fromDay} onChange={(e) => setFromDay(e.target.value)} />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Field label={t('Số tháng')}>
                  <Input type="number" min={1} max={24} value={months} onChange={(e) => { setMonths(Math.max(1, Math.min(24, Math.trunc(Number(e.target.value)) || 1))); setAmount(null); }} />
                </Field>
                <Field label={t('Số tiền')}>
                  <Input type="number" min={0} step={1000} value={price} onChange={(e) => setAmount(Math.max(0, Math.trunc(Number(e.target.value))))} />
                </Field>
              </div>
              <Field label={t('Hình thức')}>
                <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                  {PAY_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(PAY_METHOD_LABELS[m])}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="text-sm text-slate-600">
                {t('Hiệu lực')}: {fmtDate(renewFrom)} – {fmtDate(renewTo)}
              </div>
            </div>
          )}
          {mode === 'cancel' && (
            <Field label={t('Lý do hủy (bắt buộc)')}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            </Field>
          )}
        </div>
      </div>
    </Modal>
  );
}

