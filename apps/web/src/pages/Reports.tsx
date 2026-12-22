// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo theo khoảng ngày: doanh thu (vé lượt, phí mất vé, qua đêm, vé tháng, giảm giá, điều chỉnh), lượt vào /
// ra và công suất cao nhất theo ngày, theo loại xe, lượt vào theo giờ, ngoại lệ ở cổng, ca thu ngân; xuất Excel.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { fmtDuration, type ReportDto } from '@parking/shared';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtNum, fmtVnd, todayIso } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Button, Card, Empty, Input, Loading, PageHeader } from '../components/ui.tsx';

function monthStart(): string {
  return todayIso().slice(0, 8) + '01';
}

export default function Reports() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayIso());
  const q = useQuery({ queryKey: ['report', from, to], queryFn: () => api.get<ReportDto>(`/reports?from=${from}&to=${to}`) });
  const [busy, setBusy] = useState(false);
  const exportXlsx = async () => {
    setBusy(true);
    try {
      await download(`/reports/export?from=${from}&to=${to}`, `bao-cao-bai-xe_${from}_${to}.xlsx`);
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const r = q.data;
  const maxHour = Math.max(1, ...(r?.byHour.map((h) => h.entries) ?? [1]));
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Báo cáo')}
        actions={
          <div data-tour="reports-filter" className="flex flex-wrap items-center gap-2">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
            <Button variant="outline" onClick={() => void exportXlsx()} loading={busy}>
              <Download size={16} /> {t('Xuất Excel')}
            </Button>
          </div>
        }
      />
      {/* Khung data-tour luôn có, kể cả lúc đang tải: hướng dẫn dò bước lúc vào màn, không bỏ nhầm bước */}
      {!r ? (
        <>
          <div data-tour="reports-stats">
            <Loading />
          </div>
          <Card tour="reports-days" title={t('Theo ngày')}>
            <Loading />
          </Card>
        </>
      ) : (
        <>
          <div data-tour="reports-stats" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t('Tổng thu')} value={fmtVnd(r.revenue.total)} sub={t('{n} lượt ra có thu, {m} lượt không thu', { n: r.revenue.exits, m: r.revenue.freeExits })} />
            <Stat label={t('Vé lượt')} value={fmtVnd(r.revenue.tickets)} sub={`${t('Mất vé')} ${fmtVnd(r.revenue.lostFees)} · ${t('Qua đêm')} ${fmtVnd(r.revenue.overnight)}`} />
            <Stat label={t('Vé tháng')} value={fmtVnd(r.revenue.passes)} />
            <Stat label={t('Giảm giá')} value={fmtVnd(r.revenue.discount)} sub={r.revenue.adjust ? `${t('Điều chỉnh')}: ${fmtVnd(r.revenue.adjust)}` : undefined} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card tour="reports-days" title={t('Theo ngày')}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-slate-500">
                    <tr>
                      <th className="py-1">{t('Ngày')}</th>
                      <th className="text-right">{t('Vào')}</th>
                      <th className="text-right">{t('Ra')}</th>
                      <th className="text-right">{t('Cao nhất')}</th>
                      <th className="text-right">{t('Vé lượt')}</th>
                      <th className="text-right">{t('Vé tháng')}</th>
                      <th className="text-right">{t('Tổng thu')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.byDay
                      .filter((d) => d.entries || d.exits || d.total)
                      .map((d) => (
                        <tr key={d.day} className="border-t border-slate-100">
                          <td className="py-1">{fmtDate(d.day)}</td>
                          <td className="text-right tabular-nums">{fmtNum(d.entries)}</td>
                          <td className="text-right tabular-nums">{fmtNum(d.exits)}</td>
                          <td className="text-right tabular-nums">
                            {fmtNum(d.peak)}
                            {d.capacity > 0 && <span className="text-slate-400"> ({Math.round((d.peak / d.capacity) * 100)}%)</span>}
                          </td>
                          <td className="text-right tabular-nums">{fmtVnd(d.tickets)}</td>
                          <td className="text-right tabular-nums">{fmtVnd(d.passes)}</td>
                          <td className="text-right font-semibold tabular-nums">{fmtVnd(d.total)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title={t('Lượt vào theo khung giờ')}>
              <div className="flex h-40 gap-0.5">
                {r.byHour.map((h) => (
                  <div key={h.hour} className="flex flex-1 flex-col items-center" title={`${h.hour}:00 · ${h.entries}`}>
                    <div className="flex w-full flex-1 items-end">
                      <div className="w-full rounded-t bg-brand-500" style={{ height: `${(h.entries / maxHour) * 100}%` }} />
                    </div>
                    <span className="mt-1 text-[10px] text-slate-400">{h.hour % 3 === 0 ? h.hour : ''}</span>
                  </div>
                ))}
              </div>
              <table className="mt-3 w-full text-sm">
                <thead className="text-left text-slate-500">
                  <tr>
                    <th className="py-1">{t('Loại xe')}</th>
                    <th className="text-right">{t('Vào')}</th>
                    <th className="text-right">{t('Ra')}</th>
                    <th className="text-right">{t('Gửi trung bình')}</th>
                    <th className="text-right">{t('Thu')}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.byType.map((x) => (
                    <tr key={x.typeName} className="border-t border-slate-100">
                      <td className="py-1">{x.typeName}</td>
                      <td className="text-right tabular-nums">{fmtNum(x.entries)}</td>
                      <td className="text-right tabular-nums">{fmtNum(x.exits)}</td>
                      <td className="text-right tabular-nums">{x.avgMs ? fmtDuration(x.avgMs, false) : ''}</td>
                      <td className="text-right tabular-nums">{fmtVnd(x.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card tour="reports-exceptions" title={t('Ngoại lệ ở cổng')}>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                <Row label={t('Mất vé')} n={r.exceptions.lost} />
                <Row label={t('Miễn phí')} n={r.exceptions.waived} />
                <Row label={t('Sai biển số')} n={r.exceptions.mismatch} />
                <Row label={t('Sửa giờ vào / biển số')} n={r.exceptions.edits} />
                <Row label={t('Hủy lượt vào nhầm')} n={r.exceptions.voids} />
                <Row label={t('Vé đã dùng bị đưa lại')} n={r.exceptions.reuse} />
                <Row label={t('Cố cho ra lần hai')} n={r.exceptions.doubleExit} />
                <Row label={t('Vé tháng đang có xe trong bãi')} n={r.exceptions.passback} />
              </div>
            </Card>
            <Card title={t('Ca thu ngân')}>
              {r.shifts.length === 0 ? (
                <Empty title={t('Không có ca')} />
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-slate-500">
                    <tr>
                      <th className="py-1">{t('Thu ngân')}</th>
                      <th className="text-right">{t('Tiền mặt phải có')}</th>
                      <th className="text-right">{t('Đếm được')}</th>
                      <th className="text-right">{t('Chênh lệch')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.shifts.map((s) => (
                      <tr key={s.id} className="border-t border-slate-100">
                        <td className="py-1">{s.userName}</td>
                        <td className="text-right tabular-nums">{fmtVnd(s.expectedCash)}</td>
                        <td className="text-right tabular-nums">{s.countedCash == null ? t('Đang mở') : fmtVnd(s.countedCash)}</td>
                        <td className="text-right tabular-nums">{s.diff == null ? '' : fmtVnd(s.diff)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Row({ label, n }: { label: string; n: number }) {
  return (
    <div className="flex justify-between border-b border-slate-100 py-1">
      <span>{label}</span>
      <span className={`tabular-nums ${n ? 'font-semibold text-red-600' : 'text-slate-400'}`}>{n}</span>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-sm text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}
