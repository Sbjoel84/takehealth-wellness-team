/** Opening hours and bookable times. Facilities are in Nigeria: always UTC+1, no daylight saving. */

export interface OpenPeriod {
  /** 0 is Sunday. */
  day: number;
  open: string;
  close: string;
}

const LAGOS_MS = 60 * 60 * 1000;
const MINUTE = 60_000;

const minutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h! * 60 + m!;
};

/** The calendar day and minute of the day in Lagos at this moment. */
export function lagos(at: Date) {
  const local = new Date(at.getTime() + LAGOS_MS);
  return {
    date: local.toISOString().slice(0, 10),
    day: local.getUTCDay(),
    minute: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

export const dayStart = (date: string) => new Date(`${date}T00:00:00+01:00`);
const weekday = (date: string) => new Date(`${date}T12:00:00+01:00`).getUTCDay();

export function isOpen(hours: OpenPeriod[], at: Date): boolean {
  const now = lagos(at);
  return hours.some((h) => h.day === now.day && minutes(h.open) <= now.minute && now.minute < minutes(h.close));
}

export const opensOn = (hours: OpenPeriod[], date: string) =>
  hours.some((h) => h.day === weekday(date));

interface Busy {
  scheduledAt: Date;
  duration: number | null;
}

/** Start times on a day that still have room. */
export function freeSlots(input: {
  hours: OpenPeriod[];
  date: string;
  slotMinutes: number;
  duration: number;
  capacity: number;
  busy: Busy[];
  now: Date;
}): Date[] {
  const { hours, date, slotMinutes, duration, capacity, busy, now } = input;
  const base = dayStart(date).getTime();
  const slots = new Set<number>();
  for (const h of hours.filter((p) => p.day === weekday(date))) {
    for (let m = minutes(h.open); m + duration <= minutes(h.close); m += slotMinutes) {
      const start = base + m * MINUTE;
      const end = start + duration * MINUTE;
      if (start <= now.getTime()) continue;
      const taken = busy.filter((b) => {
        const from = b.scheduledAt.getTime();
        return from < end && from + (b.duration ?? slotMinutes) * MINUTE > start;
      }).length;
      if (taken < capacity) slots.add(start);
    }
  }
  return [...slots].sort((a, b) => a - b).map((t) => new Date(t));
}

/** Kilometres between two points, along the ground. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
