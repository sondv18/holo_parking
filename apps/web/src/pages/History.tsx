// SPDX-License-Identifier: GPL-3.0-or-later
// Lượt xe: mọi lượt gửi theo khoảng ngày, tìm mã vé / biển số, lọc trạng thái, loại xe, ngoại lệ (mất vé,
// miễn phí, sai biển, qua đêm, vé tháng, đã sửa); xem chi tiết; xuất Excel (BR-R04).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import type { ParkingSessionDto, VehicleTypeDto } from '@parking/shared';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd, todayIso } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Button, Card, Empty, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { Duration, SessionDetail, StatusBadge } from '../components/parking.tsx';

export default function History() {
  const [q, setQ] = useState('');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [status, setStatus] = useState('');
  const [typeId, setTypeId] = useState('');
  const [flag, setFlag] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const types = useQuery({ queryKey: ['vehicle-types'], queryFn: () => api.get<VehicleTypeDto[]>('/vehicle-types') });
  const params = new URLSearchParams({ q, from, to, status, typeId, flag, limit: '500' });
  const list = useQuery({ queryKey: ['parking', 'history', params.toString()], queryFn: () => api.get<ParkingSessionDto[]>(`/parking?${params}`) });
  const total = (list.data ?? []).reduce((n, s) => n + s.total, 0);
  const exportXlsx = async () => {
    try {
      await download(`/parking/export?${params}`, 'luot-xe.xlsx');
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  return (
    <div>
      <PageHeader
        title={t('Lượt xe')}
        subtitle={list.data ? t('{n} lượt · đã thu {v}', { n: list.data.length, v: fmtVnd(total) }) : undefined}
        actions={
          <Button variant="outline" onClick={() => void exportXlsx()}>
            <FileDown size={16} /> {t('Xuất Excel')}
          </Button>
        }
      />
      <Card tour="history-list">
        <div data-tour="history-filter" className="mb-3 flex flex-wrap gap-2">
          <Input placeholder={t('Mã vé hoặc biển số…')} value={q} onChange={(e) => setQ(e.target.value)} className="w-52" />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36">
            <option value="">{t('Mọi trạng thái')}</option>
            <option value="in">{t('Trong bãi')}</option>
            <option value="out">{t('Đã ra')}</option>
            <option value="void">{t('Đã hủy')}</option>
          </Select>
          <Select value={typeId} onChange={(e) => setTypeId(e.target.value)} className="w-36">
            <option value="">{t('Mọi loại xe')}</option>
            {types.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          <Select value={flag} onChange={(e) => setFlag(e.target.value)} className="w-44">
            <option value="">{t('Mọi lượt')}</option>
            <option value="lost">{t('Mất vé')}</option>
            <option value="waived">{t('Miễn phí')}</option>
            <option value="mismatch">{t('Sai biển số')}</option>
            <option value="overnight">{t('Qua đêm')}</option>
            <option value="pass">{t('Vé tháng')}</option>
            <option value="edited">{t('Đã sửa giờ / biển số')}</option>
          </Select>
        </div>
        {!list.data ? (
          <Loading />
        ) : list.data.length === 0 ? (
          <Empty title={t('Không có lượt nào')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm [&_td:not(:last-child)]:pr-4 [&_th:not(:last-child)]:pr-4">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-2">{t('Mã vé')}</th>
                  <th>{t('Biển số')}</th>
                  <th>{t('Loại xe')}</th>
                  <th>{t('Giờ vào')}</th>
                  <th>{t('Giờ ra')}</th>
                  <th className="text-right">{t('Thời gian gửi')}</th>
                  <th />
                  <th className="text-right">{t('Thu')}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((s) => (
                  <tr key={s.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setOpen(s.id)}>
                    <td className="py-2 font-mono font-semibold">{s.code}</td>
                    <td className="font-semibold">{s.plate || '—'}</td>
                    <td>{s.typeName}</td>
                    <td>{fmtDateTime(s.enteredAt)}</td>
                    <td>{s.exitedAt ? fmtDateTime(s.exitedAt) : ''}</td>
                    <td className="text-right">
                      <Duration s={s} />
                    </td>
                    <td>
                      <StatusBadge s={s} />
                    </td>
                    <td className="text-right tabular-nums">{s.status === 'out' ? fmtVnd(s.total) : ''}</td>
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
