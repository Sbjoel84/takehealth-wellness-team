const ZONE = "Africa/Lagos";

/** The Lagos wall-clock time of a moment, as minutes since midnight and a date. */
export function lagosParts(at: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Minutes after the shift start (like "08:00"), or 0 when on time or early. Worked out on the server. */
export function minutesLate(clockIn: Date, shiftStart: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(shiftStart);
  if (!match) return 0;
  return Math.max(0, lagosParts(clockIn).minutes - (Number(match[1]) * 60 + Number(match[2])));
}

/** Start and end of a Lagos calendar day (UTC+1, no daylight saving). */
export function lagosDayRange(day: string) {
  const start = new Date(`${day}T00:00:00+01:00`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}
