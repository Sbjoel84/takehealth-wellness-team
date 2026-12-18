import { z } from "zod";
import type { FitnessAssessment } from "@prisma/client";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { apiGroup, HttpError, meta, paging, skipTake } from "../lib/http.js";
import { accessOf, need, reach } from "./access.js";
import { headline, isSection, NOT_MEDICAL, parqFlagged, PARQ_QUESTIONS, problemsBeforeCompleting, SECTIONS } from "./assessment.js";
import { open, seal } from "./vault.js";

// Health information. Staff need assessments.view or .write, every read by staff is audited
// (who, which record, never the contents), and a member can read only their own finished ones.
const api = apiGroup("/api/fitdesk", "FitDesk: fitness assessment", "user");

type Data = Parameters<typeof headline>[0];
const dataOf = (a: FitnessAssessment) => open<Data>(a.payload, a.id);
const base = (a: FitnessAssessment) => ({
  id: a.id, patientId: a.patientId, status: a.status, sessionDate: a.sessionDate, assessorName: a.assessorName,
  parqFlagged: a.parqFlagged, completedAt: a.completedAt,
});

api.get("/assessment-form", { summary: "The PAR-Q questions and the 12 section names" }, async () => ({
  parqQuestions: PARQ_QUESTIONS,
  sections: Object.keys(SECTIONS),
  notice: NOT_MEDICAL,
}));

api.post("/members/:patientId/assessments", { summary: "Start an assessment for a member (a draft)", status: 201 }, async ({ user, params }) => {
  const { access } = await need(user, "assessments.write");
  await reach(user, access, params.patientId);
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId }, select: { id: true } });
  if (!patient) throw new HttpError(404, "Member not found.");
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.fitnessAssessment.create({ data: { patientId: patient.id, assessorId: user.id, assessorName: user.name, payload: "pending" } });
    const withPayload = await tx.fitnessAssessment.update({ where: { id: row.id }, data: { payload: seal({}, row.id) } });
    await audit(tx, user, { action: "ASSESSMENT_STARTED", entityType: "assessment", entityId: row.id, detail: { patientId: patient.id } });
    return withPayload;
  });
  return { ...base(created), sections: {}, notice: NOT_MEDICAL };
});

api.put(
  "/assessments/:id/sections/:section",
  { summary: "Save one section of a draft assessment", body: z.object({ data: z.record(z.string(), z.unknown()) }) },
  async ({ user, params, body }) => {
    const { access } = await need(user, "assessments.write");
    const section = params.section;
    if (!isSection(section)) throw new HttpError(404, "Unknown section.");
    const parsed = SECTIONS[section].safeParse(body.data);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new HttpError(400, `Check "${first.path.join(".") || section}": ${first.message}`, "INVALID");
    }
    return prisma.$transaction(async (tx) => {
      await lock(tx, "assessment", params.id);
      const row = await tx.fitnessAssessment.findUnique({ where: { id: params.id } });
      if (!row) throw new HttpError(404, "Assessment not found.");
      await reach(user, access, row.patientId, tx);
      if (row.status !== "DRAFT") throw new HttpError(409, "A completed assessment cannot be changed. Start a new one.", "COMPLETED");
      const data = dataOf(row);
      data[section] = parsed.data;
      const sessionDate = section === "session" && (parsed.data as { sessionDate?: string }).sessionDate;
      await tx.fitnessAssessment.update({
        where: { id: row.id },
        data: {
          payload: seal(data, row.id),
          ...(section === "parq" && { parqFlagged: parqFlagged((parsed.data as { answers: boolean[] }).answers) }),
          ...(sessionDate && { sessionDate: new Date(`${sessionDate}T12:00:00+01:00`) }),
        },
      });
      await audit(tx, user, { action: "ASSESSMENT_SECTION_SAVED", entityType: "assessment", entityId: row.id, detail: { section: section } });
      return { saved: section, parqFlagged: section === "parq" ? parqFlagged((parsed.data as { answers: boolean[] }).answers) : row.parqFlagged };
    });
  },
);

api.post("/assessments/:id/complete", { summary: "Sign off an assessment. After this it cannot change" }, async ({ user, params }) => {
  const { access } = await need(user, "assessments.write");
  return prisma.$transaction(async (tx) => {
    await lock(tx, "assessment", params.id);
    const row = await tx.fitnessAssessment.findUnique({ where: { id: params.id } });
    if (!row) throw new HttpError(404, "Assessment not found.");
    await reach(user, access, row.patientId, tx);
    if (row.status !== "DRAFT") throw new HttpError(409, "This assessment is already completed.", "COMPLETED");
    const data = dataOf(row);
    const problems = problemsBeforeCompleting(data);
    if (problems.length) throw new HttpError(400, problems[0], "INCOMPLETE", { problems });
    const now = new Date();
    // The time of signing comes from the server, not from the browser.
    data.consent = { ...data.consent, signedAt: now.toISOString() };
    const done = await tx.fitnessAssessment.update({ where: { id: row.id }, data: { status: "COMPLETED", completedAt: now, payload: seal(data, row.id) } });
    await audit(tx, user, { action: "ASSESSMENT_COMPLETED", entityType: "assessment", entityId: row.id, detail: { patientId: row.patientId, parqFlagged: row.parqFlagged } });
    return base(done);
  });
});

api.get("/members/:patientId/assessments", { summary: "A member's assessment history", query: z.object({ ...paging }) }, async ({ user, params, query: q }) => {
  const { access } = await need(user, "assessments.view");
  await reach(user, access, params.patientId);
  const where = { patientId: params.patientId };
  const [rows, total] = await Promise.all([
    prisma.fitnessAssessment.findMany({ where, orderBy: { sessionDate: "desc" }, ...skipTake(q) }),
    prisma.fitnessAssessment.count({ where }),
  ]);
  await audit(prisma, user, { action: "ASSESSMENT_LIST_VIEWED", entityType: "patient", entityId: params.patientId });
  return { data: rows.map((a) => ({ ...base(a), ...headline(dataOf(a)) })), meta: meta(q, total) };
});

api.get("/assessments/:id", { summary: "One full assessment. Every read is recorded" }, async ({ user, params }) => {
  const { access } = await need(user, "assessments.view");
  const row = await prisma.fitnessAssessment.findUnique({ where: { id: params.id } });
  if (!row) throw new HttpError(404, "Assessment not found.");
  await reach(user, access, row.patientId);
  await audit(prisma, user, { action: "ASSESSMENT_VIEWED", entityType: "assessment", entityId: row.id, detail: { patientId: row.patientId } });
  const sections = dataOf(row);
  return { ...base(row), sections, bmi: headline(sections).bmi, notice: NOT_MEDICAL };
});

api.get("/members/:patientId/body-composition", { summary: "Weight, BMI and body composition over time, from completed assessments" }, async ({ user, params }) => {
  const { access } = await need(user, "assessments.view");
  await reach(user, access, params.patientId);
  const rows = await prisma.fitnessAssessment.findMany({ where: { patientId: params.patientId, status: "COMPLETED" }, orderBy: { sessionDate: "asc" } });
  const afit = await prisma.afitRecord.findMany({ where: { patientId: params.patientId, status: "CONFIRMED" }, orderBy: { measuredAt: "asc" } });
  await audit(prisma, user, { action: "BODY_COMPOSITION_VIEWED", entityType: "patient", entityId: params.patientId });
  const fromAssessments = rows.map((a) => ({ source: "ASSESSMENT", assessmentId: a.id as string | null, date: a.sessionDate, ...headline(dataOf(a)) }));
  // Readings from AFit and phones count only once someone has confirmed they are this member's.
  const fromFiles = afit.map((r) => ({
    source: r.source as string, assessmentId: null, date: r.measuredAt, weightKg: r.weightKg, heightCm: null, bmi: r.bmi, restingHr: null, waistCm: null,
    bodyFatPercent: r.bodyFatPercent, muscleMassKg: r.muscleMassKg, visceralFat: r.visceralFat,
  }));
  return [...fromAssessments, ...fromFiles]
    .filter((r) => Object.entries(r).some(([k, v]) => !["source", "assessmentId", "date"].includes(k) && v != null))
    .sort((x, y) => x.date.getTime() - y.date.getTime());
});

/* ---------------- the member's own view ---------------- */

async function mine(userId: string) {
  const { patientId } = await accessOf({ id: userId, name: "", email: "", role: "" });
  if (!patientId) throw new HttpError(404, "You do not have a gym membership.", "NOT_A_MEMBER");
  return patientId;
}
export const ownView = (a: FitnessAssessment) => {
  const d = dataOf(a) as Data & { summary?: { summary?: string; recommendations?: string } };
  return {
    id: a.id, date: a.sessionDate, assessorName: a.assessorName, ...headline(d),
    summary: d.summary?.summary ?? null, recommendations: d.summary?.recommendations ?? null,
    medicalAdvice: a.parqFlagged ? "Your screening answers suggest you should check with a doctor before hard training." : null,
  };
};

api.get("/me/assessments", { summary: "My own completed assessments" }, async ({ user }) => {
  const patientId = await mine(user.id);
  const rows = await prisma.fitnessAssessment.findMany({ where: { patientId, status: "COMPLETED" }, orderBy: { sessionDate: "desc" } });
  return { notice: NOT_MEDICAL, data: rows.map(ownView) };
});

export default api.router;
