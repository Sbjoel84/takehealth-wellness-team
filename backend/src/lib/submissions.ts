import { z } from "zod";
import type { Patient } from "@prisma/client";

/** Shapes the mobile app may send. Anything else is refused. */

const text = (max: number) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instant = z.iso.datetime();

const medicalItems = z
  .array(
    z.object({
      id: text(80),
      label: text(300),
      status: z.enum(["known", "unknown"]),
      detail: text(1000).optional(),
    }),
  )
  .max(200);

const profile = z.object({
  profile: z.object({
    fullName: text(200),
    email: text(320),
    phone: text(40),
    dateOfBirth: z.union([day, z.literal("")]),
    gender: text(40),
    area: text(200),
    preferredLanguage: text(60),
    emergencyContactName: text(200),
    emergencyContactPhone: text(40),
    preferences: z.object({
      facilityType: text(60),
      services: z.array(text(120)).max(50),
      consultationMethod: text(40),
      accessibilityNeeds: text(1000),
      appointmentTimes: text(300),
      budget: text(200),
      insurance: text(200),
    }),
  }),
  medical: z.object({
    allergies: medicalItems,
    medications: medicalItems,
    conditions: medicalItems,
    history: medicalItems,
    procedures: medicalItems,
    familyHistory: medicalItems,
  }),
  consents: z.object({
    shareSummaryWithFacility: z.boolean(),
    shareMeasurementsWithFacility: z.boolean(),
    allowServiceMessages: z.boolean(),
    allowResearchUse: z.boolean(),
    updatedAt: z.string().nullable(),
  }),
  savedFacilities: z.array(text(80)).max(200),
});

const assessment = z.object({
  id: text(80),
  answers: z.object({
    concern: text(1000),
    category: text(80),
    startedWhen: text(200),
    severity: z.number().min(0).max(10),
    followUps: z.record(text(80), text(1000)),
    relevantHistory: text(4000),
    measurementsUsed: z.array(text(80)).max(50),
  }),
  need: z.object({
    concern: text(1000),
    specialty: text(200),
    requiredServices: z.array(text(200)).max(50),
    requiredDiagnostics: z.array(text(200)).max(50),
    requiredEquipment: z.array(text(200)).max(50),
    urgency: z.enum(["emergency", "urgent", "routine"]),
  }),
  triageNote: text(2000),
  createdAt: instant,
  /** The follow-up questions as the person saw them, for the reviewer. */
  questions: z.array(z.object({ question: text(500), answer: text(1000) })).max(50),
});

const reading = z.object({
  id: text(80),
  type: z.enum([
    "blood_pressure",
    "heart_rate",
    "temperature",
    "weight",
    "height",
    "spo2",
    "body_fat",
    "muscle_mass",
  ]),
  value: z.number().min(0).max(1000),
  value2: z.number().min(0).max(1000).optional(),
  unit: text(20),
  recordedAt: instant,
  source: z.enum(["manual", "device", "estimate", "verified"]),
});

const appointmentRequest = z.object({
  id: text(80),
  facilityId: text(80),
  facilityName: text(300),
  reason: text(500),
  preferredDate: day,
  preferredTime: text(40),
  note: text(2000).optional(),
  cancelled: z.boolean(),
  createdAt: instant,
  idempotencyKey: text(1000),
});

const summaryShare = z.object({
  id: text(80),
  facilityId: text(80),
  facilityName: text(300),
  sections: z.array(z.object({ title: text(200), lines: z.array(text(5000)).max(300) })).max(20),
  notes: text(4000),
  sharedAt: instant,
});

const item = <K extends string, D extends z.ZodType>(kind: K, data: D) =>
  z.object({ kind: z.literal(kind), ref: text(80).min(1), capturedAt: instant, data });

export const syncBody = z.object({
  items: z
    .array(
      z.discriminatedUnion("kind", [
        item("PROFILE", profile),
        item("ASSESSMENT", assessment),
        item("READING", reading),
        item("APPOINTMENT_REQUEST", appointmentRequest),
        item("SUMMARY_SHARE", summaryShare),
        item("DELETION_REQUEST", z.object({})),
      ]),
    )
    .max(100),
});

export type SyncItem = z.infer<typeof syncBody>["items"][number];
export type ProfileData = z.infer<typeof profile>;
export type AppointmentRequestData = z.infer<typeof appointmentRequest>;

const GENDERS: Record<string, string> = { FEMALE: "female", MALE: "male", OTHER: "non_binary" };

/**
 * The client record as the app's profile words it. The app sends these values back with the
 * rest of the profile, so nothing here may be longer than `profile` above accepts.
 */
export function clientRecord(p: Patient, preferredTimes?: string | null) {
  const cut = (value: string | null | undefined, max: number) => (value ?? "").trim().slice(0, max);
  return {
    profile: {
      phone: cut(p.phone, 40),
      dateOfBirth: p.dateOfBirth?.toISOString().slice(0, 10) ?? "",
      gender: GENDERS[p.gender] ?? "",
      area: cut(p.address, 200),
      emergencyContactName: cut(p.emergencyContactName, 200),
      emergencyContactPhone: cut(p.emergencyContactPhone, 40),
    },
    appointmentTimes: cut(preferredTimes, 300),
    allergies: p.allergies.map((a) => cut(a, 300)).filter(Boolean),
    // In pieces, because one entry in the app holds up to 1,000 characters.
    history: p.medicalHistory?.trim().match(/[\s\S]{1,1000}/g)?.slice(0, 200) ?? [],
  };
}

export const isUrgent = (i: SyncItem) =>
  i.kind === "ASSESSMENT" && i.data.need.urgency !== "routine";

/** JSON with sorted keys, because Postgres does not keep the order they were sent in. */
export const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
