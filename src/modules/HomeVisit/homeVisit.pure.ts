// Khushbuwaala at Home (2026-12-05): a customer inside Dhaka city books a visit, our person brings testers
// and stock, the customer smells and buys on the spot. No advance payment: the shop calls to confirm, and
// the visit fee (if any) is paid together with the purchase. Settings, booking checks, free slots and status
// moves; no network, no database (tested in tests/homeVisit.test.ts).
import { z } from 'zod';
import { toLocalBdMobile } from '../../utils/bdPhone';

export type HomeVisitSettings = {
  /** open to everyone; off = only with the consultant's preview key */
  live: boolean;
  name: string;
  /** the same in Bangla script, for Bangla pages */
  nameBn: string;
  /** the normal price of a visit */
  regularFee: number;
  /** what a visit costs now (0 = free, e.g. during launch) */
  fee: number;
  /** shown next to the fee, e.g. "Free during launch" */
  feeNote: string;
  feeNoteBn: string;
  /** time windows, "HH:MM-HH:MM" (Dhaka time) */
  slots: string[];
  /** how many days ahead a visit can be booked */
  daysAhead: number;
  /** a slot must start at least this many hours from now */
  minNoticeHours: number;
  /** visits one slot can take (one fragrance expert = 1) */
  maxPerSlot: number;
  /** most products a customer can ask to try */
  maxTryItems: number;
  /** days with no visits, 0 = Sunday .. 6 = Saturday */
  offDays: number[];
  /** Dhaka city areas we go to */
  areas: string[];
};

/** Last in the list: a place inside the city that is not named above (the address says where). */
export const OTHER_AREA = 'Other area in Dhaka city';

export const DHAKA_AREAS = [
  'Adabor', 'Aftabnagar', 'Agargaon', 'Airport', 'Arambagh', 'Azimpur', 'Badda', 'Bakshibazar', 'Banani', 'Banani DOHS',
  'Banasree', 'Bangshal', 'Baridhara', 'Baridhara DOHS', 'Basabo', 'Bashundhara R/A', 'Beribadh', 'Bhatara', 'Cantonment', 'Chawkbazar',
  'Dakshinkhan', 'Demra', 'Dhanmondi', 'Dholaipar', 'Elephant Road', 'Eskaton', 'Farmgate', 'Gabtoli', 'Gendaria', 'Goran',
  'Green Road', 'Gulshan', 'Hatirjheel', 'Hatirpool', 'Hazaribagh', 'Jatrabari', 'Jigatola', 'Kafrul', 'Kakrail', 'Kalabagan',
  'Kallyanpur', 'Kamalapur', 'Kamrangirchar', 'Karwan Bazar', 'Kathalbagan', 'Kawla', 'Kazipara', 'Khilgaon', 'Khilkhet', 'Kotwali',
  'Kuril', 'Lalbagh', 'Lalmatia', 'Malibagh', 'Matuail', 'Merul Badda', 'Mirpur', 'Mirpur DOHS', 'Moghbazar', 'Mohakhali',
  'Mohakhali DOHS', 'Mohammadpur', 'Motijheel', 'Mugda', 'Nadda', 'New Market', 'Niketan', 'Nikunja', 'Notun Bazar', 'Old Dhaka',
  'Pallabi', 'Paltan', 'Panthapath', 'Ramna', 'Rampura', 'Rayer Bazar', 'Sabujbagh', 'Sayedabad', 'Science Lab', 'Segunbagicha',
  'Shahbagh', 'Shahjadpur', 'Shahjahanpur', 'Shantinagar', 'Sher-e-Bangla Nagar', 'Shewrapara', 'Shyamoli', 'Shyampur', 'Sutrapur', 'Tejgaon',
  'Turag', 'Uttara', 'Uttarkhan', 'Vatara', 'Wari',
  OTHER_AREA,
];

export const DEFAULT_HOME_SETTINGS: HomeVisitSettings = {
  live: false,
  name: 'Khushbuwaala at Home',
  nameBn: 'খুশবুওয়ালা অ্যাট হোম',
  regularFee: 200,
  fee: 0,
  feeNote: 'Free during launch',
  feeNoteBn: 'লঞ্চ অফারে ফ্রি',
  slots: ['11:00-13:00', '13:00-15:00', '15:00-17:00', '17:00-19:00', '19:00-21:00'],
  daysAhead: 7,
  minNoticeHours: 3,
  maxPerSlot: 1,
  maxTryItems: 8,
  offDays: [],
  areas: DHAKA_AREAS,
};

const SLOT = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;
const int = (v: unknown, min: number, max: number, d: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : d);

export const cleanHomeSettings = (raw: unknown): HomeVisitSettings => {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_HOME_SETTINGS;
  const slots = Array.isArray(r.slots) ? r.slots.filter((s): s is string => typeof s === 'string' && SLOT.test(s) && s.slice(0, 5) < s.slice(6)) : [];
  const areas = Array.isArray(r.areas) ? r.areas.filter((s): s is string => typeof s === 'string' && s.trim().length > 1).map((s) => s.trim().slice(0, 40)) : [];
  return {
    live: r.live === true,
    name: typeof r.name === 'string' && r.name.trim().length >= 2 ? r.name.trim().slice(0, 60) : d.name,
    nameBn: typeof r.nameBn === 'string' && r.nameBn.trim().length >= 2 ? r.nameBn.trim().slice(0, 60) : d.nameBn,
    regularFee: int(r.regularFee, 0, 5000, d.regularFee),
    fee: int(r.fee, 0, 5000, d.fee),
    feeNote: typeof r.feeNote === 'string' ? r.feeNote.trim().slice(0, 80) : d.feeNote,
    feeNoteBn: typeof r.feeNoteBn === 'string' ? r.feeNoteBn.trim().slice(0, 80) : d.feeNoteBn,
    slots: slots.length ? [...new Set(slots)].sort() : d.slots,
    daysAhead: int(r.daysAhead, 1, 30, d.daysAhead),
    minNoticeHours: int(r.minNoticeHours, 0, 72, d.minNoticeHours),
    maxPerSlot: int(r.maxPerSlot, 1, 20, d.maxPerSlot),
    maxTryItems: int(r.maxTryItems, 1, 30, d.maxTryItems),
    offDays: Array.isArray(r.offDays) ? [...new Set(r.offDays.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))] : d.offDays,
    areas: areas.length ? [...new Set(areas)] : d.areas,
  };
};

export const homeSettingsPatch = z
  .object({
    live: z.boolean(),
    name: z.string().trim().min(2).max(60),
    nameBn: z.string().trim().min(2).max(60),
    regularFee: z.number().int().min(0).max(5000),
    fee: z.number().int().min(0).max(5000),
    feeNote: z.string().trim().max(80),
    feeNoteBn: z.string().trim().max(80),
    slots: z.array(z.string().regex(SLOT, 'a time window like 15:00-17:00')).min(1).max(12),
    daysAhead: z.number().int().min(1).max(30),
    minNoticeHours: z.number().int().min(0).max(72),
    maxPerSlot: z.number().int().min(1).max(20),
    maxTryItems: z.number().int().min(1).max(30),
    offDays: z.array(z.number().int().min(0).max(6)).max(6),
    areas: z.array(z.string().trim().min(2).max(40)).min(1).max(200),
  })
  .partial()
  .strict();

// ---------------------------------------------------------------- dates and slots (Dhaka = UTC+6)

const DHAKA_MS = 6 * 3600_000;
export const dhakaDate = (d: Date) => new Date(d.getTime() + DHAKA_MS).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
/** The moment a slot starts, for a Dhaka date. */
export const slotStart = (ymd: string, slot: string) => new Date(Date.parse(`${ymd}T${slot.slice(0, 5)}:00Z`) - DHAKA_MS);

export const ACTIVE = ['REQUESTED', 'CONFIRMED', 'ON_THE_WAY'] as const;

/**
 * Bookable days and slots from today. `taken` counts active visits by "date|slot". A slot is open when it
 * starts after the notice time, the day is not an off day and the slot is not full.
 */
export const openSlots = (s: HomeVisitSettings, now: Date, taken: Map<string, number>) => {
  const today = dhakaDate(now);
  const earliest = now.getTime() + s.minNoticeHours * 3600_000;
  const days: { date: string; weekday: number; slots: { slot: string; open: boolean }[] }[] = [];
  for (let i = 0; i <= s.daysAhead; i++) {
    const date = addDays(today, i);
    const wd = weekday(date);
    if (s.offDays.includes(wd)) continue;
    const slots = s.slots.map((slot) => ({
      slot,
      open: slotStart(date, slot).getTime() >= earliest && (taken.get(`${date}|${slot}`) ?? 0) < s.maxPerSlot,
    }));
    if (slots.some((x) => x.open)) days.push({ date, weekday: wd, slots });
  }
  return days;
};

// ---------------------------------------------------------------- booking

export const bookingInput = z
  .object({
    name: z.string().trim().min(2, 'Write your name').max(60),
    phone: z.string().trim().min(10, 'Write your mobile number').max(20),
    area: z.string().trim().min(2, 'Pick your area').max(40),
    address: z.string().trim().min(6, 'Write your full address').max(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a day'),
    slot: z.string().regex(SLOT, 'Pick a time'),
    tryItems: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
    surprise: z.boolean().default(true),
    note: z.string().trim().max(300).optional(),
    lang: z.enum(['en', 'bn']).default('en'),
    visitorId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
    chatId: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
  })
  .strict();
export type BookingInput = z.infer<typeof bookingInput>;

/** Problems with a booking against the settings and the free slots, in plain words (empty = fine). */
export const bookingProblems = (b: BookingInput, s: HomeVisitSettings, days: ReturnType<typeof openSlots>) => {
  const bn = b.lang === 'bn';
  const problems: string[] = [];
  if (!toLocalBdMobile(b.phone)) problems.push(bn ? 'সঠিক ১১ সংখ্যার মোবাইল নম্বর লিখুন (01XXXXXXXXX)।' : 'Please write a valid 11-digit mobile number (01XXXXXXXXX).');
  if (!s.areas.includes(b.area)) problems.push(bn ? 'এই এলাকায় এখনো যাই না। তালিকা থেকে এলাকা বেছে নিন।' : 'We do not visit that area yet. Pick an area from the list.');
  const day = days.find((d) => d.date === b.date);
  const slot = day?.slots.find((x) => x.slot === b.slot);
  if (!slot || !slot.open) problems.push(bn ? 'এই সময়টা আর খালি নেই। অন্য একটা সময় বেছে নিন।' : 'That time is not free any more. Please pick another time.');
  if (b.tryItems.length > s.maxTryItems)
    problems.push(bn ? `সর্বোচ্চ ${s.maxTryItems}টা সুগন্ধি বাছতে পারবেন; আমাদের সুগন্ধি বিশেষজ্ঞ এমনিতেই আরও কিছু নিয়ে আসবেন।` : `You can ask for up to ${s.maxTryItems} scents; our fragrance expert brings more to try anyway.`);
  if (b.tryItems.length === 0 && !b.surprise) problems.push(bn ? 'কয়েকটা সুগন্ধি বাছুন, অথবা আমাদের সুগন্ধি বিশেষজ্ঞকে বাছাই করে আনতে দিন।' : 'Pick a few scents to try, or let our fragrance expert bring a selection.');
  return problems;
};

// ---------------------------------------------------------------- status

export const STATUSES = ['REQUESTED', 'CONFIRMED', 'ON_THE_WAY', 'DONE', 'CANCELED', 'NO_SHOW'] as const;
export type VisitStatus = (typeof STATUSES)[number];

const MOVES: Record<VisitStatus, VisitStatus[]> = {
  REQUESTED: ['CONFIRMED', 'CANCELED', 'NO_SHOW'],
  CONFIRMED: ['ON_THE_WAY', 'DONE', 'CANCELED', 'NO_SHOW', 'REQUESTED'],
  ON_THE_WAY: ['DONE', 'NO_SHOW', 'CANCELED', 'CONFIRMED'],
  // a finished visit can be reopened if it was marked by mistake
  DONE: ['CONFIRMED'],
  CANCELED: ['REQUESTED', 'CONFIRMED'],
  NO_SHOW: ['CONFIRMED'],
};
export const canMove = (from: string, to: string) => from === to || ((STATUSES as readonly string[]).includes(from) && MOVES[from as VisitStatus].includes(to as VisitStatus));

export const visitPatch = z
  .object({
    status: z.enum(STATUSES),
    staffName: z.string().trim().max(60),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot: z.string().regex(SLOT),
    adminNote: z.string().trim().max(1000),
    feeCharged: z.number().int().min(0).max(5000),
    orderInvoice: z.string().trim().max(30),
    result: z.enum(['SOLD', 'NOT_SOLD']),
  })
  .partial()
  .strict();
