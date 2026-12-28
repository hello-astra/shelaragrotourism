import { addDays, eachDate, eachNight, roundToRupee, type AvailabilityCategoryDTO, type AvailabilityResponseDTO, type DateOnly, type SalesChannel } from '@hms/shared';
import { badRequest } from '@/core/errors';
import { loadPricingContext, occupancyError, priceLine, resolveNightlyRate, validateStay } from '@/modules/pricing/pricing.service';
import { RoomCategory, type RoomCategoryDoc } from '@/modules/rooms/rooms.models';
import { getSettings } from '@/modules/settings/settings.service';
import { availableOf, readInventory, stayRestrictions } from './inventory.service';

export interface AvailabilityQuery {
  checkIn: DateOnly;
  checkOut: DateOnly;
  adults: number;
  children: number;
  rooms: number;
  channel: SalesChannel;
  categoryId?: string;
  minPrice?: number;
  maxPrice?: number;
  /** Staff searches include inactive categories and ignore website-only restrictions for `bookable`. */
  staff?: boolean;
}

function publicCategory(c: RoomCategoryDoc): AvailabilityCategoryDTO['category'] {
  return {
    _id: String(c._id),
    name: c.name,
    slug: c.slug,
    shortDescription: c.shortDescription,
    images: c.images.map((i) => ({ url: i.url, alt: i.alt })),
    amenities: c.amenities,
    bedType: c.bedType,
    sizeSqft: c.sizeSqft,
    view: c.view,
    baseOccupancy: c.baseOccupancy,
    maxAdults: c.maxAdults,
    maxChildren: c.maxChildren,
    maxOccupancy: c.maxOccupancy,
  };
}

export async function searchAvailability(q: AvailabilityQuery): Promise<AvailabilityResponseDTO> {
  const settings = await getSettings();
  const nightsCount = validateStay(q.checkIn, q.checkOut, settings.booking.maxNights);
  if (q.rooms < 1) throw badRequest('INVALID_ROOMS', 'At least one room is required');
  if (q.adults < q.rooms) throw badRequest('INVALID_GUESTS', 'Each room needs at least one adult');
  const filter: Record<string, unknown> = q.staff ? {} : { isActive: true };
  if (q.categoryId) filter._id = q.categoryId;
  const categories = (await RoomCategory.find(filter).sort({ sortOrder: 1, name: 1 }).lean()) as RoomCategoryDoc[];
  const ids = categories.map((c) => String(c._id));
  const nights = eachNight(q.checkIn, q.checkOut);
  const [inventory, ctx] = await Promise.all([
    readInventory(ids, q.checkIn, addDays(q.checkOut, 1)),
    loadPricingContext({ categoryIds: ids, checkIn: q.checkIn, checkOut: q.checkOut, channel: q.channel, settings }),
  ]);

  const adultsPerRoom = Math.ceil(q.adults / q.rooms);
  const childrenPerRoom = Math.ceil(q.children / q.rooms);

  const results: AvailabilityCategoryDTO[] = categories.map((category) => {
    const days = inventory.get(String(category._id))!;
    const nightly = nights.map((date) => ({
      date,
      available: availableOf(days.get(date)!),
      rate: resolveNightlyRate(category, date, ctx).rate,
    }));
    const available = Math.min(...nightly.map((n) => n.available));
    const restrictions = stayRestrictions(days, q.checkIn, q.checkOut);
    if (occupancyError(category, adultsPerRoom, childrenPerRoom)) restrictions.push('OCCUPANCY');
    if (available === 0) restrictions.push('SOLD_OUT');
    // Nothing to sell because the category has no rooms in service, rather than because they are taken.
    if (nights.every((date) => days.get(date)!.totalRooms === 0)) restrictions.push('NO_ROOMS');
    else if (available < q.rooms) restrictions.push(`ONLY_${available}_LEFT`);
    const priced = priceLine(category, nights, adultsPerRoom, childrenPerRoom, ctx);
    // "Only n left" and per-room occupancy are informational: guests may mix categories
    // across rooms, and the hold re-checks real capacity and occupancy per room.
    // Website: stay restrictions also block. Staff may override restrictions.
    const hard = (r: string) => r === 'SOLD_OUT' || (!q.staff && !r.startsWith('ONLY_') && r !== 'OCCUPANCY');
    return {
      category: publicCategory(category),
      available,
      bookable: !restrictions.some(hard),
      restrictions,
      nightly,
      stayTotal: priced.lineTotal,
      averageNightly: roundToRupee(priced.lineTotal / nightsCount),
    };
  });

  const filtered = results.filter(
    (r) => (q.minPrice == null || r.averageNightly >= q.minPrice) && (q.maxPrice == null || r.averageNightly <= q.maxPrice),
  );
  filtered.sort((a, b) => Number(b.bookable) - Number(a.bookable));
  return { checkIn: q.checkIn, checkOut: q.checkOut, nights: nightsCount, adults: q.adults, children: q.children, rooms: q.rooms, categories: filtered };
}

/** Per-date availability and price for one category (room detail calendar). */
export async function availabilityCalendar(categoryId: string, from: DateOnly, to: DateOnly, channel: SalesChannel) {
  const dates = eachDate(from, to);
  if (dates.length > 120) throw badRequest('RANGE_TOO_LONG', 'Calendar range is limited to 120 days');
  const category = (await RoomCategory.findById(categoryId).lean()) as RoomCategoryDoc | null;
  if (!category) throw badRequest('INVALID_CATEGORY', 'Unknown room category');
  const toExclusive = addDays(to, 1);
  const [inventory, ctx] = await Promise.all([
    readInventory([categoryId], from, toExclusive),
    loadPricingContext({ categoryIds: [categoryId], checkIn: from, checkOut: toExclusive, channel }),
  ]);
  const days = inventory.get(categoryId)!;
  return dates.map((date) => {
    const d = days.get(date)!;
    return {
      date,
      available: availableOf(d),
      /** False when the category has no rooms in service that night: not on sale yet, rather than full. */
      onSale: d.totalRooms > 0,
      rate: resolveNightlyRate(category, date, ctx).rate,
      stopSell: d.stopSell,
      closedToArrival: d.closedToArrival,
      minStay: d.minStay ?? null,
    };
  });
}

/** Category × date grid for the admin inventory calendar (with resolved rates per channel). */
export async function inventoryGrid(from: DateOnly, to: DateOnly, channel: SalesChannel = 'WEBSITE') {
  const dates = eachDate(from, to);
  if (dates.length > 62) throw badRequest('RANGE_TOO_LONG', 'The grid is limited to 62 days');
  const categories = (await RoomCategory.find({}).sort({ sortOrder: 1, name: 1 }).lean()) as RoomCategoryDoc[];
  const ids = categories.map((c) => String(c._id));
  const toExclusive = addDays(to, 1);
  const [inventory, ctx] = await Promise.all([
    readInventory(ids, from, toExclusive),
    loadPricingContext({ categoryIds: ids, checkIn: from, checkOut: toExclusive, channel }),
  ]);
  return {
    from,
    to,
    channel,
    dates,
    categories: categories.map((category) => {
      const days = inventory.get(String(category._id))!;
      return {
        _id: String(category._id),
        name: category.name,
        isActive: category.isActive,
        days: dates.map((date) => {
          const d = days.get(date)!;
          const { rate, ruleIds } = resolveNightlyRate(category, date, ctx);
          return {
            date,
            totalRooms: d.totalRooms,
            booked: d.booked,
            held: d.held,
            blocked: d.blocked,
            available: availableOf(d),
            stopSell: d.stopSell,
            closedToArrival: d.closedToArrival,
            closedToDeparture: d.closedToDeparture,
            minStay: d.minStay ?? null,
            maxStay: d.maxStay ?? null,
            rate,
            ruleIds,
          };
        }),
      };
    }),
  };
}
