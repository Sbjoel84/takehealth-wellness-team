/** Pure figures worked out from attendance and check-ins, so they can be tested without a database. */

const DAY = 86_400_000;
const dayNumber = (stamp: string) => Math.floor(Date.parse(`${stamp}T00:00:00Z`) / DAY);
/** Lagos is UTC+1 all year. */
export const lagosShift = (at: Date) => new Date(at.getTime() + 3_600_000);
export const lagosStamp = (at: Date) => lagosShift(at).toISOString().slice(0, 10);

/** Consecutive days with a visit, ending today or yesterday (today may not be over yet). */
export function currentStreak(days: string[], today: string): number {
  const seen = new Set(days.map(dayNumber));
  let d = dayNumber(today);
  if (!seen.has(d)) d -= 1;
  let n = 0;
  while (seen.has(d)) { n++; d--; }
  return n;
}

export function longestStreak(days: string[]): number {
  const sorted = [...new Set(days.map(dayNumber))].sort((a, b) => a - b);
  let best = 0, run = 0;
  sorted.forEach((d, i) => { run = i && d === sorted[i - 1] + 1 ? run + 1 : 1; best = Math.max(best, run); });
  return best;
}

export interface Achievement { code: string; title: string; description: string; earned: boolean }

/** Every badge is counted from real records; nothing is awarded by hand. */
export function achievements(input: { visitDays: string[]; weights: number[]; targetWeightKg: number | null }): Achievement[] {
  const visits = new Set(input.visitDays).size;
  const streak = longestStreak(input.visitDays);
  const { weights, targetWeightKg: target } = input; // oldest first
  const first = weights[0], last = weights[weights.length - 1];
  const reached = target != null && weights.length >= 2 && (first > target ? last <= target : first < target ? last >= target : false);
  const make = (code: string, title: string, description: string, earned: boolean) => ({ code, title, description, earned });
  return [
    make("FIRST_VISIT", "First visit", "Clocked in for the first time", visits >= 1),
    make("VISITS_10", "Ten visits", "Came on 10 different days", visits >= 10),
    make("VISITS_50", "Fifty visits", "Came on 50 different days", visits >= 50),
    make("VISITS_100", "Century", "Came on 100 different days", visits >= 100),
    make("STREAK_3", "Three in a row", "Three days running", streak >= 3),
    make("STREAK_7", "Week streak", "Seven days running", streak >= 7),
    make("TARGET_WEIGHT", "Target reached", "Reached your target weight", reached),
  ];
}

/** Check-ins by Lagos weekday (0 = Monday) and hour. */
export function heatmap(times: Date[]): number[][] {
  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const t of times) {
    const l = lagosShift(t);
    grid[(l.getUTCDay() + 6) % 7][l.getUTCHours()]++;
  }
  return grid;
}

export function hourly(times: Date[]): number[] {
  const out = Array<number>(24).fill(0);
  for (const t of times) out[lagosShift(t).getUTCHours()]++;
  return out;
}
