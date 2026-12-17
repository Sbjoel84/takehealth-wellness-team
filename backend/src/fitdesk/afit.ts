import { createHash } from "node:crypto";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import type { Actor } from "../lib/http.js";
import { parse, type Measurement, type Options, type Problem, type Source } from "./afitParsers.js";

export type Match = "MATCH" | "NO_PROFILE" | "MISMATCH" | "CHOSEN";

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
/** The scale profile has to carry both the member's first and last name. A first name alone is not enough: households share scales. */
export function nameMatches(profile: string, firstName: string, lastName: string): boolean {
  const have = new Set(words(profile));
  const first = words(firstName), last = words(lastName);
  return first.length > 0 && last.length > 0 && first.every((w) => have.has(w)) && last.every((w) => have.has(w));
}

/**
 * Who a reading belongs to is never assumed. A member importing their own file is trusted when
 * the profile is theirs or absent; staff importing for a member need the member (or a reviewer)
 * to confirm anything that is not an exact name match.
 */
export const initialStatus = (byMember: boolean, match: Match) =>
  byMember ? (match === "MISMATCH" ? "PENDING_REVIEW" : "CONFIRMED") : match === "MATCH" ? "CONFIRMED" : "PENDING_REVIEW";

const minuteKey = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString();
const same = (a?: number | null, b?: number | null, tol = 0.2) => a == null || b == null || Math.abs(a - b) <= tol;

export interface ImportInput {
  patientId: string;
  source: Source;
  fileName: string;
  content: string;
  actor: Actor;
  byMember: boolean;
  options: Options & { profileName?: string };
}

export async function importFile(input: ImportInput) {
  const { patientId, source, fileName, content, actor, byMember, options } = input;
  const fileHash = createHash("sha256").update(`${source}\n${content}`).digest("hex");
  const parsed = parse(source, content, options);
  const problems: Problem[] = [...parsed.problems];

  return prisma.$transaction(async (tx) => {
    await lock(tx, "patient", patientId);
    const patient = await tx.patient.findUniqueOrThrow({ where: { id: patientId }, select: { firstName: true, lastName: true } });
    const log = (data: { outcome: string; imported?: number; duplicates?: number; otherProfiles?: number; pending?: number }) =>
      tx.afitImport.create({
        data: {
          patientId, source, fileName: fileName.slice(0, 200), fileHash, uploadedBy: actor.id, uploadedByMember: byMember, rowsRead: parsed.rowsRead,
          rejected: problems.length, problems: problems.slice(0, 10).map((p) => ({ row: p.row, reason: p.reason })), ...data,
        },
      });

    const before = await tx.afitImport.findFirst({ where: { patientId, fileHash, outcome: "IMPORTED" } });
    if (before) {
      const row = await log({ outcome: "DUPLICATE_FILE" });
      await audit(tx, actor, { action: "AFIT_IMPORT_REFUSED", entityType: "patient", entityId: patientId, detail: { importId: row.id, reason: "same file" } });
      return { outcome: "DUPLICATE_FILE" as const, importId: row.id, imported: 0, duplicates: 0, pending: 0, rejected: problems.length, otherProfiles: 0, problems: problems.slice(0, 10), profiles: [] as string[] };
    }

    // Which scale profile is this member? Several profiles and no match means we ask, and store nothing.
    const profiles = [...new Set(parsed.measurements.map((m) => m.profile).filter((p): p is string => !!p))];
    const wanted = options.profileName?.trim().toLowerCase();
    let kept: { m: Measurement; match: Match }[];
    let other = 0;
    const matching = profiles.filter((p) => nameMatches(p, patient.firstName, patient.lastName));
    if (wanted) {
      kept = []; 
      for (const m of parsed.measurements) {
        if (m.profile?.trim().toLowerCase() === wanted) kept.push({ m, match: "CHOSEN" });
        else other++;
      }
    } else if (profiles.length === 0) {
      kept = parsed.measurements.map((m) => ({ m, match: "NO_PROFILE" as Match }));
    } else if (matching.length) {
      kept = [];
      for (const m of parsed.measurements) {
        if (m.profile && matching.includes(m.profile)) kept.push({ m, match: "MATCH" });
        else other++; // another person's readings are not stored
      }
    } else if (profiles.length === 1) {
      kept = parsed.measurements.map((m) => ({ m, match: "MISMATCH" as Match }));
    } else {
      problems.push({ row: 0, reason: "The file has several profiles and none is this member's name. Choose the right profile and import again" });
      const row = await log({ outcome: "NOTHING_USABLE", otherProfiles: parsed.measurements.length });
      return { outcome: "NOTHING_USABLE" as const, importId: row.id, imported: 0, duplicates: 0, pending: 0, rejected: problems.length, otherProfiles: parsed.measurements.length, problems: problems.slice(0, 10), profiles };
    }

    const keys = kept.map((k) => minuteKey(k.m.measuredAt));
    const existing = new Map((await tx.afitRecord.findMany({ where: { patientId, measuredKey: { in: keys } } })).map((r) => [r.measuredKey, r]));
    const seen = new Set<string>();
    let duplicates = 0;
    const fresh: { m: Measurement; match: Match; key: string }[] = [];
    kept.forEach((k, i) => {
      const key = keys[i];
      const old = existing.get(key);
      if (old || seen.has(key)) {
        duplicates++;
        if (old && !same(old.weightKg, k.m.metrics.weightKg)) problems.push({ row: 0, reason: "A reading at the same minute as an existing one has a different weight and was not imported" });
        return;
      }
      seen.add(key);
      fresh.push({ ...k, key });
    });

    // The log is written once, so its counts are settled before it is created.
    const rows = fresh.map(({ m, match, key }) => ({ m, match, key, status: initialStatus(byMember, match) }));
    const pending = rows.filter((r) => r.status === "PENDING_REVIEW").length;
    const importRow = await log({ outcome: fresh.length || duplicates ? "IMPORTED" : "NOTHING_USABLE", imported: fresh.length, duplicates, otherProfiles: other, pending });
    if (rows.length) {
      await tx.afitRecord.createMany({
        data: rows.map(({ m, match, key, status }) => ({
          importId: importRow.id, patientId, source, measuredAt: m.measuredAt, measuredKey: key, sourceProfile: m.profile, profileMatch: match, status,
          ...(status === "CONFIRMED" && { reviewedBy: actor.id, reviewedAt: new Date(), reviewNote: "Confirmed on import" }),
          ...m.metrics,
        })),
      });
    }
    await audit(tx, actor, { action: "AFIT_IMPORTED", entityType: "patient", entityId: patientId, detail: { importId: importRow.id, source, imported: fresh.length, duplicates, pending } });
    return { outcome: importRow.outcome as "IMPORTED" | "NOTHING_USABLE", importId: importRow.id, imported: fresh.length, duplicates, pending, rejected: problems.length, otherProfiles: other, problems: problems.slice(0, 10), profiles };
  });
}

/**
 * Makes the sync log append-only in the database itself, so no bug or hand-run query can edit it.
 * Safe to run at every start. A failure is reported and does not stop the server.
 */
export async function protectSyncLog() {
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION afit_import_refuse_change() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'The AFit sync log cannot be changed or deleted'; END;
    $$ LANGUAGE plpgsql`);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS afit_import_immutable ON "afit_import"`);
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER afit_import_immutable BEFORE UPDATE OR DELETE ON "afit_import" FOR EACH ROW EXECUTE FUNCTION afit_import_refuse_change()`,
  );
}

export const CAPABILITIES = [
  { id: "AFIT_CSV", name: "AFit CSV file", status: "PARTIAL", note: "Columns are matched by name (date, weight, body fat, muscle, water, bone, visceral fat, BMR, BMI). This was written without access to a real AFit export, so test it with one before relying on it. Weight units must be stated if the file does not say." },
  { id: "APPLE_HEALTH", name: "Apple Health export (export.xml)", status: "VERIFIED", note: "Reads body mass, body fat, lean mass and BMI records, which are documented Apple Health types. Apple does not store muscle, water, bone or visceral fat." },
  { id: "HEALTH_CONNECT", name: "Health Connect JSON", status: "PARTIAL", note: "Reads Weight, BodyFat, LeanBodyMass, BoneMass and BasalMetabolicRate records using the field names of Android's Health Connect classes. Health Connect has no official JSON export, so the file must be produced by the mobile app." },
  { id: "LIVE_HEALTHKIT", name: "Live Apple HealthKit sync", status: "UNSUPPORTED", note: "Needs the TakeHealth iPhone app to read HealthKit and send the data here. This website cannot do it." },
  { id: "LIVE_HEALTH_CONNECT", name: "Live Android Health Connect sync", status: "UNSUPPORTED", note: "Needs the TakeHealth Android app. This website cannot do it." },
  { id: "AFIT_API", name: "Direct connection to AFit's servers", status: "UNSUPPORTED", note: "AFit publishes no public API that we have verified, and we do not reverse-engineer private ones. Use the file import, or have the member's AFit data flow through Apple Health or Health Connect." },
] as const;
