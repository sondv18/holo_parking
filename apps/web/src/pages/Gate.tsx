// SPDX-License-Identifier: GPL-3.0-or-later
// Cổng vào / ra trên cùng một màn: ghi xe vào (loại xe, khu, biển số, ảnh) và in vé; cho xe ra theo mã vé hoặc
// biển số: tính phí, đối chiếu biển số, mất vé, miễn phí / giảm giá có duyệt, thu tiền, in phiếu (BR-G..).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowUpFromLine, CarFront, Printer, Search, TriangleAlert } from 'lucide-react';
import { normPlate, PAY_METHOD_LABELS, PAY_METHODS, type ExitResultDto, type OccupancyDto, type ParkingSessionDto, type PayMethod, type QuoteDto, type VehicleTypeDto, type ZoneDto } from '@parking/shared';
import { api, ApiError, errMsg } from '../lib/api.ts';
import { useStableKey } from '../lib/live.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, cx, Empty, Field, Input, Loading, Modal, PageHeader, Select } from '../components/ui.tsx';
import { ApproverFields, Duration, FeeBreakdown, InvoiceBody, InvoicePrint, Line, Photo, PhotoInput, PrintArea, printSoon, StatusBadge, TicketPrint, useShop, type Approver } from '../components/parking.tsx';

export default function Gate() {
  const can = useApp((s) => s.can);
  return (
    <div>
      <PageHeader title={t('Cổng vào / ra')} subtitle={t('Ghi xe vào ở khung Xe vào, cho xe ra ở khung Xe ra. Phím Enter để xác nhận nhanh.')} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {can('gate.entry') && <EntryPanel />}
        {can('gate.exit') && <ExitPanel />}
      </div>
    </div>
  );
}

// ---------- xe vào

function EntryPanel() {
  const qc = useQueryClient();
  const shop = useShop().data;
  const types = useQuery({ queryKey: ['vehicle-types'], queryFn: () => api.get<VehicleTypeDto[]>('/vehicle-types') });
  const zones = useQuery({ queryKey: ['zones'], queryFn: () => api.get<ZoneDto[]>('/zones') });
  const occ = useQuery({ queryKey: ['occupancy'], queryFn: () => api.get<{ occupancy: OccupancyDto[] }>('/occupancy'), refetchInterval: 30_000 });
  const activeTypes = (types.data ?? []).filter((x) => x.active);
  const [typeId, setTypeId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [plate, setPlate] = useState('');
  const [photo, setPhoto] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState('');
  const [last, setLast] = useState<ParkingSessionDto | null>(null);
  const [print, setPrint] = useState(false);
  const [key, resetKey] = useStableKey();
  const plateRef = useRef<HTMLInputElement>(null);
  const type = activeTypes.find((x) => x.id === typeId) ?? activeTypes[0];
  // Khu nhận loại xe này (có khai báo sức chứa); chưa khai báo sức chứa ở khu nào thì cho chọn mọi khu
  const zoneList = useMemo(() => {
    const all = (zones.data ?? []).filter((z) => z.active);
    const fit = all.filter((z) => z.capacities.some((c) => c.typeId === type?.id && c.capacity > 0));
    return fit.length ? fit : all;
  }, [zones.data, type?.id]);
  const zone = zoneList.find((z) => z.id === zoneId) ?? zoneList[0];
  const o = occ.data?.occupancy.find((x) => x.zoneId === zone?.id && x.typeId === type?.id);

  const submit = async (force = false) => {
    if (!type || !zone) return;
    setBusy(true);
    try {
      const s = await api.post<ParkingSessionDto>('/entries', { clientKey: key(), typeId: type.id, zoneId: zone.id, plate, photo, note, force });
      resetKey();
      setLast(s);
      setPlate('');
      setPhoto('');
      setNote('');
      setFull('');
      toast(s.kind === 'pass' ? t('Xe vé tháng {code} đã vào', { code: s.passCode }) : t('Đã ghi xe vào, vé {code}', { code: s.code }));
      void qc.invalidateQueries({ queryKey: ['occupancy'] });
      if (shop?.printTicketOnEntry && s.kind === 'ticket') {
        setPrint(true);
        printSoon();
      }
      plateRef.current?.focus();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ZONE_FULL') setFull(errMsg(e));
      else toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!types.data || !zones.data) return <Loading />;
  if (!activeTypes.length || !zoneList.length)
    return (
      <Card title={t('Xe vào')}>
        <Empty title={t('Chưa khai báo loại xe và khu')}>{t('Vào Bãi & biểu giá để thêm loại xe, biểu giá và khu (hoặc tạo dữ liệu mẫu ở Cài đặt).')}</Empty>
      </Card>
    );
  return (
    <Card
      tour="gate-entry"
      title={
        <span className="flex items-center gap-2">
          <ArrowDownToLine size={18} className="text-emerald-600" /> {t('Xe vào')}
        </span>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div data-tour="gate-type" className="flex flex-wrap gap-2">
          {activeTypes.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => setTypeId(x.id)}
              className={cx('rounded-lg border px-4 py-2 text-sm font-semibold', type?.id === x.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-400')}
            >
              {x.name}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Biển số')} hint={type && !type.requirePlate ? t('Loại xe này không bắt buộc biển số') : undefined}>
            <Input
              data-tour="gate-plate"
              ref={plateRef}
              autoFocus
              value={plate}
              onChange={(e) => setPlate(e.target.value.toUpperCase())}
              placeholder="00A1-123.45"
              className="h-12 text-lg font-semibold tracking-wide"
              autoComplete="off"
            />
          </Field>
          <Field label={t('Khu')} hint={o && o.capacity > 0 ? t('Đang gửi {n} / {cap} chỗ', { n: o.inLot, cap: o.capacity }) : undefined}>
            <Select value={zone?.id ?? ''} onChange={(e) => setZoneId(e.target.value)} className="h-12">
              {zoneList.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('Ảnh lúc vào')}>
            <PhotoInput value={photo} onChange={setPhoto} />
          </Field>
          <Field label={t('Ghi chú')} className="min-w-40 flex-1">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <Button data-tour="gate-enter" type="submit" className="h-12 w-full text-base" loading={busy}>
          <ArrowDownToLine size={18} /> {t('Ghi xe vào')}
        </Button>
      </form>
      {last && (
        <div className="mt-4 flex flex-wrap items-center gap-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
          <div className="font-mono text-3xl font-bold tracking-widest text-emerald-800">{last.code}</div>
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold">{last.plate || t('Không biển số')}</div>
            <div className="text-slate-600">
              {last.typeName} · {last.zoneName} · {fmtDateTime(last.enteredAt)}
            </div>
            {last.kind === 'pass' && <Badge color="violet">{t('Vé tháng')}</Badge>}
          </div>
          <Button size="sm" variant="outline" onClick={() => { setPrint(true); printSoon(); }}>
            <Printer size={14} /> {t('In vé')}
          </Button>
        </div>
      )}
      {print && last && (
        <PrintArea>
          <TicketPrint s={last} />
        </PrintArea>
      )}
      <Modal
        open={!!full}
        onClose={() => setFull('')}
        title={t('Khu đã đầy')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setFull('')}>{t('Hủy')}</Button>
            <Button variant="danger" onClick={() => void submit(true)} loading={busy}>{t('Vẫn cho vào')}</Button>
          </>
        }
      >
        <p className="text-sm">{full}</p>
        <p className="mt-2 text-sm text-slate-500">{t('Cho vào vượt sức chứa sẽ được ghi vào nhật ký.')}</p>
      </Modal>
    </Card>
  );
}

// ---------- xe ra

function ExitPanel() {
  const [sp, setSp] = useSearchParams();
  const [term, setTerm] = useState(sp.get('code') ?? '');
  const [results, setResults] = useState<ParkingSessionDto[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<{ msg: string; at?: number } | null>(null);
  const [done, setDone] = useState<ExitResultDto | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const search = async (value = term) => {
    const v = value.trim();
    if (!v) return;
    setBusy(true);
    setError(null);
    setResults(null);
    setPicked(null);
    setDone(null);
    try {
      // 6 ký tự chữ + số không có dấu chấm / gạch: thử như mã vé trước, không thấy thì tìm theo biển số
      const asCode = /^[A-Za-z0-9]{6}$/.test(v);
      let list: ParkingSessionDto[] = [];
      if (asCode) {
        try {
          list = await api.get<ParkingSessionDto[]>(`/gate/lookup?code=${encodeURIComponent(v)}`);
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) throw e;
        }
      }
      if (!list.length) list = await api.get<ParkingSessionDto[]>(`/gate/lookup?plate=${encodeURIComponent(v)}`);
      setResults(list);
      if (list.length === 1) setPicked(list[0]!.id);
    } catch (e) {
      setError({ msg: errMsg(e), at: e instanceof ApiError ? (e.details?.exitedAt as number | undefined) : undefined });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const c = sp.get('code');
    if (c) {
      setSp({}, { replace: true });
      void search(c);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reset = () => {
    setTerm('');
    setResults(null);
    setPicked(null);
    setError(null);
    inputRef.current?.focus();
  };

  return (
    <Card
      tour="gate-exit"
      title={
        <span className="flex items-center gap-2">
          <ArrowUpFromLine size={18} className="text-amber-600" /> {t('Xe ra')}
        </span>
      }
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <Input
          data-tour="gate-lookup"
          ref={inputRef}
          value={term}
          onChange={(e) => setTerm(e.target.value.toUpperCase())}
          placeholder={t('Mã vé hoặc biển số')}
          className="h-12 text-lg font-semibold tracking-wide"
          autoComplete="off"
        />
        <Button type="submit" className="h-12" loading={busy}>
          <Search size={18} /> {t('Tìm')}
        </Button>
      </form>
      {error && (
        <div className="mt-3 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <TriangleAlert size={18} className="shrink-0" />
          <div>
            <div className="font-semibold">{error.msg}</div>
            {error.at && <div>{t('Đã ra lúc {time}', { time: fmtDateTime(error.at) })}</div>}
          </div>
        </div>
      )}
      {results && results.length === 0 && <div className="mt-3 text-sm text-slate-500">{t('Không có xe nào trong bãi khớp biển số này.')}</div>}
      {results && results.length > 1 && !picked && (
        <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {results.map((s) => (
            <button key={s.id} type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setPicked(s.id)}>
              <CarFront size={16} className="text-slate-400" />
              <span className="font-semibold">{s.plate || '—'}</span>
              <span className="text-slate-500">{s.typeName}</span>
              <span className="ml-auto text-slate-500">{fmtDateTime(s.enteredAt)}</span>
            </button>
          ))}
        </div>
      )}
      {picked && (
        <ExitForm
          key={picked}
          id={picked}
          byPlate={!!results && results.length > 0 && !/^[A-Za-z0-9]{6}$/.test(term.trim())}
          onDone={(r) => {
            setDone(r);
            reset();
          }}
          onCancel={reset}
        />
      )}
      {done && !picked && <ExitDone r={done} />}
    </Card>
  );
}

function ExitForm({ id, byPlate, onDone, onCancel }: { id: string; byPlate: boolean; onDone: (r: ExitResultDto) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const [lost, setLost] = useState(false);
  const q = useQuery({ queryKey: ['quote', id, lost], queryFn: () => api.get<QuoteDto>(`/parking/${id}/quote?lost=${lost ? 1 : 0}`), refetchInterval: 30_000 });
  const [exitPlate, setExitPlate] = useState('');
  const [lostNote, setLostNote] = useState('');
  const [mismatchNote, setMismatchNote] = useState('');
  const [waive, setWaive] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const [discount, setDiscount] = useState(0);
  const [discountReason, setDiscountReason] = useState('');
  const [approver, setApprover] = useState<Approver>({ username: '', password: '' });
  const [method, setMethod] = useState<PayMethod>('cash');
  const [received, setReceived] = useState<number | ''>('');
  const [busy, setBusy] = useState(false);
  const [key, resetKey] = useStableKey();
  const d = q.data;
  if (!d) return <div className="mt-4"><Loading /></div>;
  const s = d.session;
  const mismatch = !!s.plate && !!exitPlate && normPlate(exitPlate) !== normPlate(s.plate);
  const total = waive ? 0 : Math.max(0, d.fee.total - discount);
  const needApprove = (waive || discount > 0 || mismatch) && !can('fee.approve');
  const paid = received === '' ? total : received;
  const change = method === 'cash' ? paid - total : 0;

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.post<ExitResultDto>(`/parking/${id}/exit`, {
        clientKey: key(),
        exitPlate,
        lost,
        lostNote,
        mismatchNote,
        waive,
        waiveReason,
        discount: waive ? 0 : discount,
        discountReason,
        approver: needApprove ? approver : undefined,
        payments: total > 0 ? [{ method, amount: method === 'cash' ? paid : total }] : [],
      });
      resetKey();
      toast(t('Đã cho xe ra'));
      void qc.invalidateQueries({ queryKey: ['occupancy'] });
      void qc.invalidateQueries({ queryKey: ['shift'] });
      onDone(r);
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xl font-bold tracking-widest">{s.code}</span>
            <span className="text-xl font-semibold">{s.plate || t('Không biển số')}</span>
            <StatusBadge s={s} />
          </div>
          <div className="mt-1 text-sm text-slate-600">
            {s.typeName} · {s.zoneName} · {t('Vào lúc')} {fmtDateTime(s.enteredAt)} · <Duration s={s} />
          </div>
          {s.kind === 'pass' && (
            <div className={cx('mt-1 text-sm', d.passValid ? 'text-violet-700' : 'text-red-700')}>
              {t('Vé tháng {code} · {name} · hạn đến {day}', { code: s.passCode, name: s.passHolder, day: fmtDate(d.passValidTo) })}
              {!d.passValid && ` · ${t('đã hết hạn, tính phí phần quá hạn')}`}
            </div>
          )}
        </div>
        {s.hasPhoto && <Photo id={s.id} className="h-24 w-32" />}
      </div>

      <div data-tour="gate-fee" className="rounded-lg bg-slate-50 p-3">
        <FeeBreakdown fee={d.fee} />
      </div>

      <Field label={t('Biển số lúc ra (đối chiếu)')}>
        <Input value={exitPlate} onChange={(e) => setExitPlate(e.target.value.toUpperCase())} placeholder={s.plate} autoComplete="off" />
      </Field>
      {mismatch && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3">
          <div className="mb-2 text-sm font-semibold text-red-800">{t('Biển số lúc ra khác lúc vào ({plate})', { plate: s.plate })}</div>
          <Input value={mismatchNote} onChange={(e) => setMismatchNote(e.target.value)} placeholder={t('Lý do cho ra (bắt buộc)')} />
        </div>
      )}

      <div data-tour="gate-options" className="flex flex-wrap gap-4 text-sm">
        {s.kind === 'ticket' && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={lost} onChange={(e) => setLost(e.target.checked)} /> {t('Mất vé')}
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> {t('Miễn phí')}
        </label>
      </div>
      {lost && <Input value={lostNote} onChange={(e) => setLostNote(e.target.value)} placeholder={t('Giấy tờ đã kiểm tra: đăng ký xe, CCCD… (bắt buộc)')} />}
      {byPlate && !lost && s.kind === 'ticket' && <div className="text-xs text-amber-700">{t('Tìm theo biển số: nếu khách không có vé, tích Mất vé.')}</div>}
      {waive ? (
        <Input value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} placeholder={t('Lý do miễn phí (bắt buộc)')} />
      ) : (
        d.fee.total > 0 && (
          <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <Input type="number" min={0} step={1000} value={discount || ''} onChange={(e) => setDiscount(Math.max(0, Math.trunc(Number(e.target.value))))} placeholder={t('Giảm giá')} />
            {discount > 0 && <Input value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder={t('Lý do giảm giá (bắt buộc)')} />}
          </div>
        )
      )}
      {needApprove && <ApproverFields value={approver} onChange={setApprover} />}

      {total > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('Hình thức')}>
            <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
              {PAY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(PAY_METHOD_LABELS[m])}
                </option>
              ))}
            </Select>
          </Field>
          {method === 'cash' && (
            <Field label={t('Khách đưa')} hint={change > 0 ? t('Tiền thối {v}', { v: fmtVnd(change) }) : undefined}>
              <Input type="number" min={0} step={1000} value={received} placeholder={String(total)} onChange={(e) => setReceived(e.target.value === '' ? '' : Math.max(0, Math.trunc(Number(e.target.value))))} />
            </Field>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t('Hủy')}
        </Button>
        <Button data-tour="gate-exit-btn" className="h-12 flex-1 text-base" loading={busy} disabled={method === 'cash' && paid < total} onClick={() => void submit()}>
          <ArrowUpFromLine size={18} /> {total > 0 ? t('Thu {v} và cho ra', { v: fmtVnd(total) }) : t('Cho xe ra')}
        </Button>
      </div>
    </div>
  );
}

function ExitDone({ r }: { r: ExitResultDto }) {
  const [print, setPrint] = useState(false);
  return (
    <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
      <div className="mb-2 font-semibold text-emerald-800">
        {t('Đã cho ra')}: {r.session.plate || r.session.code} · {fmtVnd(r.session.total)}
      </div>
      {r.invoice ? (
        <>
          <InvoiceBody inv={r.invoice} />
          <Button size="sm" variant="outline" className="mt-2" onClick={() => { setPrint(true); printSoon(); }}>
            <Printer size={14} /> {t('In phiếu thu')}
          </Button>
          {print && (
            <PrintArea>
              <InvoicePrint inv={r.invoice} />
            </PrintArea>
          )}
        </>
      ) : (
        <Line label={t('Phí gửi xe')} value={fmtVnd(0)} />
      )}
    </div>
  );
}
