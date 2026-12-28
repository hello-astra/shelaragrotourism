import { useQuery } from '@tanstack/react-query';
import { Ban, Plus, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { addDays, BLOCK_REASONS, diffDays, type RoomBlockDTO, type RoomCategoryDTO, type RoomDTO } from '@hms/shared';
import { confirmAction } from '@/components/overlay';
import { Modal } from '@/components/overlay';
import { DataTable } from '@/components/table';
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Segmented, Select, Tabs, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, humanize, money, useToday } from '@/lib/format';
import { useAction } from '@/lib/query';

type Tab = 'categories' | 'rooms' | 'blocks';

function RoomDialog({ room, categories, open, onClose }: { room: RoomDTO | null; categories: RoomCategoryDTO[]; open: boolean; onClose: () => void }) {
  const [number, setNumber] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [floor, setFloor] = useState('');
  const [notes, setNotes] = useState('');
  useEffect(() => {
    if (open) {
      setNumber(room?.number ?? '');
      setCategoryId(room?.categoryId ?? categories[0]?._id ?? '');
      setFloor(room?.floor ?? '');
      setNotes(room?.notes ?? '');
    }
  }, [open, room, categories]);
  const save = useAction(
    () =>
      room
        ? api(`/admin/rooms/${room._id}`, { method: 'PATCH', body: { number: number.trim(), floor: floor.trim() || undefined, notes: notes.trim() || undefined } })
        : api('/admin/rooms', { method: 'POST', body: { number: number.trim(), categoryId, floor: floor.trim() || undefined, notes: notes.trim() || undefined, status: 'ACTIVE' } }),
    { success: room ? 'Room updated' : 'Room added to inventory', invalidate: [['rooms'], ['categories'], ['board'], ['inventory']], onSuccess: onClose },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={room ? `Edit room ${room.number}` : 'Add a room'}
      description={room ? undefined : 'A new active room adds one unit of inventory to its category from today.'}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!number.trim() || (!room && !categoryId)} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Room number" required>
          <Input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={20} />
        </Field>
        {!room ? (
          <Field label="Category" required>
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Floor">
          <Input value={floor} onChange={(e) => setFloor(e.target.value)} maxLength={20} />
        </Field>
        <Field label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function MoveDialog({ room, categories, onClose }: { room: RoomDTO | null; categories: RoomCategoryDTO[]; onClose: () => void }) {
  const [categoryId, setCategoryId] = useState('');
  useEffect(() => setCategoryId(''), [room]);
  const move = useAction(() => api(`/admin/rooms/${room!._id}/inventory`, { method: 'POST', body: { categoryId } }), {
    success: 'Room moved',
    invalidate: [['rooms'], ['categories'], ['board'], ['inventory']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={!!room}
      onClose={onClose}
      title={`Move room ${room?.number ?? ''} to another category`}
      description="Refused if the room has upcoming bookings or blocks, or if either category would become oversold."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!categoryId} loading={move.isPending} onClick={() => move.mutate()}>
            Move room
          </Button>
        </>
      }
    >
      <Field label="New category">
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Choose…</option>
          {categories
            .filter((c) => c._id !== room?.categoryId)
            .map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
        </Select>
      </Field>
    </Modal>
  );
}

function BlockDialog({ rooms, open, onClose }: { rooms: RoomDTO[]; open: boolean; onClose: () => void }) {
  const today = useToday();
  const [roomId, setRoomId] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDays(today, 1));
  const [reason, setReason] = useState<(typeof BLOCK_REASONS)[number]>('MAINTENANCE');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (open) {
      setRoomId('');
      setStartDate(today);
      setEndDate(addDays(today, 1));
      setReason('MAINTENANCE');
      setNote('');
    }
  }, [open, today]);
  const nights = diffDays(startDate, endDate);
  const create = useAction(() => api('/admin/rooms/blocks', { method: 'POST', body: { roomId, startDate, endDate, reason, note: note.trim() || undefined } }), {
    success: 'Room blocked',
    invalidate: [['blocks'], ['board'], ['inventory']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Block a room"
      description="Takes the room out of sale for the nights selected. Refused if the room is already allocated to a booking."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!roomId || nights < 1} loading={create.isPending} onClick={() => create.mutate()}>
            Block room
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Room" required className="sm:col-span-2">
          <Select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">Choose a room…</option>
            {rooms
              .filter((r) => r.status === 'ACTIVE')
              .map((r) => (
                <option key={r._id} value={r._id}>
                  {r.number} — {r.categoryName}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="First night blocked">
          <Input type="date" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} />
        </Field>
        <Field label="Available again from" hint="End date is exclusive (like a check-out date)">
          <Input type="date" value={endDate} min={addDays(startDate, 1)} onChange={(e) => e.target.value && setEndDate(e.target.value)} />
        </Field>
        <Field label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value as (typeof BLOCK_REASONS)[number])}>
            {BLOCK_REASONS.map((r) => (
              <option key={r} value={r}>
                {humanize(r)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <p className="mt-3 text-sm text-slate-600">{nights >= 1 ? `${nights} night${nights > 1 ? 's' : ''} blocked` : 'Choose an end date after the start date'}</p>
    </Modal>
  );
}

export default function Rooms() {
  const can = useCan();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'categories';
  const [roomDialog, setRoomDialog] = useState<{ room: RoomDTO | null } | null>(null);
  const [moving, setMoving] = useState<RoomDTO | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockStatus, setBlockStatus] = useState<'ACTIVE' | 'RELEASED'>('ACTIVE');
  const manage = can('rooms:manage');

  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<RoomCategoryDTO[]>('/admin/rooms/categories') });
  const rooms = useQuery({ queryKey: ['rooms', 'all'], queryFn: () => api<RoomDTO[]>('/admin/rooms') });
  const blocks = useQuery({ queryKey: ['blocks', blockStatus], queryFn: () => api<RoomBlockDTO[]>('/admin/rooms/blocks', { query: { status: blockStatus } }), enabled: tab === 'blocks' });

  const invalidate = [['rooms'], ['categories'], ['board'], ['inventory'], ['blocks']];
  const deleteCategory = useAction((id: string) => api(`/admin/rooms/categories/${id}`, { method: 'DELETE' }), { success: 'Category deleted', invalidate });
  const roomStatus = useAction((v: { id: string; status: 'ACTIVE' | 'INACTIVE' }) => api(`/admin/rooms/${v.id}/inventory`, { method: 'POST', body: { status: v.status } }), {
    success: (_d, v) => (v.status === 'ACTIVE' ? 'Room back in service' : 'Room taken out of service'),
    invalidate,
  });
  const deleteRoom = useAction((id: string) => api(`/admin/rooms/${id}`, { method: 'DELETE' }), { success: 'Room deleted', invalidate });
  const release = useAction((id: string) => api(`/admin/rooms/blocks/${id}/release`, { method: 'POST' }), { success: 'Block released', invalidate });

  return (
    <div>
      <PageHeader
        title="Rooms"
        description="Room categories (what guests book), physical rooms (what you allocate) and blocks"
        actions={
          manage ? (
            tab === 'categories' ? (
              <Link to="/rooms/categories/new">
                <Button variant="primary" icon={Plus}>
                  New category
                </Button>
              </Link>
            ) : tab === 'rooms' ? (
              <Button variant="primary" icon={Plus} onClick={() => setRoomDialog({ room: null })} disabled={!categories.data?.length}>
                Add room
              </Button>
            ) : (
              <Button variant="primary" icon={Ban} onClick={() => setBlockOpen(true)}>
                Block a room
              </Button>
            )
          ) : null
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={[
          { value: 'categories', label: 'Categories', count: categories.data?.length },
          { value: 'rooms', label: 'Rooms', count: rooms.data?.length },
          { value: 'blocks', label: 'Blocks' },
        ]}
      />

      {tab === 'categories' ? (
        <Card bodyClassName="p-0">
          <DataTable
            rows={categories.data}
            loading={categories.isPending}
            error={categories.isError ? categories.error : undefined}
            onRetry={() => void categories.refetch()}
            rowKey={(c) => c._id}
            onRowClick={manage ? (c) => navigate(`/rooms/categories/${c._id}`) : undefined}
            empty={{ title: 'No room categories yet', description: 'Create a category (room type) first, then add rooms to it.' }}
            columns={[
              {
                key: 'name',
                header: 'Category',
                cell: (c) => (
                  <div className="flex items-center gap-3">
                    {c.images[0] ? <img src={c.images[0].url} alt="" className="h-10 w-14 rounded object-cover" loading="lazy" /> : <div className="h-10 w-14 rounded bg-slate-100" />}
                    <div>
                      <p className="flex items-center gap-1 font-medium text-slate-900">
                        {c.name} {c.featured ? <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-label="Featured" /> : null}
                      </p>
                      <p className="text-xs text-slate-500">/{c.slug}</p>
                    </div>
                  </div>
                ),
              },
              { key: 'rooms', header: 'Rooms', align: 'right', cell: (c) => (c.isActive && !c.activeRoomCount ? <Badge tone="amber">No rooms in service: guests can’t book</Badge> : <span className="tabular">{c.activeRoomCount ?? 0} active / {c.roomCount ?? 0}</span>) },
              { key: 'occ', header: 'Occupancy', cell: (c) => `Base ${c.baseOccupancy} · max ${c.maxOccupancy} (${c.maxAdults}A, ${c.maxChildren}C)` },
              { key: 'price', header: 'Weekday / weekend', align: 'right', cell: (c) => <span className="tabular">{money(c.basePrice)} / {c.weekendPrice != null ? money(c.weekendPrice) : '—'}</span> },
              { key: 'status', header: 'Website', cell: (c) => (c.isActive ? <Badge tone="emerald">Bookable</Badge> : <Badge>Hidden</Badge>) },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (c) =>
                  manage ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (await confirmAction({ title: `Delete ${c.name}?`, message: 'Only categories without rooms or bookings can be deleted. Otherwise hide it from the website instead.', tone: 'danger', confirmLabel: 'Delete' }))
                          deleteCategory.mutate(c._id);
                      }}
                    >
                      Delete
                    </Button>
                  ) : null,
              },
            ]}
          />
        </Card>
      ) : null}

      {tab === 'rooms' ? (
        <Card bodyClassName="p-0">
          <DataTable
            rows={rooms.data}
            loading={rooms.isPending}
            error={rooms.isError ? rooms.error : undefined}
            onRetry={() => void rooms.refetch()}
            rowKey={(r) => r._id}
            empty={{ title: 'No rooms yet', description: 'Add the physical rooms of each category.' }}
            rowClassName={(r) => (r.status === 'INACTIVE' ? 'opacity-60' : undefined)}
            columns={[
              { key: 'num', header: 'Room', cell: (r) => <span className="font-semibold tabular text-slate-900">{r.number}</span> },
              { key: 'cat', header: 'Category', cell: (r) => r.categoryName ?? '—' },
              { key: 'floor', header: 'Floor', cell: (r) => r.floor ?? '—' },
              { key: 'status', header: 'Status', cell: (r) => (r.status === 'ACTIVE' ? <Badge tone="emerald">In service</Badge> : <Badge>Out of service</Badge>) },
              { key: 'hk', header: 'Housekeeping', cell: (r) => <Badge tone={r.housekeeping === 'DIRTY' ? 'amber' : r.housekeeping === 'INSPECTED' ? 'sky' : 'emerald'}>{humanize(r.housekeeping)}</Badge> },
              { key: 'notes', header: 'Notes', cell: (r) => <span className="text-xs text-slate-500">{r.notes ?? ''}</span> },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (r) =>
                  manage ? (
                    <span className="inline-flex flex-wrap justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setRoomDialog({ room: r })}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setMoving(r)}>
                        Move
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          const next = r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
                          if (
                            await confirmAction({
                              title: next === 'INACTIVE' ? `Take room ${r.number} out of service?` : `Put room ${r.number} back in service?`,
                              message:
                                next === 'INACTIVE'
                                  ? 'Its category loses one unit of inventory from today. Refused if the room has upcoming bookings or the category would be oversold. For short periods, use a block instead.'
                                  : 'Its category gains one unit of inventory from today.',
                              confirmLabel: next === 'INACTIVE' ? 'Take out of service' : 'Put in service',
                              tone: next === 'INACTIVE' ? 'danger' : 'primary',
                            })
                          )
                            roomStatus.mutate({ id: r._id, status: next });
                        }}
                      >
                        {r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600"
                        onClick={async () => {
                          if (await confirmAction({ title: `Delete room ${r.number}?`, message: 'Only rooms that were never used can be deleted; otherwise deactivate it.', tone: 'danger', confirmLabel: 'Delete' }))
                            deleteRoom.mutate(r._id);
                        }}
                      >
                        Delete
                      </Button>
                    </span>
                  ) : null,
              },
            ]}
          />
        </Card>
      ) : null}

      {tab === 'blocks' ? (
        <Card
          bodyClassName="p-0"
          actions={
            <Segmented
              value={blockStatus}
              onChange={setBlockStatus}
              options={[
                { value: 'ACTIVE', label: 'Active' },
                { value: 'RELEASED', label: 'Released' },
              ]}
            />
          }
          title="Room blocks"
        >
          <DataTable
            rows={blocks.data}
            loading={blocks.isPending}
            error={blocks.isError ? blocks.error : undefined}
            onRetry={() => void blocks.refetch()}
            rowKey={(b) => b._id}
            empty={{ title: blockStatus === 'ACTIVE' ? 'No active blocks' : 'No released blocks' }}
            columns={[
              { key: 'room', header: 'Room', cell: (b) => <span className="font-semibold tabular">{b.roomNumber}</span> },
              { key: 'dates', header: 'Nights', cell: (b) => `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)} (${diffDays(b.startDate, b.endDate)})` },
              { key: 'reason', header: 'Reason', cell: (b) => humanize(b.reason) },
              { key: 'note', header: 'Note', cell: (b) => <span className="text-slate-500">{b.note ?? ''}</span> },
              { key: 'by', header: 'By', cell: (b) => <span className="text-xs text-slate-500">{b.createdBy?.name ?? '—'}</span> },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                align: 'right',
                cell: (b) =>
                  manage && b.status === 'ACTIVE' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        if (await confirmAction({ title: `Release the block on room ${b.roomNumber}?`, message: 'Future nights go back on sale; past nights stay recorded as blocked.', confirmLabel: 'Release' }))
                          release.mutate(b._id);
                      }}
                    >
                      Release
                    </Button>
                  ) : null,
              },
            ]}
          />
          {!manage ? (
            <Notice tone="gray" className="m-3">
              You can view blocks; managing them needs the rooms:manage permission.
            </Notice>
          ) : null}
        </Card>
      ) : null}

      <RoomDialog room={roomDialog?.room ?? null} categories={categories.data ?? []} open={!!roomDialog} onClose={() => setRoomDialog(null)} />
      <MoveDialog room={moving} categories={categories.data ?? []} onClose={() => setMoving(null)} />
      <BlockDialog rooms={rooms.data ?? []} open={blockOpen} onClose={() => setBlockOpen(false)} />
    </div>
  );
}
