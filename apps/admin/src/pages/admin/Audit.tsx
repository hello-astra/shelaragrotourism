import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import type { AuditLogDTO } from '@hms/shared';
import { Pagination } from '@/components/table';
import { Badge, Card, EmptyState, ErrorState, Input, Loading, PageHeader, Select } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';

const ENTITY_TYPES = ['Booking', 'Room', 'RoomCategory', 'RateRule', 'Promotion', 'Coupon', 'ChannelConnection', 'SiteContent', 'Post', 'Media', 'User', 'Role', 'Settings', 'Import'];

function value(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export default function Audit() {
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useDebounced(search.trim(), 300);
  const act = useDebounced(action.trim(), 300);
  const logs = useQuery({
    queryKey: ['audit', q, entityType, act, from, to, page],
    queryFn: () =>
      api<Paged<AuditLogDTO>>('/admin/audit-logs', { query: { q: q || undefined, entityType: entityType || undefined, action: act || undefined, from: from || undefined, to: to || undefined, page, pageSize: 50 } }),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader title="Audit log" description="Every change to bookings, payments, rooms, prices, content, users and settings — who, when and what changed" />
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Input className="max-w-xs" placeholder="Search summary, reference or person…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} aria-label="Search" />
          <Select className="w-44" value={entityType} onChange={(e) => (setEntityType(e.target.value), setPage(1))} aria-label="Record type">
            <option value="">All record types</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
          <Input className="w-44" placeholder="Action, e.g. payment." value={action} onChange={(e) => (setAction(e.target.value), setPage(1))} aria-label="Action prefix" />
          <Input type="date" className="w-auto" value={from} onChange={(e) => (setFrom(e.target.value), setPage(1))} aria-label="From" />
          <Input type="date" className="w-auto" value={to} onChange={(e) => (setTo(e.target.value), setPage(1))} aria-label="To" />
        </div>
        {logs.isPending ? (
          <Loading />
        ) : logs.isError ? (
          <ErrorState error={logs.error} onRetry={() => void logs.refetch()} />
        ) : !logs.data.items.length ? (
          <EmptyState title="No audit entries match" />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="w-6 px-3 py-2" />
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Who</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Record</th>
                  <th className="px-3 py-2">Summary</th>
                </tr>
              </thead>
              <tbody className={logs.isFetching ? 'opacity-60' : undefined}>
                {logs.data.items.map((a) => {
                  const expanded = open === a._id;
                  const changes = a.changes ?? [];
                  return (
                    <Fragment key={a._id}>
                      <tr className="border-t border-slate-100 align-top hover:bg-slate-50">
                        <td className="px-3 py-2">
                          {changes.length ? (
                            <button type="button" onClick={() => setOpen(expanded ? null : a._id)} aria-label={expanded ? 'Hide changes' : 'Show changes'} className="text-slate-400 hover:text-slate-700">
                              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{fmtDateTime(a.at)}</td>
                        <td className="px-3 py-2">
                          <span className="text-slate-800">{a.actor.name}</span>
                          <Badge className="ml-1" tone={a.actor.type === 'USER' ? 'gray' : a.actor.type === 'CHANNEL' ? 'violet' : a.actor.type === 'GUEST' ? 'sky' : 'amber'}>
                            {a.actor.type.toLowerCase()}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600">{a.action}</td>
                        <td className="px-3 py-2 text-xs">
                          {a.entityType === 'Booking' ? (
                            <Link to={`/bookings/${a.entityId}`} className="font-mono text-indigo-600 hover:underline">
                              {a.entityRef ?? a.entityId}
                            </Link>
                          ) : (
                            <span>
                              {a.entityType}
                              {a.entityRef ? ` · ${a.entityRef}` : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{a.summary}</td>
                      </tr>
                      {expanded ? (
                        <tr className="bg-slate-50">
                          <td />
                          <td colSpan={5} className="px-3 pb-3">
                            <table className="text-xs">
                              <tbody>
                                {changes.map((c, i) => (
                                  <tr key={i} className="align-top">
                                    <td className="py-0.5 pr-4 font-mono text-slate-500">{c.path}</td>
                                    <td className="max-w-md break-all py-0.5 pr-4 text-rose-700 line-through">{value(c.before)}</td>
                                    <td className="max-w-md break-all py-0.5 text-emerald-700">{value(c.after)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {a.requestId ? <p className="mt-1 text-[11px] text-slate-400">Request {a.requestId}</p> : null}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {logs.data ? <Pagination page={page} pageSize={50} total={logs.data.total} onChange={setPage} /> : null}
      </Card>
    </div>
  );
}
