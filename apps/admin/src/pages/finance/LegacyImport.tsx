import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { confirmAction } from '@/components/overlay';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, Field, Input, Notice, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, humanize, money } from '@/lib/format';
import { errorMessage } from '@/lib/query';

interface LegacyRow {
  rowNumber: number;
  srNo?: number;
  guestName: string;
  rate: number;
  checkIn: string;
  checkOut: string;
  rooms: number;
  nights: number;
  roomNights: number;
  totalAmount: number;
  advanceBank: number;
  finalBank: number;
  cash: number;
  remarks?: string;
  historical: boolean;
  duplicate: boolean;
  issues: { level: 'error' | 'warning'; message: string }[];
}

interface Preview {
  sheet: string;
  headerRow: number;
  columns: Record<string, string>;
  rows: LegacyRow[];
  summary: { rows: number; valid: number; errors: number; warnings: number; duplicates: number; historical: number; upcoming: number; totalAmount: number; bank: number; cash: number };
}

interface CommitResult {
  created: number;
  skipped: number;
  failed: { rowNumber: number; guestName: string; error: string }[];
  refs: string[];
}

export default function LegacyImport() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [sheet, setSheet] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const categories = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary') });

  const form = () => {
    const fd = new FormData();
    fd.append('file', file!);
    if (categoryId) fd.append('categoryId', categoryId);
    if (sheet.trim()) fd.append('sheet', sheet.trim());
    return fd;
  };

  const runPreview = async () => {
    if (!file) return;
    setBusy('preview');
    setError(null);
    setResult(null);
    try {
      setPreview(await api<Preview>('/admin/imports/legacy-register/preview', { method: 'POST', body: form() }));
    } catch (err) {
      setPreview(null);
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const commit = async () => {
    if (!file || !categoryId || !preview) return;
    if (!(await confirmAction({ title: `Import ${preview.summary.valid} rows?`, message: 'Completed stays are recorded as history (no inventory). Current and future stays go through the booking engine and need free rooms. Rows already imported are skipped automatically.', confirmLabel: 'Import' })))
      return;
    setBusy('commit');
    setError(null);
    try {
      const res = await api<CommitResult>('/admin/imports/legacy-register/commit', { method: 'POST', body: form() });
      setResult(res);
      toast.success(`Imported ${res.created} bookings`);
      ['bookings', 'register', 'summary', 'dashboard'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
      await runPreview();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Import the existing Excel register" description="Columns are detected automatically: Sr. No., Guest Name, Rate, Check In, Check Out, No. of Rooms, Nights, Total RNS, Total Amount, Advance Amount in Bank, Final Amount in Bank, Balance Amount with Kaka, Remarks / Discount.">
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_12rem_auto] md:items-end">
          <Field label=".xlsx file" required>
            <Input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setPreview(null);
                setResult(null);
              }}
              className="py-1"
            />
          </Field>
          <Field label="File imported rooms under" hint="The sheet has no room category column" required>
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Choose a category…</option>
              {categories.data?.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sheet (optional)" hint="Default: first sheet with the columns">
            <Input value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="e.g. Nov 2026" />
          </Field>
          <Button icon={Upload} disabled={!file} loading={busy === 'preview'} onClick={runPreview}>
            Preview
          </Button>
        </div>
        {error ? (
          <Notice tone="rose" className="mt-3">
            {error}
          </Notice>
        ) : null}
      </Card>

      {result ? (
        <Card title="Import result">
          <div className="flex flex-wrap gap-3 text-sm">
            <Badge tone="emerald">
              <CheckCircle2 className="h-3 w-3" /> {result.created} created
            </Badge>
            <Badge>{result.skipped} skipped (errors or already imported)</Badge>
            {result.failed.length ? <Badge tone="rose">{result.failed.length} failed</Badge> : null}
          </div>
          {result.failed.length ? (
            <ul className="mt-3 space-y-1 text-sm text-rose-700">
              {result.failed.map((f) => (
                <li key={f.rowNumber}>
                  Row {f.rowNumber} ({f.guestName}): {f.error}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-3 text-sm text-slate-600">
            Imported bookings appear in the <Link to="/register" className="font-medium text-indigo-600 hover:underline">register</Link> and{' '}
            <Link to="/bookings?source=LEGACY" className="font-medium text-indigo-600 hover:underline">bookings list</Link> with source “Excel import”.
          </p>
        </Card>
      ) : null}

      {preview ? (
        <Card
          title={
            <span className="inline-flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> Sheet “{preview.sheet}” · header on row {preview.headerRow}
            </span>
          }
          actions={
            <Button variant="primary" disabled={!categoryId || !preview.summary.valid} loading={busy === 'commit'} onClick={commit}>
              Import {preview.summary.valid} valid row{preview.summary.valid === 1 ? '' : 's'}
            </Button>
          }
          bodyClassName="p-0"
        >
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge>{preview.summary.rows} rows</Badge>
              <Badge tone="emerald">{preview.summary.valid} valid</Badge>
              <Badge tone="rose">{preview.summary.errors} with errors</Badge>
              <Badge tone="amber">{preview.summary.warnings} with warnings</Badge>
              <Badge tone="violet">{preview.summary.duplicates} already imported</Badge>
              <Badge>{preview.summary.historical} completed stays</Badge>
              <Badge tone="sky">{preview.summary.upcoming} current/future stays</Badge>
              <Badge>Total {money(preview.summary.totalAmount)}</Badge>
              <Badge>Bank {money(preview.summary.bank)}</Badge>
              <Badge>Cash {money(preview.summary.cash)}</Badge>
            </div>
            <p className="text-xs text-slate-500">
              Detected columns: {Object.entries(preview.columns).map(([k, v]) => `${humanize(k)} ← “${v}”`).join(' · ')}
            </p>
            {!categoryId ? <Notice tone="amber">Choose a room category to check capacity for current and future stays and to enable the import.</Notice> : null}
          </div>
          <DataTable
            dense
            rows={preview.rows}
            rowKey={(r) => String(r.rowNumber)}
            rowClassName={(r) => (r.duplicate ? 'opacity-50' : r.issues.some((i) => i.level === 'error') ? 'bg-rose-50/50' : undefined)}
            columns={[
              { key: 'row', header: 'Row', cell: (r) => <span className="tabular text-slate-500">{r.rowNumber}</span> },
              { key: 'guest', header: 'Guest', cell: (r) => <span className="font-medium text-slate-900">{r.guestName}</span> },
              { key: 'stay', header: 'Stay', cell: (r) => (r.checkIn && r.checkOut ? <span className="whitespace-nowrap">{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}</span> : '—') },
              { key: 'rns', header: 'Rooms × nights', align: 'right', cell: (r) => <span className="tabular">{r.rooms} × {r.nights} = {r.roomNights}</span> },
              { key: 'rate', header: 'Rate', align: 'right', cell: (r) => <span className="tabular">{money(r.rate)}</span> },
              { key: 'total', header: 'Total', align: 'right', cell: (r) => <span className="tabular">{money(r.totalAmount)}</span> },
              { key: 'bank', header: 'Bank (adv/final)', align: 'right', cell: (r) => <span className="tabular">{money(r.advanceBank)} / {money(r.finalBank)}</span> },
              { key: 'cash', header: 'Cash', align: 'right', cell: (r) => <span className="tabular">{money(r.cash)}</span> },
              {
                key: 'issues',
                header: 'Checks',
                cell: (r) => (
                  <div className="flex max-w-[22rem] flex-col gap-0.5">
                    {r.duplicate ? <Badge tone="violet">Already imported</Badge> : null}
                    {r.historical ? <span className="text-xs text-slate-500">Completed stay → history only</span> : null}
                    {r.issues.map((i, n) => (
                      <span key={n} className={i.level === 'error' ? 'text-xs text-rose-700' : 'text-xs text-amber-700'}>
                        {i.level === 'error' ? '✕' : '!'} {i.message}
                      </span>
                    ))}
                    {!r.duplicate && !r.issues.length && !r.historical ? <span className="text-xs text-emerald-700">✓ Ready</span> : null}
                  </div>
                ),
              },
            ]}
          />
        </Card>
      ) : null}
    </div>
  );
}
