import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, LogIn, LogOut } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { addDays, HOUSEKEEPING_STATUSES, type BookingStatus, type HousekeepingStatus, type RoomBoardEntryDTO, type RoomDTO } from '@hms/shared';
import { BookingStatusBadge } from '@/components/domain';
import { Modal } from '@/components/overlay';
import { Badge, Button, Card, cn, EmptyState, Field, Input, PageHeader, QueryState, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useCanAny } from '@/lib/auth';
import { fmtDate, humanize, useToday } from '@/lib/format';
import { useAction } from '@/lib/query';

interface Unassigned {
  bookingId: string;
  ref: string;
  guestName: string;
  lineId: string;
  categoryId: string;
  categoryName: string;
  checkIn: string;
  checkOut: string;
  status: BookingStatus;
}

interface Board {
  date: string;
  rooms: RoomBoardEntryDTO[];
  unassigned: Unassigned[];
}

const STATE_STYLE: Record<RoomBoardEntryDTO['state'], string> = {
  AVAILABLE: 'border-emerald-200 bg-emerald-50/60',
  RESERVED: 'border-indigo-200 bg-indigo-50/60',
  OCCUPIED: 'border-sky-300 bg-sky-50',
  BLOCKED: 'border-slate-300 bg-slate-100',
};

const STATE_LABEL: Record<RoomBoardEntryDTO['state'], string> = { AVAILABLE: 'Available', RESERVED: 'Reserved', OCCUPIED: 'Occupied', BLOCKED: 'Blocked' };

const HK_TONE: Record<HousekeepingStatus, 'emerald' | 'amber' | 'sky'> = { CLEAN: 'emerald', DIRTY: 'amber', INSPECTED: 'sky' };

function AssignDialog({ item, onClose }: { item: Unassigned | null; onClose: () => void }) {
  const [roomId, setRoomId] = useState('');
  const rooms = useQuery({
    queryKey: ['rooms', item?.categoryId],
    queryFn: () => api<RoomDTO[]>('/admin/rooms', { query: { categoryId: item!.categoryId, status: 'ACTIVE' } }),
    enabled: !!item,
  });
  const assign = useAction(() => api(`/admin/bookings/${item!.bookingId}/rooms/${item!.lineId}/assign`, { method: 'POST', body: { roomId, keepRate: true } }), {
    success: 'Room assigned',
    invalidate: [['board'], ['booking', item?.bookingId], ['bookings']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={`Assign a room — ${item?.guestName ?? ''}`}
      description={item ? `${item.categoryName} · ${fmtDate(item.checkIn)} → ${fmtDate(item.checkOut)}` : undefined}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!roomId} loading={assign.isPending} onClick={() => assign.mutate()}>
            Assign room
          </Button>
        </>
      }
    >
      <Field label="Room" hint="The server checks the room is free on every night of the stay.">
        <Select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">Choose a room…</option>
          {rooms.data?.map((r) => (
            <option key={r._id} value={r._id}>
              {r.number} {r.floor ? `(floor ${r.floor})` : ''}
            </option>
          ))}
        </Select>
      </Field>
    </Modal>
  );
}

export default function FrontDesk() {
  const today = useToday();
  const can = useCan();
  const canAny = useCanAny();
  const [date, setDate] = useState(today);
  const [assigning, setAssigning] = useState<Unassigned | null>(null);
  const board = useQuery({ queryKey: ['board', date], queryFn: () => api<Board>('/admin/rooms/board', { query: { date } }), refetchInterval: 60_000 });
  const housekeeping = useAction((v: { id: string; housekeeping: HousekeepingStatus }) => api(`/admin/rooms/${v.id}/housekeeping`, { method: 'PATCH', body: { housekeeping: v.housekeeping } }), {
    invalidate: [['board']],
  });
  const canHk = canAny(['rooms:manage', 'bookings:status']);

  const grouped = useMemo(() => {
    const map = new Map<string, RoomBoardEntryDTO[]>();
    for (const r of board.data?.rooms ?? []) {
      const key = r.room.categoryName ?? 'Rooms';
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    return [...map.entries()];
  }, [board.data]);

  const counts = useMemo(() => {
    const c = { AVAILABLE: 0, RESERVED: 0, OCCUPIED: 0, BLOCKED: 0 };
    board.data?.rooms.forEach((r) => (c[r.state] += 1));
    return c;
  }, [board.data]);

  return (
    <div>
      <PageHeader
        title="Front desk"
        description="Room status for the night of the selected date"
        actions={
          <div className="flex items-center gap-1">
            <Button size="icon" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-auto" aria-label="Date" />
            <Button size="icon" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">
              <ChevronRight className="h-4 w-4" />
            </Button>
            {date !== today ? (
              <Button size="sm" variant="ghost" onClick={() => setDate(today)}>
                Today
              </Button>
            ) : null}
          </div>
        }
      />
      <QueryState query={board}>
        {(data) => (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2 text-xs">
              {(Object.keys(counts) as (keyof typeof counts)[]).map((s) => (
                <span key={s} className={cn('rounded-md border px-2.5 py-1 font-medium text-slate-700', STATE_STYLE[s])}>
                  {STATE_LABEL[s]} <span className="tabular">{counts[s]}</span>
                </span>
              ))}
            </div>

            {data.unassigned.length ? (
              <Card title={`Reservations without a room (${data.unassigned.length})`} description="Sold at category level — assign a room before check-in.">
                <ul className="divide-y divide-slate-100">
                  {data.unassigned.map((u) => (
                    <li key={`${u.bookingId}-${u.lineId}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div className="text-sm">
                        <Link to={`/bookings/${u.bookingId}`} className="font-medium text-indigo-600 hover:underline">
                          {u.guestName}
                        </Link>{' '}
                        <span className="text-slate-500">
                          · {u.ref} · {u.categoryName} · {fmtDate(u.checkIn)} → {fmtDate(u.checkOut)}
                        </span>
                      </div>
                      {can('bookings:update') ? (
                        <Button size="sm" variant="subtle" onClick={() => setAssigning(u)}>
                          Assign room
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}

            {!grouped.length ? (
              <EmptyState title="No active rooms" description="Add rooms under Rooms to see them here." />
            ) : (
              grouped.map(([category, rooms]) => (
                <section key={category}>
                  <h2 className="mb-2 text-sm font-semibold text-slate-700">{category}</h2>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                    {rooms.map((entry) => (
                      <div key={entry.room._id} className={cn('flex flex-col rounded-lg border p-3', STATE_STYLE[entry.state])}>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-lg font-semibold text-slate-900 tabular">{entry.room.number}</p>
                            <p className="text-xs font-medium text-slate-600">{STATE_LABEL[entry.state]}</p>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            {entry.arrivingToday ? (
                              <Badge tone="sky">
                                <LogIn className="h-3 w-3" /> Arriving
                              </Badge>
                            ) : null}
                            {entry.departingToday ? (
                              <Badge tone="amber">
                                <LogOut className="h-3 w-3" /> Departing
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-2 min-h-[2.5rem] text-xs">
                          {entry.booking ? (
                            <Link to={`/bookings/${entry.booking._id}`} className="block hover:underline">
                              <span className="block truncate font-medium text-slate-900">{entry.booking.guestName}</span>
                              <span className="text-slate-500">
                                {fmtDate(entry.booking.checkIn)} → {fmtDate(entry.booking.checkOut)}
                              </span>
                            </Link>
                          ) : entry.block ? (
                            <span className="text-slate-600">
                              {humanize(entry.block.reason)}
                              {entry.block.note ? ` — ${entry.block.note}` : ''}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          {entry.booking ? <BookingStatusBadge status={entry.booking.status} /> : <span />}
                          {canHk ? (
                            <select
                              aria-label={`Housekeeping for room ${entry.room.number}`}
                              value={entry.room.housekeeping}
                              onChange={(e) => housekeeping.mutate({ id: entry.room._id, housekeeping: e.target.value as HousekeepingStatus })}
                              className="ml-auto h-7 max-w-full rounded border-0 bg-white/80 py-0 pl-2 pr-7 text-xs ring-1 ring-inset ring-slate-300"
                            >
                              {HOUSEKEEPING_STATUSES.map((h) => (
                                <option key={h} value={h}>
                                  {humanize(h)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <Badge tone={HK_TONE[entry.room.housekeeping]}>{humanize(entry.room.housekeeping)}</Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>
        )}
      </QueryState>
      <AssignDialog item={assigning} onClose={() => setAssigning(null)} />
    </div>
  );
}
