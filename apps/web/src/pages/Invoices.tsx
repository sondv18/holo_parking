// SPDX-License-Identifier: GPL-3.0-or-later
// Phiếu thu: phí gửi xe, vé tháng, chứng từ điều chỉnh. Tìm theo mã / biển số, lọc ngày và loại; xem chi tiết,
// in lại; lập chứng từ điều chỉnh liên kết phiếu gốc (BR-K03).
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { PAY_METHOD_LABELS, PAY_METHODS, type InvoiceDto, type InvoiceKind, type InvoiceRowDto, type PayMethod } from '@parking/shared';
import { api, errMsg } from '../lib/api.ts';
import { useStableKey } from '../lib/live.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd, todayIso } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select } from '../components/ui.tsx';
import { InvoiceBody, InvoicePrint, PrintArea, printSoon } from '../components/parking.tsx';

const KIND: Record<InvoiceKind, { label: string; color: string }> = {
  exit: { label: 'Phí gửi xe', color: 'blue' },
  pass: { label: 'Vé tháng', color: 'violet' },
  adjust: { label: 'Điều chỉnh', color: 'amber' },
};

export default function Invoices() {
  const can = useApp((s) => s.can);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [kind, setKind] = useState('');
  const list = useQuery({ queryKey: ['invoices', q, from, to, kind], queryFn: () => api.get<InvoiceRowDto[]>(`/invoices?q=${encodeURIComponent(q)}&from=${from}&to=${to}&kind=${kind}`) });
  const [open, setOpen] = useState<string | null>(null);
  const [adjust, setAdjust] = useState<InvoiceRowDto | null>(null);
  const total = (list.data ?? []).reduce((n, r) => n + r.total, 0);
  return (
    <div>
      <PageHeader title={t('Phiếu thu')} subtitle={list.data ? t('{n} chứng từ · tổng {v}', { n: list.data.length, v: fmtVnd(total) }) : undefined} />
      <Card tour="invoices-list">
        <div data-tour="invoices-filter" className="mb-3 flex flex-wrap gap-2">
          <Input placeholder={t('Mã phiếu, biển số…')} value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          <Select value={kind} onChange={(e) => setKind(e.target.value)} className="w-40">
            <option value="">{t('Tất cả')}</option>
            <option value="exit">{t('Phí gửi xe')}</option>
            <option value="pass">{t('Vé tháng')}</option>
            <option value="adjust">{t('Điều chỉnh')}</option>
          </Select>
        </div>
        {!list.data ? (
          <Loading />
        ) : list.data.length === 0 ? (
          <Empty title={t('Không có phiếu thu')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm [&_td:not(:last-child)]:pr-4 [&_th:not(:last-child)]:pr-4">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-2">{t('Mã')}</th>
                  <th>{t('Loại')}</th>
                  <th>{t('Thời điểm')}</th>
                  <th>{t('Biển số')}</th>
                  <th>{t('Loại xe')}</th>
                  <th className="text-right">{t('Phí')}</th>
                  <th className="text-right">{t('Giảm')}</th>
                  <th className="text-right">{t('Thu')}</th>
                  <th>{t('Thu ngân')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="py-2 font-medium">{r.code}</td>
                    <td>
                      <span className="inline-flex gap-1">
                        <Badge color={KIND[r.kind].color}>{t(KIND[r.kind].label)}</Badge>
                        {r.refCode && <Badge color="slate">{r.refCode}</Badge>}
                        {r.waived && <Badge color="teal">{t('Miễn phí')}</Badge>}
                      </span>
                    </td>
                    <td>{fmtDateTime(r.createdAt)}</td>
                    <td className="font-semibold">{r.plate}</td>
                    <td>{r.typeName}</td>
                    <td className="text-right tabular-nums">{r.kind === 'adjust' ? '' : fmtVnd(r.feeAmount)}</td>
                    <td className="text-right tabular-nums">{r.discount ? fmtVnd(r.discount) : ''}</td>
                    <td className="text-right font-semibold tabular-nums">{fmtVnd(r.total)}</td>
                    <td>{r.cashierName}</td>
                    <td className="whitespace-nowrap text-right">
                      <Button size="xs" variant="ghost" onClick={() => setOpen(r.id)}>
                        {t('Xem')}
                      </Button>
                      {r.kind !== 'adjust' && can('invoice.adjust') && (
                        <Button size="xs" variant="outline" onClick={() => setAdjust(r)}>
                          {t('Điều chỉnh')}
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
      {open && <Detail id={open} onClose={() => setOpen(null)} />}
      {adjust && <AdjustModal row={adjust} onClose={() => setAdjust(null)} />}
    </div>
  );
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDto>(`/invoices/${id}`) });
  const [print, setPrint] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={q.data ? `${t('Phiếu')} ${q.data.code}` : t('Phiếu thu')}
      footer={
        q.data && (
          <Button
            variant="outline"
            onClick={() => {
              setPrint(true);
              printSoon();
            }}
          >
            <Printer size={16} /> {t('In lại')}
          </Button>
        )
      }
    >
      {!q.data ? <Loading /> : <InvoiceBody inv={q.data} />}
      {print && q.data && (
        <PrintArea>
          <InvoicePrint inv={q.data} />
        </PrintArea>
      )}
    </Modal>
  );
}

function AdjustModal({ row, onClose }: { row: InvoiceRowDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [reason, setReason] = useState('');
  const [key, resetKey] = useStableKey();
  const m = useMutation({
    mutationFn: () => api.post(`/invoices/${row.id}/adjust`, { clientKey: key(), amount, method, reason }),
    onSuccess: () => {
      resetKey();
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      toast(t('Đã lập chứng từ điều chỉnh'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Điều chỉnh phiếu {code}', { code: row.code })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button onClick={() => m.mutate()} loading={m.isPending} disabled={!amount || reason.trim().length < 3}>
            {t('Lập chứng từ')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">{t('Phiếu đã chốt không sửa được. Lập chứng từ điều chỉnh liên kết: số âm là hoàn tiền cho khách, số dương là thu thêm.')}</p>
        <Field label={t('Số tiền điều chỉnh (đồng)')}>
          <Input type="number" value={amount} onChange={(e) => setAmount(Math.trunc(Number(e.target.value)))} />
        </Field>
        <Field label={t('Hình thức')}>
          <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            {PAY_METHODS.map((x) => (
              <option key={x} value={x}>
                {t(PAY_METHOD_LABELS[x])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Lý do (bắt buộc)')}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
