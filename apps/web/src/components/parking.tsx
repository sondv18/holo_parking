// SPDX-License-Identifier: GPL-3.0-or-later
// Thành phần dùng chung của bãi gửi xe: dòng phí, trạng thái lượt, chi tiết lượt (sửa giờ vào / biển số,
// hủy lượt), ảnh lúc vào, ô chụp ảnh, ô người duyệt, in vé / phiếu thu (máy in nhiệt).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Moon, Printer, X } from 'lucide-react';
import { fmtDuration, PAY_METHOD_LABELS, type FeeLine, type FeeResult, type InvoiceDto, type ParkingSessionDto, type ShopDto } from '@parking/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { serverNow, useTick } from '../lib/clock.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Field, Input, LocalDateTimeInput, Loading, Modal } from './ui.tsx';

/** Nhãn dòng phí (dịch lúc vẽ). */
export function feeLineLabel(l: FeeLine): string {
  switch (l.kind) {
    case 'turn_day':
      return t('Vé lượt ban ngày');
    case 'turn_night':
      return t('Vé lượt ban đêm');
    case 'first':
      return t('Block đầu');
    case 'next':
      return t('{n} block tiếp theo × {price}', { n: l.qty, price: fmtVnd(l.unitPrice) });
    case 'full_day':
      return t('{n} ngày × giá trần {price}', { n: l.qty, price: fmtVnd(l.unitPrice) });
    case 'cap':
      return t('Phần lẻ (tính bằng giá trần ngày)');
    case 'overnight':
      return t('Qua đêm {n} đêm × {price}', { n: l.qty, price: fmtVnd(l.unitPrice) });
    case 'lost':
      return t('Phí mất vé');
  }
}

export function FeeBreakdown({ fee, className }: { fee: FeeResult; className?: string }) {
  return (
    <div className={className}>
      <Line label={t('Thời gian gửi')} value={fmtDuration(fee.durationMs, false)} />
      {fee.rule === 'grace' && <div className="text-sm text-emerald-700">{t('Ra trong thời gian miễn phí')}</div>}
      {fee.rule === 'pass' && <div className="text-sm text-emerald-700">{t('Xe vé tháng còn hiệu lực: không thu phí')}</div>}
      {fee.lines.map((l, i) => (
        <Line key={i} label={feeLineLabel(l)} value={fmtVnd(l.amount)} />
      ))}
      <Line label={t('Phí gửi xe')} value={fmtVnd(fee.total)} bold />
    </div>
  );
}

export function Line({ label, value, bold }: { label: ReactNode; value: ReactNode; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-0.5 text-sm ${bold ? 'font-bold' : ''}`}>
      <span className="text-slate-600">{label}</span>
      <span className="text-right tabular-nums text-slate-900">{value}</span>
    </div>
  );
}

export function StatusBadge({ s }: { s: Pick<ParkingSessionDto, 'status' | 'kind' | 'nights' | 'lost' | 'waived' | 'plateMismatch'> }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {s.status === 'in' ? <Badge color="blue">{t('Trong bãi')}</Badge> : s.status === 'out' ? <Badge color="emerald">{t('Đã ra')}</Badge> : <Badge color="slate">{t('Đã hủy')}</Badge>}
      {s.kind === 'pass' && <Badge color="violet">{t('Vé tháng')}</Badge>}
      {s.nights > 0 && (
        <Badge color="amber">
          <Moon size={11} className="mr-0.5" />
          {t('{n} đêm', { n: s.nights })}
        </Badge>
      )}
      {s.lost && <Badge color="red">{t('Mất vé')}</Badge>}
      {s.waived && <Badge color="teal">{t('Miễn phí')}</Badge>}
      {s.plateMismatch && <Badge color="red">{t('Sai biển số')}</Badge>}
    </span>
  );
}

/** Thời gian gửi chạy theo giờ máy chủ (xe còn trong bãi) hoặc cố định (đã ra). */
export function Duration({ s }: { s: Pick<ParkingSessionDto, 'enteredAt' | 'exitedAt'> }) {
  const now = useTick(30_000);
  return <span className="tabular-nums">{fmtDuration((s.exitedAt ?? now) - s.enteredAt, false)}</span>;
}

export function Photo({ id, className }: { id: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img src={`/api/v1/parking/${id}/photo`} alt={t('Ảnh lúc vào')} className={`cursor-zoom-in rounded-lg border border-slate-200 object-cover ${className ?? ''}`} onClick={() => setOpen(true)} />
      {open && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/80 p-4" onClick={() => setOpen(false)}>
          <img src={`/api/v1/parking/${id}/photo`} alt={t('Ảnh lúc vào')} className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </>
  );
}

/** Thu nhỏ ảnh về tối đa 1024 px, JPEG — gửi kèm khi ghi xe vào. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error('img'));
      img.src = url;
    });
    const k = Math.min(1, 1024 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.75);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PhotoInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-2">
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            onChange(await shrink(f));
          } catch {
            toast(t('Ảnh không hợp lệ'), 'error');
          }
        }}
      />
      <Button variant="outline" size="sm" onClick={() => ref.current?.click()}>
        <Camera size={16} /> {value ? t('Chụp lại') : t('Chụp / chọn ảnh')}
      </Button>
      {value && (
        <span className="relative">
          <img src={value} alt="" className="h-12 w-16 rounded border border-slate-200 object-cover" />
          <button type="button" className="absolute -right-2 -top-2 rounded-full bg-slate-700 p-0.5 text-white" onClick={() => onChange('')} aria-label={t('Bỏ ảnh')}>
            <X size={12} />
          </button>
        </span>
      )}
    </div>
  );
}

export interface Approver {
  username: string;
  password: string;
}

/** Ô nhập tài khoản người duyệt (quản lý) khi người thao tác không có quyền duyệt. */
export function ApproverFields({ value, onChange }: { value: Approver; onChange: (v: Approver) => void }) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
      <div className="mb-2 text-sm font-medium text-amber-800">{t('Cần quản lý duyệt: nhập tài khoản người duyệt')}</div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input placeholder={t('Tên đăng nhập')} value={value.username} onChange={(e) => onChange({ ...value, username: e.target.value })} autoComplete="off" />
        <Input type="password" placeholder={t('Mật khẩu')} value={value.password} onChange={(e) => onChange({ ...value, password: e.target.value })} autoComplete="new-password" />
      </div>
    </div>
  );
}

// ---------- in vé / phiếu thu

export function useShop() {
  return useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop'), staleTime: 60_000 });
}

/** Khung chỉ hiện khi in (xem index.css .print-area). Vẽ thẳng vào body để không bị khung trang cắt. */
export function PrintArea({ children }: { children: ReactNode }) {
  const shop = useShop();
  const w = shop.data?.paperWidth === '58' ? '54mm' : '76mm';
  return createPortal(
    <div className="print-area" style={{ width: w }}>
      {children}
    </div>,
    document.body,
  );
}

export function TicketPrint({ s }: { s: ParkingSessionDto }) {
  const shop = useShop().data;
  return (
    <div style={{ textAlign: 'center', fontFamily: 'sans-serif' }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>{shop?.name}</div>
      {shop?.address && <div>{shop.address}</div>}
      <div style={{ margin: '6px 0', borderTop: '1px dashed #000' }} />
      <div>{t('VÉ GỬI XE')}</div>
      <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 4, fontFamily: 'monospace' }}>{s.code}</div>
      <div style={{ fontSize: 16, fontWeight: 700 }}>{s.plate || '—'}</div>
      <div>
        {s.typeName} · {s.zoneName}
      </div>
      <div>
        {t('Giờ vào')}: {fmtDateTime(s.enteredAt)}
      </div>
      {s.kind === 'pass' && <div>{t('Vé tháng')} {s.passCode}</div>}
      <div style={{ margin: '6px 0', borderTop: '1px dashed #000' }} />
      <div>{t('Giữ vé để lấy xe. Mất vé phải xuất trình giấy tờ xe và trả phí mất vé.')}</div>
    </div>
  );
}

export function InvoicePrint({ inv }: { inv: InvoiceDto }) {
  const shop = useShop().data;
  return (
    <div style={{ fontFamily: 'sans-serif' }}>
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 14 }}>{shop?.name}</div>
      {shop?.address && <div style={{ textAlign: 'center' }}>{shop.address}</div>}
      <div style={{ textAlign: 'center', margin: '4px 0', fontWeight: 700 }}>{inv.kind === 'adjust' ? t('CHỨNG TỪ ĐIỀU CHỈNH') : t('PHIẾU THU')} {inv.code}</div>
      <InvoiceBody inv={inv} />
      {shop?.receiptFooter && <div style={{ textAlign: 'center', marginTop: 6 }}>{shop.receiptFooter}</div>}
    </div>
  );
}

export function InvoiceBody({ inv }: { inv: InvoiceDto }) {
  const change = -inv.payments.filter((p) => p.amount < 0).reduce((n, p) => n + p.amount, 0);
  return (
    <div>
      {inv.refCode && <Line label={t('Điều chỉnh cho phiếu')} value={inv.refCode} />}
      <Line label={t('Biển số')} value={inv.plate || '—'} />
      <Line label={t('Loại xe')} value={inv.typeName} />
      {inv.enteredAt && <Line label={t('Giờ vào')} value={fmtDateTime(inv.enteredAt)} />}
      {inv.exitedAt && <Line label={t('Giờ ra')} value={fmtDateTime(inv.exitedAt)} />}
      {inv.fee && <FeeBreakdown fee={inv.fee} />}
      {inv.kind === 'pass' && <Line label={t('Vé tháng')} value={inv.note} />}
      {inv.waived && <Line label={t('Miễn phí')} value={`−${fmtVnd(inv.feeAmount)}`} />}
      {inv.discount > 0 && <Line label={`${t('Giảm giá')} (${inv.discountReason})`} value={`−${fmtVnd(inv.discount)}`} />}
      {inv.approvedByName && <Line label={t('Người duyệt')} value={inv.approvedByName} />}
      <Line label={t('Thu')} value={fmtVnd(inv.total)} bold />
      {inv.payments
        .filter((p) => p.amount > 0)
        .map((p, i) => (
          <Line key={i} label={t(PAY_METHOD_LABELS[p.method])} value={fmtVnd(p.amount)} />
        ))}
      {change > 0 && <Line label={t('Tiền thối')} value={fmtVnd(change)} />}
      {inv.kind === 'adjust' && inv.note && <div className="text-xs">{inv.note}</div>}
      <Line label={t('Thu ngân')} value={`${inv.cashierName} · ${fmtDateTime(inv.createdAt)}`} />
      {inv.adjustments.map((a) => (
        <div key={a.id} className="text-xs text-amber-700">
          {a.code}: {fmtVnd(a.total)} · {a.note}
        </div>
      ))}
    </div>
  );
}

/** Gọi in sau khi khung in đã vẽ (Edge --kiosk-printing in thẳng ra máy in mặc định). */
export function printSoon() {
  setTimeout(() => window.print(), 150);
}

// ---------- chi tiết lượt gửi

/** Chi tiết một lượt: ảnh, giờ, lịch sử sửa; sửa giờ vào / biển số, hủy lượt (theo quyền). */
export function SessionDetail({ id, onClose, extra }: { id: string; onClose: () => void; extra?: (s: ParkingSessionDto) => ReactNode }) {
  const can = useApp((s) => s.can);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['parking', 'one', id], queryFn: () => api.get<ParkingSessionDto>(`/parking/${id}`) });
  const [mode, setMode] = useState<'' | 'time' | 'plate' | 'void'>('');
  const [time, setTime] = useState('');
  const [plate, setPlate] = useState('');
  const [reason, setReason] = useState('');
  const [print, setPrint] = useState(false);
  const s = q.data;
  useEffect(() => {
    if (!s) return;
    const d = new Date(s.enteredAt);
    const p = (n: number) => String(n).padStart(2, '0');
    setTime(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`);
    setPlate(s.plate);
  }, [s]);
  const m = useMutation({
    mutationFn: () => {
      if (mode === 'time') return api.post(`/parking/${id}/entry-time`, { enteredAt: new Date(time).getTime(), reason });
      if (mode === 'plate') return api.post(`/parking/${id}/plate`, { plate, reason });
      return api.post(`/parking/${id}/void`, { reason });
    },
    onSuccess: () => {
      toast(t('Đã lưu'));
      setMode('');
      setReason('');
      void qc.invalidateQueries({ queryKey: ['parking'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal open onClose={onClose} wide title={s ? `${t('Vé')} ${s.code} · ${s.plate || t('Không biển số')}` : t('Lượt gửi')}>
      {!s ? (
        <Loading />
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-1">
            <StatusBadge s={s} />
            <Line label={t('Loại xe')} value={s.typeName} />
            <Line label={t('Khu')} value={s.zoneName} />
            {s.kind === 'pass' && <Line label={t('Vé tháng')} value={`${s.passCode} · ${s.passHolder}`} />}
            <Line label={t('Giờ vào')} value={`${fmtDateTime(s.enteredAt)} · ${s.enteredByName}`} />
            {s.exitedAt && <Line label={t('Giờ ra')} value={`${fmtDateTime(s.exitedAt)} · ${s.exitedByName}`} />}
            {s.exitPlate && s.exitPlate !== s.plate && <Line label={t('Biển số lúc ra')} value={s.exitPlate} />}
            <Line label={t('Thời gian gửi')} value={<Duration s={s} />} />
            {s.status === 'out' && <Line label={t('Đã thu')} value={fmtVnd(s.total)} bold />}
            {s.note && <Line label={t('Ghi chú')} value={s.note} />}
            {s.voidReason && <Line label={t('Lý do hủy')} value={s.voidReason} />}
            {s.edits.length > 0 && (
              <div className="pt-2">
                <div className="mb-1 text-sm font-semibold">{t('Lịch sử sửa')}</div>
                {s.edits.map((e) => (
                  <div key={e.id} className="text-xs text-slate-600">
                    {fmtDateTime(e.createdAt)} · {e.userName} · {e.field === 'entry' ? t('Giờ vào') : t('Biển số')}: {e.field === 'entry' ? `${fmtDateTime(Number(e.oldValue))} → ${fmtDateTime(Number(e.newValue))}` : `${e.oldValue || '—'} → ${e.newValue || '—'}`} · {e.reason}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-3">
            {s.hasPhoto ? <Photo id={s.id} className="max-h-64 w-full" /> : <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400">{t('Không có ảnh lúc vào')}</div>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { setPrint(true); printSoon(); }}>
                <Printer size={14} /> {t('In lại vé')}
              </Button>
              {s.status === 'in' && can('time.adjust') && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setMode('time')}>{t('Sửa giờ vào')}</Button>
                  <Button size="sm" variant="outline" onClick={() => setMode('plate')}>{t('Sửa biển số')}</Button>
                </>
              )}
              {s.status === 'in' && can('entry.void') && (
                <Button size="sm" variant="danger" onClick={() => setMode('void')}>{t('Hủy lượt vào nhầm')}</Button>
              )}
              {extra?.(s)}
            </div>
            {mode && (
              <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                {mode === 'time' && (
                  <Field label={t('Giờ vào đúng')}>
                    <LocalDateTimeInput value={time} onChange={setTime} />
                  </Field>
                )}
                {mode === 'plate' && (
                  <Field label={t('Biển số đúng')}>
                    <Input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} />
                  </Field>
                )}
                <Field label={t('Lý do (bắt buộc)')}>
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
                </Field>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setMode('')}>{t('Hủy')}</Button>
                  <Button size="sm" variant={mode === 'void' ? 'danger' : 'primary'} disabled={reason.trim().length < 3} loading={m.isPending} onClick={() => m.mutate()}>
                    {mode === 'void' ? t('Hủy lượt') : t('Lưu')}
                  </Button>
                </div>
              </div>
            )}
          </div>
          {print && (
            <PrintArea>
              <TicketPrint s={s} />
            </PrintArea>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Giờ máy chủ hiện tại (để tính "hôm nay" theo đồng hồ đã khớp). */
export const nowMs = () => serverNow();
