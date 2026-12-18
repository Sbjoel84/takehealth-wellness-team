/**
 * Turns the files people can get out of AFit, Apple Health and Health Connect into one canonical
 * measurement: kilograms, percent, kcal. Nothing missing is filled in and nothing out of range is
 * corrected; a value that does not make sense rejects its row, with the reason.
 */
export type Source = "AFIT_CSV" | "APPLE_HEALTH" | "HEALTH_CONNECT";

export interface Metrics {
  weightKg?: number;
  bodyFatPercent?: number;
  fatMassKg?: number;
  muscleMassKg?: number;
  skeletalMuscleMassKg?: number;
  skeletalMusclePercent?: number;
  bodyWaterKg?: number;
  leanBodyMassKg?: number;
  bodyWaterPercent?: number;
  boneMassKg?: number;
  visceralFat?: number;
  bmrKcal?: number;
  bmi?: number;
}
export interface Measurement {
  measuredAt: Date;
  profile: string | null;
  metrics: Metrics;
}
export interface Problem {
  row: number;
  reason: string;
}
export interface Parsed {
  measurements: Measurement[];
  problems: Problem[];
  rowsRead: number;
}

export type WeightUnit = "kg" | "lb" | "st";
export interface Options {
  weightUnit?: WeightUnit;
  dateFormat?: "DMY" | "MDY";
  /** Apple Health only: keep records written by this app, e.g. "AFit". */
  sourceName?: string;
}

const RANGE: Record<keyof Metrics, [number, number]> = {
  weightKg: [10, 500], bodyFatPercent: [1, 75], muscleMassKg: [1, 200], leanBodyMassKg: [5, 300], bodyWaterPercent: [20, 80],
  fatMassKg: [0.5, 300], skeletalMuscleMassKg: [1, 150], skeletalMusclePercent: [5, 70], bodyWaterKg: [5, 300],
  boneMassKg: [0.5, 10], visceralFat: [0, 60], bmrKcal: [500, 5000], bmi: [8, 90],
};
const LABEL: Record<keyof Metrics, string> = {
  weightKg: "weight", bodyFatPercent: "body fat", muscleMassKg: "muscle mass", leanBodyMassKg: "lean mass", bodyWaterPercent: "body water",
  boneMassKg: "bone mass", visceralFat: "visceral fat", bmrKcal: "BMR", bmi: "BMI",
  fatMassKg: "fat mass", skeletalMuscleMassKg: "skeletal muscle mass", skeletalMusclePercent: "skeletal muscle percentage", bodyWaterKg: "body water mass",
};

/** The first value out of range, as a reason. Values themselves are never put in the message. */
export function outOfRange(m: Metrics): string | null {
  for (const [key, [lo, hi]] of Object.entries(RANGE) as [keyof Metrics, [number, number]][]) {
    const v = m[key];
    if (v !== undefined && (!Number.isFinite(v) || v < lo || v > hi)) return `The ${LABEL[key]} is outside the believable range`;
  }
  return null;
}

const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;
export const toKg = (value: number, unit: string): number | null => {
  switch (unit.toLowerCase().replace(/[^a-z]/g, "")) {
    case "kg": case "kgs": case "kilogram": case "kilograms": return round(value);
    case "g": case "gram": case "grams": return round(value / 1000);
    case "lb": case "lbs": case "pound": case "pounds": return round(value * 0.45359237);
    case "oz": case "ounce": case "ounces": return round(value * 0.0283495231);
    case "st": case "stone": case "stones": return round(value * 6.35029318);
    default: return null;
  }
};

/* ---------------- time ---------------- */

/** A time with no zone is read as Lagos time (UTC+1), the gym's own clock. */
export function parseWhen(text: string, dateFormat?: "DMY" | "MDY"): Date | null {
  const t = text.trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(t);
  let y: number, mo: number, d: number, rest: (string | undefined)[];
  if (m) {
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    rest = m.slice(4);
  } else {
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(t);
    if (!m || !dateFormat) return null; // a slash date without a stated order could be read two ways
    const [a, b] = [Number(m[1]), Number(m[2])];
    [d, mo] = dateFormat === "DMY" ? [a, b] : [b, a];
    y = Number(m[3]);
    rest = m.slice(4);
  }
  const [hh = "0", mm = "0", ss = "0", zone] = rest;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || Number(hh) > 23 || Number(mm) > 59) return null;
  const offset = !zone ? "+01:00" : zone === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T${hh.padStart(2, "0")}:${mm.padStart(2, "0")}:${ss.padStart(2, "0")}${offset}`;
  // A day that does not exist (31 February) is rejected, not rolled into March.
  const calendar = new Date(Date.UTC(y, mo - 1, d));
  if (calendar.getUTCMonth() !== mo - 1 || calendar.getUTCDate() !== d) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/* ---------------- CSV ---------------- */

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

type Column = keyof Metrics | "time" | "date" | "clock" | "profile" | "unit";
const unitIn = (header: string) => /\(([^)]+)\)|\[([^\]]+)\]/.exec(header)?.slice(1).find(Boolean)?.trim().toLowerCase();

/** Matches a header by its words, so "Body Fat (%)" and "body_fat" are both understood. */
export function classifyHeader(header: string): Column | null {
  const h = header.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  if (!h) return null;
  if (/\b(bmi)\b/.test(h) && !/muscle|fat/.test(h.replace("bmi", ""))) return "bmi";
  if (/\b(bmr|basal)\b/.test(h)) return "bmrKcal";
  if (/visceral/.test(h)) return "visceralFat";
  if (/\bbone\b/.test(h)) return "boneMassKg";
  // "Water (kg)" or "Fat mass" is a weight; "Water (%)" or plain "Body fat" is a share.
  const share = /%|percent|\brate\b|ratio/i.test(header);
  const weighed = !share && (/\bmass\b/.test(h) || /^(kg|kgs|lb|lbs|st)$/.test(unitIn(header) ?? ""));
  if (/\bwater\b/.test(h)) return weighed ? "bodyWaterKg" : "bodyWaterPercent";
  // "Skeletal muscle" with neither a unit nor "mass" could be either, so it is not guessed at.
  if (/\bskeletal\b/.test(h)) return share ? "skeletalMusclePercent" : weighed ? "skeletalMuscleMassKg" : null;
  if (/\bmuscle\b/.test(h)) return share ? null : "muscleMassKg";
  if (/\blean\b|fat free/.test(h)) return "leanBodyMassKg";
  if (/\bfat\b|bodyfat/.test(h)) return weighed ? "fatMassKg" : "bodyFatPercent";
  if (/\bweight\b|body mass/.test(h)) return "weightKg";
  if (/^(user|profile|name|member|account|user name|profile name)$/.test(h)) return "profile";
  if (/^unit(s)?$|weight unit/.test(h)) return "unit";
  if (/^(date time|datetime|timestamp|measure(d|ment)? (date )?time|measure(d|ment)? date|measured at|time stamp)$/.test(h)) return "time";
  if (/^(date|day)$/.test(h)) return "date";
  if (/^(time|clock)$/.test(h)) return "clock";
  return null;
}

export function parseAfitCsv(text: string, opts: Options = {}): Parsed {
  const rows = parseCsv(text);
  if (rows.length < 2) return { measurements: [], problems: [{ row: 1, reason: "The file has no data rows" }], rowsRead: 0 };
  const header = rows[0];
  const cols = header.map(classifyHeader);
  if (!cols.includes("time") && !cols.includes("date")) {
    return { measurements: [], problems: [{ row: 1, reason: "No date or time column was found" }], rowsRead: rows.length - 1 };
  }
  if (!cols.some((c) => c && !["time", "date", "clock", "profile", "unit"].includes(c))) {
    return { measurements: [], problems: [{ row: 1, reason: "No body measurement columns were recognised" }], rowsRead: rows.length - 1 };
  }
  const measurements: Measurement[] = [];
  const problems: Problem[] = [];
  const get = (r: string[], c: Column) => { const i = cols.indexOf(c); return i < 0 ? "" : (r[i] ?? "").trim(); };

  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const when = cols.includes("time") ? get(r, "time") : `${get(r, "date")} ${get(r, "clock")}`.trim();
    const measuredAt = parseWhen(when, opts.dateFormat);
    if (!measuredAt) return void problems.push({ row: line, reason: "The date or time could not be read. If dates are day/month/year, say so when importing" });
    const metrics: Metrics = {};
    let bad: string | null = null;
    cols.forEach((c, i) => {
      if (bad || !c || ["time", "date", "clock", "profile", "unit"].includes(c)) return;
      const raw = (r[i] ?? "").trim();
      if (!raw || raw === "-" || raw === "--") return; // not measured: stays empty
      const value = Number(raw.replace(/,/g, "."));
      if (!Number.isFinite(value)) return void (bad = `The ${LABEL[c as keyof Metrics]} is not a number`);
      const isMass = c.endsWith("Kg");
      if (isMass) {
        const unit = unitIn(header[i]) ?? (get(r, "unit").toLowerCase() || opts.weightUnit);
        if (!unit) return void (bad = "The file does not say whether weights are in kg or lb. Choose the unit when importing");
        const kg = toKg(value, unit);
        if (kg === null) return void (bad = `Unknown weight unit "${unit}"`);
        metrics[c as keyof Metrics] = kg;
      } else metrics[c as keyof Metrics] = value;
    });
    if (bad) return void problems.push({ row: line, reason: bad });
    if (!Object.keys(metrics).length) return void problems.push({ row: line, reason: "No measurements on this row" });
    const range = outOfRange(metrics);
    if (range) return void problems.push({ row: line, reason: range });
    measurements.push({ measuredAt, profile: get(r, "profile") || null, metrics });
  });
  return { measurements, problems, rowsRead: rows.length - 1 };
}

/* ---------------- Apple Health export.xml ---------------- */

const APPLE: Record<string, keyof Metrics> = {
  HKQuantityTypeIdentifierBodyMass: "weightKg",
  HKQuantityTypeIdentifierBodyFatPercentage: "bodyFatPercent",
  HKQuantityTypeIdentifierLeanBodyMass: "leanBodyMassKg",
  HKQuantityTypeIdentifierBodyMassIndex: "bmi",
};

export function parseAppleHealth(xml: string, opts: Options = {}): Parsed {
  const groups = new Map<string, Measurement>();
  const problems: Problem[] = [];
  let rowsRead = 0;
  const tag = /<Record\b([^>]*?)\/?>/g;
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    const attrs: Record<string, string> = {};
    for (const a of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = a[2].replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    const key = APPLE[attrs.type];
    if (!key) continue;
    if (opts.sourceName && !(attrs.sourceName ?? "").toLowerCase().includes(opts.sourceName.toLowerCase())) continue;
    rowsRead++;
    const when = attrs.startDate ? parseWhen(attrs.startDate.replace(/ ([+-]\d{4})$/, "$1")) : null;
    const raw = Number(attrs.value);
    if (!when || !Number.isFinite(raw)) { problems.push({ row: rowsRead, reason: "A record has no readable time or value" }); continue; }
    let value: number | null = raw;
    if (key === "weightKg" || key === "leanBodyMassKg") value = toKg(raw, attrs.unit ?? "");
    // Apple stores body fat as a fraction (0.253) with the unit "%".
    else if (key === "bodyFatPercent") value = round(raw <= 1 ? raw * 100 : raw);
    if (value === null) { problems.push({ row: rowsRead, reason: `Unknown unit "${attrs.unit ?? ""}"` }); continue; }
    const id = when.toISOString();
    const g = groups.get(id) ?? { measuredAt: when, profile: null, metrics: {} };
    g.metrics[key] = value;
    groups.set(id, g);
  }
  const measurements: Measurement[] = [];
  for (const g of groups.values()) {
    const range = outOfRange(g.metrics);
    if (range) problems.push({ row: 0, reason: range });
    else measurements.push(g);
  }
  return { measurements, problems, rowsRead };
}

/* ---------------- Health Connect JSON ---------------- */

type Quantity = { value?: number; unit?: string } | undefined;
interface HcRecord { type?: string; time?: string; weight?: Quantity; mass?: Quantity; percentage?: Quantity; basalMetabolicRate?: Quantity; height?: Quantity }

export function parseHealthConnect(json: string): Parsed {
  let data: unknown;
  try { data = JSON.parse(json); } catch { return { measurements: [], problems: [{ row: 0, reason: "The file is not valid JSON" }], rowsRead: 0 }; }
  const list = Array.isArray(data) ? data : (data as { records?: unknown })?.records;
  if (!Array.isArray(list)) return { measurements: [], problems: [{ row: 0, reason: 'Expected a list of records, or an object with a "records" list' }], rowsRead: 0 };
  const groups = new Map<string, Measurement>();
  const problems: Problem[] = [];
  list.forEach((rec: HcRecord, i) => {
    const type = String(rec?.type ?? "").replace(/Record$/, "");
    const when = rec?.time ? parseWhen(rec.time) : null;
    const kind: Record<string, keyof Metrics> = { Weight: "weightKg", BodyFat: "bodyFatPercent", LeanBodyMass: "leanBodyMassKg", BoneMass: "boneMassKg", BodyWaterMass: "bodyWaterKg", BasalMetabolicRate: "bmrKcal" };
    const key = kind[type];
    if (!key) return; // other Health Connect data (steps, sleep ...) is not ours to read
    const q: Quantity = key === "weightKg" ? rec.weight : key === "bodyFatPercent" ? rec.percentage : key === "bmrKcal" ? rec.basalMetabolicRate : rec.mass;
    if (!when || !q || typeof q.value !== "number") return void problems.push({ row: i + 1, reason: `A ${type} record has no readable time or value` });
    let value: number | null = q.value;
    if (key.endsWith("Kg")) value = toKg(q.value, q.unit ?? "kilograms");
    else if (key === "bmrKcal" && q.unit && !/kilocalor|kcal/i.test(q.unit)) value = null;
    if (value === null) return void problems.push({ row: i + 1, reason: `Unknown unit "${q.unit ?? ""}"` });
    const id = new Date(Math.floor(when.getTime() / 60_000) * 60_000).toISOString();
    const g = groups.get(id) ?? { measuredAt: when, profile: null, metrics: {} };
    g.metrics[key] = value;
    groups.set(id, g);
  });
  const measurements: Measurement[] = [];
  for (const g of groups.values()) {
    const range = outOfRange(g.metrics);
    if (range) problems.push({ row: 0, reason: range });
    else measurements.push(g);
  }
  return { measurements, problems, rowsRead: list.length };
}

export function parse(source: Source, content: string, opts: Options = {}): Parsed {
  return source === "AFIT_CSV" ? parseAfitCsv(content, opts) : source === "APPLE_HEALTH" ? parseAppleHealth(content, opts) : parseHealthConnect(content);
}
