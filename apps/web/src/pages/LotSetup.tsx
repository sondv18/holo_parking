// SPDX-License-Identifier: GPL-3.0-or-later
// Bãi & biểu giá: loại xe (biểu giá vé lượt ngày/đêm hoặc theo block có trần ngày, qua đêm, mất vé, vé tháng)
// và khu (sức chứa theo loại xe). Thử tính phí ngay trên form (BR-F01..F06, BR-L01).
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { computeFee, fmtDuration, hhmmToMin, minToHHMM, validateRate, type ParkingRate, type VehicleTypeDto, type ZoneDto } from '@parking/shared';
import { api, errMsg } from '../lib/api.ts';
import { t, tMsg } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, Switch, TimeInput } from '../components/ui.tsx';
import { FeeBreakdown, useShop } from '../components/parking.tsx';

const DEFAULT_RATE: ParkingRate = {
  mode: 'turn',
  dayPrice: 5000,
  nightPrice: 10000,
  nightStartMin: 18 * 60,
  nightEndMin: 6 * 60,
  firstMinutes: 120,
  firstPrice: 0,
  nextMinutes: 60,
  nextPrice: 0,
  dailyCap: 0,
  graceMinutes: 0,
  overnightCheckMin: 0,
  overnightFee: 0,
};

export function rateSummary(r: ParkingRate): string {
  const parts =
    r.mode === 'turn'
      ? [t('Vé lượt: ngày {d}, đêm {n} ({from}–{to})', { d: fmtVnd(r.dayPrice), n: fmtVnd(r.nightPrice), from: minToHHMM(r.nightStartMin), to: minToHHMM(r.nightEndMin) })]
      : [t('{m} phút đầu {p}, mỗi {n} phút tiếp {q}', { m: r.firstMinutes, p: fmtVnd(r.firstPrice), n: r.nextMinutes, q: fmtVnd(r.nextPrice) })];
  if (r.mode === 'block' && r.dailyCap > 0) parts.push(t('trần {v}/ngày', { v: fmtVnd(r.dailyCap) }));
  if (r.overnightFee > 0) parts.push(t('qua đêm +{v}', { v: fmtVnd(r.overnightFee) }));
  if (r.graceMinutes > 0) parts.push(t('miễn phí {n} phút đầu', { n: r.graceMinutes }));
  return parts.join(' · ');
}

export default function LotSetup() {
  const types = useQuery({ queryKey: ['vehicle-types'], queryFn: () => api.get<VehicleTypeDto[]>('/vehicle-types') });
  const zones = useQuery({ queryKey: ['zones'], queryFn: () => api.get<ZoneDto[]>('/zones') });
  const [type, setType] = useState<VehicleTypeDto | 'new' | null>(null);
  const [zone, setZone] = useState<ZoneDto | 'new' | null>(null);
  if (!types.data || !zones.data) return <Loading />;
  const typeName = (id: string) => types.data.find((x) => x.id === id)?.name ?? '';
  return (
    <div className="space-y-4">
      <PageHeader title={t('Bãi & biểu giá')} subtitle={t('Loại xe, biểu giá và sức chứa từng khu. Đổi giá chỉ áp dụng cho xe vào sau đó.')} />
      <Card
        tour="setup-types"
        title={t('Loại xe & biểu giá')}
        actions={
          <Button size="sm" onClick={() => setType('new')}>
            <Plus size={14} /> {t('Thêm loại xe')}
          </Button>
        }
      >
        {types.data.length === 0 ? (
          <Empty title={t('Chưa có loại xe')} />
        ) : (
          <div className="divide-y divide-slate-100">
            {types.data.map((x) => (
              <button key={x.id} type="button" className="flex w-full flex-wrap items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => setType(x)}>
                <span className="w-32 font-semibold">{x.name}</span>
                <span className="min-w-0 flex-1 text-sm text-slate-600">{rateSummary(x.rate)}</span>
                <span className="text-sm text-slate-600">
                  {t('Mất vé')} {fmtVnd(x.lostTicketFee)} · {t('Tháng')} {fmtVnd(x.monthlyPrice)}
                </span>
                {!x.active && <Badge>{t('Ngừng dùng')}</Badge>}
              </button>
            ))}
          </div>
        )}
      </Card>
      <Card
        tour="setup-zones"
        title={t('Khu & sức chứa')}
        actions={
          <Button size="sm" onClick={() => setZone('new')} disabled={!types.data.length}>
            <Plus size={14} /> {t('Thêm khu')}
          </Button>
        }
      >
        {zones.data.length === 0 ? (
          <Empty title={t('Chưa có khu')} />
        ) : (
          <div className="divide-y divide-slate-100">
            {zones.data.map((z) => (
              <button key={z.id} type="button" className="flex w-full flex-wrap items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => setZone(z)}>
                <span className="w-48 font-semibold">{z.name}</span>
                <span className="flex-1 text-sm text-slate-600">
                  {z.capacities
                    .filter((c) => c.capacity > 0)
                    .map((c) => `${typeName(c.typeId)} ${c.capacity}`)
                    .join(' · ') || t('Chưa khai báo sức chứa')}
                </span>
                {!z.active && <Badge>{t('Ngừng dùng')}</Badge>}
              </button>
            ))}
          </div>
        )}
      </Card>
      {type && <TypeModal type={type === 'new' ? null : type} onClose={() => setType(null)} />}
      {zone && <ZoneModal zone={zone === 'new' ? null : zone} types={types.data} onClose={() => setZone(null)} />}
    </div>
  );
}

function MoneyInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <Input type="number" min={0} step={1000} value={value} onChange={(e) => onChange(Math.max(0, Math.trunc(Number(e.target.value)) || 0))} />;
}
function NumInput({ value, onChange, min = 0, max = 1440 }: { value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.max(min, Math.min(max, Math.trunc(Number(e.target.value)) || 0)))} />;
}

function TypeModal({ type, onClose }: { type: VehicleTypeDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const tz = useShop().data?.timezone || undefined;
  const [f, setF] = useState({
    name: type?.name ?? '',
    code: type?.code ?? '',
    requirePlate: type?.requirePlate ?? true,
    lostTicketFee: type?.lostTicketFee ?? 0,
    monthlyPrice: type?.monthlyPrice ?? 0,
    sort: type?.sort ?? 0,
    active: type?.active ?? true,
  });
  const [r, setR] = useState<ParkingRate>(type?.rate ?? DEFAULT_RATE);
  const set = <K extends keyof ParkingRate>(k: K, v: ParkingRate[K]) => setR({ ...r, [k]: v });
  // Thử tính: giờ vào hôm nay lúc …, gửi bao lâu
  const [tryIn, setTryIn] = useState('08:00');
  const [tryHours, setTryHours] = useState(3);
  const err = validateRate(r);
  const trial = useMemo(() => {
    if (err) return null;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const start = d.getTime() + hhmmToMin(tryIn) * 60_000;
    return computeFee(start, start + tryHours * 3_600_000, r, tz, 0);
  }, [r, tryIn, tryHours, tz, err]);
  const save = useMutation({
    mutationFn: () => (type ? api.put(`/vehicle-types/${type.id}`, { ...f, rate: r }) : api.post('/vehicle-types', { ...f, rate: r })),
    onSuccess: () => {
      toast(t('Đã lưu'));
      void qc.invalidateQueries({ queryKey: ['vehicle-types'] });
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      wide="xl"
      title={type ? type.name : t('Thêm loại xe')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button loading={save.isPending} disabled={!!err || !f.name.trim()} onClick={() => save.mutate()}>
            {t('Lưu')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Tên loại xe')}>
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
            </Field>
            <Field label={t('Mã in trên vé')}>
              <Input value={f.code} maxLength={8} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label={t('Thứ tự')}>
              <NumInput value={f.sort} onChange={(v) => setF({ ...f, sort: v })} max={999} />
            </Field>
            <Field label={t('Phí mất vé')}>
              <MoneyInput value={f.lostTicketFee} onChange={(v) => setF({ ...f, lostTicketFee: v })} />
            </Field>
            <Field label={t('Giá vé tháng')}>
              <MoneyInput value={f.monthlyPrice} onChange={(v) => setF({ ...f, monthlyPrice: v })} />
            </Field>
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 text-sm"><Switch checked={f.requirePlate} onChange={(v) => setF({ ...f, requirePlate: v })} label={t('Bắt buộc biển số')} /> {t('Bắt buộc biển số')}</label>
              <label className="flex items-center gap-2 text-sm"><Switch checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t('Đang dùng')} /> {t('Đang dùng')}</label>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="font-semibold">{t('Biểu giá')}</span>
              <Select value={r.mode} onChange={(e) => set('mode', e.target.value as ParkingRate['mode'])} className="w-64">
                <option value="turn">{t('Vé lượt (giá ngày / giá đêm)')}</option>
                <option value="block">{t('Theo thời gian (block đầu + block tiếp)')}</option>
              </Select>
            </div>
            {r.mode === 'turn' ? (
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label={t('Giá lượt ban ngày')}>
                  <MoneyInput value={r.dayPrice} onChange={(v) => set('dayPrice', v)} />
                </Field>
                <Field label={t('Giá lượt ban đêm')}>
                  <MoneyInput value={r.nightPrice} onChange={(v) => set('nightPrice', v)} />
                </Field>
                <Field label={t('Đêm từ')}>
                  <TimeInput value={minToHHMM(r.nightStartMin)} onChange={(v) => set('nightStartMin', hhmmToMin(v))} />
                </Field>
                <Field label={t('Đến')}>
                  <TimeInput value={minToHHMM(r.nightEndMin)} onChange={(v) => set('nightEndMin', hhmmToMin(v))} />
                </Field>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-5">
                <Field label={t('Block đầu (phút)')}>
                  <NumInput value={r.firstMinutes} onChange={(v) => set('firstMinutes', v)} min={1} />
                </Field>
                <Field label={t('Giá block đầu')}>
                  <MoneyInput value={r.firstPrice} onChange={(v) => set('firstPrice', v)} />
                </Field>
                <Field label={t('Block tiếp (phút)')}>
                  <NumInput value={r.nextMinutes} onChange={(v) => set('nextMinutes', v)} min={1} />
                </Field>
                <Field label={t('Giá mỗi block tiếp')}>
                  <MoneyInput value={r.nextPrice} onChange={(v) => set('nextPrice', v)} />
                </Field>
                <Field label={t('Trần mỗi 24 giờ')} hint={t('0 = không giới hạn')}>
                  <MoneyInput value={r.dailyCap} onChange={(v) => set('dailyCap', v)} />
                </Field>
              </div>
            )}
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label={t('Miễn phí nếu ra trong (phút)')}>
                <NumInput value={r.graceMinutes} onChange={(v) => set('graceMinutes', v)} max={240} />
              </Field>
              <Field label={t('Phí qua đêm mỗi đêm')} hint={t('0 = không thu')}>
                <MoneyInput value={r.overnightFee} onChange={(v) => set('overnightFee', v)} />
              </Field>
              <Field label={t('Mốc tính qua đêm')} hint={t('Xe còn trong bãi lúc này là qua 1 đêm')}>
                <TimeInput value={minToHHMM(r.overnightCheckMin)} onChange={(v) => set('overnightCheckMin', hhmmToMin(v))} />
              </Field>
            </div>
            {err && <div className="mt-2 text-sm text-red-600">{tMsg(err)}</div>}
          </div>
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <div className="mb-2 font-semibold">{t('Thử tính phí')}</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('Vào lúc')}>
              <TimeInput value={tryIn} onChange={setTryIn} />
            </Field>
            <Field label={t('Gửi (giờ)')}>
              <NumInput value={tryHours} onChange={setTryHours} max={24 * 31} />
            </Field>
          </div>
          {trial && (
            <div className="mt-3">
              <div className="mb-1 text-xs text-slate-500">{fmtDuration(trial.durationMs, false)}</div>
              <FeeBreakdown fee={trial} />
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ZoneModal({ zone, types, onClose }: { zone: ZoneDto | null; types: VehicleTypeDto[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(zone?.name ?? '');
  const [sort, setSort] = useState(zone?.sort ?? 0);
  const [active, setActive] = useState(zone?.active ?? true);
  const [caps, setCaps] = useState<Record<string, number>>(() => Object.fromEntries((zone?.capacities ?? []).map((c) => [c.typeId, c.capacity])));
  const save = useMutation({
    mutationFn: () => {
      const body = { name, sort, active, capacities: Object.entries(caps).filter(([, c]) => c > 0).map(([typeId, capacity]) => ({ typeId, capacity })) };
      return zone ? api.put(`/zones/${zone.id}`, body) : api.post('/zones', body);
    },
    onSuccess: () => {
      toast(t('Đã lưu'));
      void qc.invalidateQueries({ queryKey: ['zones'] });
      void qc.invalidateQueries({ queryKey: ['occupancy'] });
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={zone ? zone.name : t('Thêm khu')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>
            {t('Lưu')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
          <Field label={t('Tên khu')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label={t('Thứ tự')}>
            <NumInput value={sort} onChange={setSort} max={999} />
          </Field>
        </div>
        <div className="text-sm font-semibold">{t('Sức chứa theo loại xe')}</div>
        <div className="text-xs text-slate-500">{t('Để 0 nếu khu này không nhận loại xe đó.')}</div>
        {types.map((x) => (
          <div key={x.id} className="flex items-center gap-3">
            <span className="w-32 text-sm">{x.name}</span>
            <NumInput value={caps[x.id] ?? 0} onChange={(v) => setCaps({ ...caps, [x.id]: v })} max={100_000} />
          </div>
        ))}
        <label className="flex items-center gap-2 text-sm"><Switch checked={active} onChange={setActive} label={t('Đang dùng')} /> {t('Đang dùng')}</label>
      </div>
    </Modal>
  );
}
