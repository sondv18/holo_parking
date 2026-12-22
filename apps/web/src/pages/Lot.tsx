// SPDX-License-Identifier: GPL-3.0-or-later
// Xe trong bãi: sức chứa từng khu × loại xe, danh sách xe đang gửi (lọc loại xe, khu, qua đêm), xem chi tiết,
// sửa giờ vào / biển số, hủy lượt, chuyển sang cổng ra (BR-G09, G11, BR-L02).
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpFromLine, CarFront } from 'lucide-react';
import type { OccupancyDto, ParkingSessionDto, VehicleTypeDto, ZoneDto } from '@parking/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';
import { Button, Card, cx, Empty, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { Duration, SessionDetail, StatusBadge } from '../components/parking.tsx';

export function OccupancyBars({ rows }: { rows: OccupancyDto[] }) {
  if (!rows.length) return <Empty title={t('Chưa khai báo sức chứa')} />;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((o) => {
        const pct = o.capacity > 0 ? Math.min(100, Math.round((o.inLot / o.capacity) * 100)) : 0;
        return (
          <div key={`${o.zoneId}-${o.typeId}`} className="rounded-lg border border-slate-200 p-3">
            <div className="flex justify-between text-sm">
              <span className="font-medium">
                {o.zoneName} · {o.typeName}
              </span>
              <span className="tabular-nums">
                {o.inLot}
                {o.capacity > 0 && ` / ${o.capacity}`}
              </span>
            </div>
            <div className="mt-2 h-2 rounded bg-slate-100">
              <div className={cx('h-2 rounded', pct >= 100 ? 'bg-red-500' : pct >= 85 ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function Lot() {
  const can = useApp((s) => s.can);
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [typeId, setTypeId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [overnight, setOvernight] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const types = useQuery({ queryKey: ['vehicle-types'], queryFn: () => api.get<VehicleTypeDto[]>('/vehicle-types') });
  const zones = useQuery({ queryKey: ['zones'], queryFn: () => api.get<ZoneDto[]>('/zones') });
  const occ = useQuery({ queryKey: ['occupancy'], queryFn: () => api.get<{ occupancy: OccupancyDto[] }>('/occupancy'), refetchInterval: 30_000 });
  const params = new URLSearchParams({ status: 'in', q, typeId, zoneId, flag: overnight ? 'overnight' : '', limit: '1000' });
  const list = useQuery({ queryKey: ['parking', 'in', params.toString()], queryFn: () => api.get<ParkingSessionDto[]>(`/parking?${params}`), refetchInterval: 30_000 });
  return (
    <div className="space-y-4">
      <PageHeader title={t('Xe trong bãi')} subtitle={list.data ? t('{n} xe đang gửi', { n: list.data.length }) : undefined} />
      <Card tour="lot-occupancy" title={t('Sức chứa')}>
        {!occ.data ? <Loading /> : <OccupancyBars rows={occ.data.occupancy} />}
      </Card>
      <Card tour="lot-list">
        <div className="mb-3 flex flex-wrap gap-2">
          <Input placeholder={t('Mã vé hoặc biển số…')} value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
          <Select value={typeId} onChange={(e) => setTypeId(e.target.value)} className="w-40">
            <option value="">{t('Mọi loại xe')}</option>
            {types.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          <Select value={zoneId} onChange={(e) => setZoneId(e.target.value)} className="w-48">
            <option value="">{t('Mọi khu')}</option>
            {zones.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={overnight} onChange={(e) => setOvernight(e.target.checked)} /> {t('Chỉ xe qua đêm')}
          </label>
        </div>
        {!list.data ? (
          <Loading />
        ) : list.data.length === 0 ? (
          <Empty icon={<CarFront size={32} />} title={t('Không có xe nào')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm [&_td:not(:last-child)]:pr-4 [&_th:not(:last-child)]:pr-4">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-2">{t('Mã vé')}</th>
                  <th>{t('Biển số')}</th>
                  <th>{t('Loại xe')}</th>
                  <th>{t('Khu')}</th>
                  <th>{t('Giờ vào')}</th>
                  <th className="text-right">{t('Đã gửi')}</th>
                  <th />
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.map((s) => (
                  <tr key={s.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setOpen(s.id)}>
                    <td className="py-2 font-mono font-semibold">{s.code}</td>
                    <td className="font-semibold">{s.plate || '—'}</td>
                    <td>{s.typeName}</td>
                    <td>{s.zoneName}</td>
                    <td>{fmtDateTime(s.enteredAt)}</td>
                    <td className="text-right">
                      <Duration s={s} />
                    </td>
                    <td>
                      <StatusBadge s={{ ...s, status: 'in' }} />
                    </td>
                    <td className="text-right">
                      {can('gate.exit') && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            nav(`/gate?code=${s.code}`);
                          }}
                        >
                          <ArrowUpFromLine size={12} /> {t('Cho ra')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <SessionDetail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
