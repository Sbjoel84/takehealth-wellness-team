/** Weekday of a Lagos calendar day string, 1 Monday to 7 Sunday. */
export const weekdayOf = (day: string) => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** How many days from `from` to `to` (both included) fall on a given weekday. */
export function countWeekday(from: string, to: string, weekday: number): number {
  if (from > to) return 0;
  const start = new Date(`${from}T12:00:00Z`).getTime();
  const days = Math.round((new Date(`${to}T12:00:00Z`).getTime() - start) / 86_400_000) + 1;
  let n = 0;
  for (let i = 0; i < days; i++) if (weekdayOf(new Date(start + i * 86_400_000).toISOString().slice(0, 10)) === weekday) n++;
  return n;
}

export const maxDay = (a: string, b: string) => (a > b ? a : b);
export const minDay = (a: string, b: string) => (a < b ? a : b);
export const addDay = (day: string, n: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

/**
 * How much of what a trainer scheduled was actually done. Scheduled sessions are counted for each
 * exercise on each matching weekday inside the window and the program's own dates.
 */
export function scheduledCount(
  items: { dayOfWeek: number; programStart: string; programEnd: string | null }[],
  windowFrom: string,
  windowTo: string,
): number {
  return items.reduce((t, it) => t + countWeekday(maxDay(windowFrom, it.programStart), minDay(windowTo, it.programEnd ?? windowTo), it.dayOfWeek), 0);
}
