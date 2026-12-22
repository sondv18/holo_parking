// SPDX-License-Identifier: GPL-3.0-or-later
// Tổng quan trong ngày: xe trong bãi / sức chứa, lượt vào / ra, xe qua đêm, doanh thu (vé lượt, vé tháng),
// cảnh báo cổng, vé tháng sắp hết hạn, lượt vào / ra theo giờ (BR-R01, R02).
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ROLE_LABELS, type DashboardDto } from '@parking/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtNum, fmtVnd } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';
import { Badge, Card, Empty, Loading, PageHeader } from '../components/ui.tsx';
import { useShop } from '../components/parking.tsx';
import { OccupancyBars } from './Lot.tsx';
import { OnboardingChecklist } from '../onboarding/index.ts';

export default function Dashboard() {
  const me = useApp((s) => s.me)!;
  const can = useApp((s) => s.can);
  const shop = useShop();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<DashboardDto>('/dashboard'), refetchInterval: 30_000 });
  const d = q.data;
  const maxHour = Math.max(1, ...(d?.byHour.map((h) => Math.max(h.entries, h.exits)) ?? [1]));
  return (
    <div className="space-y-4">
      <div data-tour="dash-head">
        <PageHeader title={shop.data?.name ?? 'HOLO Parking'} subtitle={`${me.fullName} · ${t(ROLE_LABELS[me.role])}`} />
      </div>
      <OnboardingChecklist />
      {/* Khung data-tour luôn có, kể cả lúc đang tải: hướng dẫn dò bước lúc vào màn, không bỏ nhầm bước */}
      <div data-tour="dash-stats">
        {!d ? (
          <Loading />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t('Xe trong bãi')} value={d.capacity > 0 ? `${fmtNum(d.inLot)} / ${fmtNum(d.capacity)}` : fmtNum(d.inLot)} sub={t('{n} xe qua đêm', { n: d.overnightInLot })} />
            <Stat label={t('Lượt vào · ra hôm nay')} value={`${fmtNum(d.entriesToday)} · ${fmtNum(d.exitsToday)}`} />
            <Stat label={t('Doanh thu hôm nay')} value={fmtVnd(d.revenueToday)} tone="text-emerald-600" sub={`${t('Vé lượt')} ${fmtVnd(d.ticketRevenueToday)} · ${t('Vé tháng')} ${fmtVnd(d.passRevenueToday)}`} />
            <Stat label={t('Cảnh báo cổng hôm nay')} value={fmtNum(d.alertsToday)} tone={d.alertsToday ? 'text-red-600' : 'text-slate-900'} sub={can('audit.view') ? t('Xem ở Nhật ký') : undefined} />
          </div>
        )}
      </div>
      {d && (
        <>
          <Card title={t('Sức chứa')}>
            <OccupancyBars rows={d.occupancy} />
          </Card>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card title={t('Lượt vào / ra theo giờ')}>
              {d.byHour.length === 0 ? (
                <Empty title={t('Chưa có lượt nào hôm nay')} />
              ) : (
                <div className="space-y-2">
                  {d.byHour.map((h) => (
                    <div key={h.hour} className="flex items-center gap-2 text-sm">
                      <span className="w-10 shrink-0 text-slate-500">{String(h.hour).padStart(2, '0')}h</span>
                      <div className="flex-1 space-y-0.5">
                        <div className="h-2 rounded bg-emerald-500" style={{ width: `${Math.round((h.entries / maxHour) * 100)}%` }} />
                        <div className="h-2 rounded bg-amber-500" style={{ width: `${Math.round((h.exits / maxHour) * 100)}%` }} />
                      </div>
                      <span className="w-16 shrink-0 text-right tabular-nums text-slate-600">
                        {h.entries} · {h.exits}
                      </span>
                    </div>
                  ))}
                  <div className="flex gap-4 pt-1 text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-3 rounded bg-emerald-500" /> {t('Vào')}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-3 rounded bg-amber-500" /> {t('Ra')}
                    </span>
                  </div>
                </div>
              )}
            </Card>
            <Card title={t('Vé tháng sắp hết hạn')} actions={<Badge color="violet">{t('{n} vé còn hiệu lực', { n: d.activePasses })}</Badge>}>
              {d.expiringPasses.length === 0 ? (
                <Empty title={t('Không có vé nào sắp hết hạn')} />
              ) : (
                <table className="w-full text-sm">
                  <tbody>
                    {d.expiringPasses.map((p) => (
                      <tr key={p.id} className="border-t border-slate-100">
                        <td className="py-1.5 font-semibold">{p.plate}</td>
                        <td>{p.holderName}</td>
                        <td>{fmtDate(p.validTo)}</td>
                        <td className="text-right">
                          <Badge color={p.daysLeft < 0 ? 'red' : 'amber'}>{p.daysLeft < 0 ? t('Đã hết hạn') : t('Còn {n} ngày', { n: p.daysLeft })}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {can('pass.view') && (
                <Link to="/passes" className="mt-3 inline-block text-sm text-brand-700 hover:underline">
                  {t('Mở danh sách vé tháng')}
                </Link>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, tone, sub }: { label: string; value: string; tone?: string; sub?: string }) {
  return (
    <Card>
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone ?? 'text-slate-900'}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </Card>
  );
}
