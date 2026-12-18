import { z } from "zod";
import { day } from "../lib/http.js";

/** The standard seven PAR-Q questions. A "yes" to any means: see a doctor before testing. */
export const PARQ_QUESTIONS = [
  "Has a doctor ever said you have a heart condition and should only do physical activity recommended by a doctor?",
  "Do you feel pain in your chest when you do physical activity?",
  "In the past month, have you had chest pain when you were not doing physical activity?",
  "Do you lose your balance because of dizziness, or do you ever lose consciousness?",
  "Do you have a bone or joint problem that could be made worse by a change in your physical activity?",
  "Is a doctor currently prescribing medication for your blood pressure or a heart condition?",
  "Do you know of any other reason why you should not do physical activity?",
] as const;

const t = (max: number) => z.string().trim().max(max).optional();
const n = (min: number, max: number) => z.number().min(min).max(max).optional();
const i = (min: number, max: number) => z.number().int().min(min).max(max).optional();
const score = i(0, 3);

export const SECTIONS = {
  session: z.object({ sessionDate: day.optional(), sessionType: z.enum(["INITIAL", "REVIEW", "PROGRESS"]).optional(), notes: t(1000),
    nin: z.string().trim().regex(/^\d{11}$/, "A NIN is 11 digits").optional(), maritalStatus: z.enum(["SINGLE", "MARRIED", "DIVORCED", "WIDOWED", "OTHER"]).optional(),
  }).strict(),
  parq: z.object({ answers: z.array(z.boolean()).length(PARQ_QUESTIONS.length), details: t(1000) }).strict(),
  goals: z.object({ primaryGoal: t(300), secondaryGoals: t(300), background: t(1000), injuries: t(1000), daysPerWeek: i(0, 7) }).strict(),
  vitals: z.object({
    heightCm: n(50, 260), weightKg: n(10, 500), restingHr: n(20, 250), bpSystolic: n(50, 260), bpDiastolic: n(30, 160), waistCm: n(20, 300), hipCm: n(20, 300),
    spo2Percent: n(50, 100), temperatureC: n(30, 45),
  }).strict(),
  composition: z.object({
    bodyFatPercent: n(1, 75), muscleMassKg: n(1, 200), visceralFat: n(0, 60), bodyWaterPercent: n(20, 80), boneMassKg: n(0.5, 10), bmrKcal: n(500, 5000),
    source: z.enum(["MANUAL", "DEVICE"]).optional(),
  }).strict(),
  posture: z.object({
    head: t(200), shoulders: t(200), spine: t(200), hips: t(200), knees: t(200), feet: t(200),
    overheadSquat: score, hurdleStep: score, lunge: score, shoulderMobility: score, activeLegRaise: score, pushUpStability: score, rotaryStability: score, notes: t(1000),
  }).strict(),
  flexibility: z.object({ sitAndReachCm: n(-50, 80), shoulderMobility: t(300), hipMobility: t(300), notes: t(1000) }).strict(),
  strength: z.object({ pushUps: i(0, 500), plankSeconds: i(0, 3600), gripKg: n(0, 150), squatReps: i(0, 500), notes: t(1000) }).strict(),
  cardio: z.object({
    test: z.enum(["STEP_TEST", "TWELVE_MIN_RUN", "ONE_POINT_FIVE_MILE", "SIX_MIN_WALK", "ROCKPORT_WALK", "SUBMAX", "OTHER"]).optional(),
    result: n(0, 100_000), unit: t(20), recoveryHr: n(20, 250), notes: t(1000),
  }).strict(),
  power: z.object({ verticalJumpCm: n(0, 200), broadJumpCm: n(0, 500), sprintSeconds: n(0.5, 60), agilitySeconds: n(1, 120), notes: t(1000) }).strict(),
  summary: z.object({ summary: t(2000), riskNotes: t(2000), recommendations: t(2000), retestDate: day.optional() }).strict(),
  consent: z.object({ consentGiven: z.boolean(), clientSignature: t(120), assessorSignature: t(120) }).strict(),
} as const;
export type SectionName = keyof typeof SECTIONS;
export const SECTION_NAMES = Object.keys(SECTIONS) as SectionName[];
export const isSection = (v: string): v is SectionName => v in SECTIONS;

type Data = Partial<Record<SectionName, Record<string, unknown>>>;

export const bmi = (heightCm?: number, weightKg?: number) =>
  heightCm && weightKg ? Math.round((weightKg / (heightCm / 100) ** 2) * 10) / 10 : null;

export const waistHip = (waistCm?: number, hipCm?: number) => (waistCm && hipCm ? Math.round((waistCm / hipCm) * 100) / 100 : null);

export const parqFlagged = (answers?: unknown): boolean => Array.isArray(answers) && answers.some((a) => a === true);

/** What must be filled before an assessment can be signed off. Empty when it is ready. */
export function problemsBeforeCompleting(data: Data): string[] {
  const out: string[] = [];
  if (!data.session) out.push("Fill in the client and session details.");
  if (!data.parq) out.push("Answer the PAR-Q screening.");
  const summary = data.summary as { summary?: string; riskNotes?: string } | undefined;
  if (!summary?.summary?.trim()) out.push("Write the assessment summary.");
  if (parqFlagged(data.parq?.answers) && !summary?.riskNotes?.trim()) {
    out.push("The PAR-Q has a \"yes\". Record the risk notes and whether the client was advised to see a doctor.");
  }
  const consent = data.consent as { consentGiven?: boolean; clientSignature?: string; assessorSignature?: string } | undefined;
  if (!consent?.consentGiven) out.push("The client must give consent.");
  if (!consent?.clientSignature?.trim() || !consent?.assessorSignature?.trim()) out.push("Both the client and the assessor must sign.");
  return out;
}

/** The headline numbers of one assessment, for history and the member's own view. */
export function headline(data: Data) {
  const v = (data.vitals ?? {}) as { heightCm?: number; weightKg?: number; restingHr?: number; waistCm?: number; hipCm?: number };
  const c = (data.composition ?? {}) as { bodyFatPercent?: number; muscleMassKg?: number; visceralFat?: number };
  return {
    weightKg: v.weightKg ?? null, heightCm: v.heightCm ?? null, bmi: bmi(v.heightCm, v.weightKg), restingHr: v.restingHr ?? null, waistCm: v.waistCm ?? null, waistHipRatio: waistHip(v.waistCm, v.hipCm),
    bodyFatPercent: c.bodyFatPercent ?? null, muscleMassKg: c.muscleMassKg ?? null, visceralFat: c.visceralFat ?? null,
  };
}

export const NOT_MEDICAL =
  "This is a fitness assessment, not a medical diagnosis. A PAR-Q answer is a screening question and does not clear anyone to exercise.";
