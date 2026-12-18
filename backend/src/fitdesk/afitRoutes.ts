import { z } from "zod";
import type { AfitRecord, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { apiGroup, HttpError, meta, paging, skipTake, text, filled, type Actor } from "../lib/http.js";
import { accessOf, need, reach } from "./access.js";
import { CAPABILITIES, importFile } from "./afit.js";
import type { Source } from "./afitParsers.js";
import { can } from "./permissions.js";

// Body-composition readings from AFit, Apple Health and Health Connect files. Health information:
// staff need afit.manage and a client assigned to them; a member sees and reviews only their own.
const api = apiGroup("/api/fitdesk", "FitDesk: AFit", "user");

const importBody = z.object({
  source: z.enum(["AFIT_CSV", "APPLE_HEALTH", "HEALTH_CONNECT"]),
  fileName: filled(200),
  content: z.string().min(2).max(8_000_000, "That file is too large. Import it in smaller parts"),
  weightUnit: z.enum(["kg", "lb", "st"]).optional(),
  dateFormat: z.enum(["DMY", "MDY"]).optional(),
  sourceName: text(60).optional(),
  profileName: text(80).optional(),
});

const view = (r: AfitRecord) => ({
  id: r.id, importId: r.importId, source: r.source, measuredAt: r.measuredAt, status: r.status, sourceProfile: r.sourceProfile, profileMatch: r.profileMatch,
  weightKg: r.weightKg, bodyFatPercent: r.bodyFatPercent, muscleMassKg: r.muscleMassKg, leanBodyMassKg: r.leanBodyMassKg, bodyWaterPercent: r.bodyWaterPercent,
  fatMassKg: r.fatMassKg, skeletalMuscleMassKg: r.skeletalMuscleMassKg, skeletalMusclePercent: r.skeletalMusclePercent, bodyWaterKg: r.bodyWaterKg,
  boneMassKg: r.boneMassKg, visceralFat: r.visceralFat, bmrKcal: r.bmrKcal, bmi: r.bmi, reviewedAt: r.reviewedAt, reviewNote: r.reviewNote,
});

async function mine(user: Actor) {
  const { patientId } = await accessOf(user);
  if (!patientId) throw new HttpError(404, "You do not have a gym membership.", "NOT_A_MEMBER");
  return patientId;
}
/** Staff reach: the permission, plus the member being theirs. */
async function staffFor(user: Actor, patientId: string) {
  const { access } = await need(user, "afit.manage");
  await reach(user, access, patientId);
}

const recordsOf = async (patientId: string, status?: string) =>
  (await prisma.afitRecord.findMany({ where: { patientId, ...(status && { status }) }, orderBy: { measuredAt: "desc" }, take: 200 })).map(view);
const logOf = (patientId: string) =>
  prisma.afitImport.findMany({ where: { patientId }, orderBy: { createdAt: "desc" }, take: 50, select: {
    id: true, source: true, fileName: true, outcome: true, rowsRead: true, imported: true, duplicates: true, rejected: true, otherProfiles: true, pending: true, problems: true, uploadedByMember: true, createdAt: true } });

api.get("/afit/capabilities", { summary: "What the AFit integration can and cannot do: verified, partial or unsupported" }, async () => ({ capabilities: CAPABILITIES }));

api.post("/me/afit/import", { summary: "Import my own body-composition file", body: importBody, status: 201 }, async ({ user, body }) => {
  const patientId = await mine(user);
  const { source, fileName, content, ...options } = body;
  return importFile({ patientId, source: source as Source, fileName, content, actor: user, byMember: true, options });
});
api.post("/members/:patientId/afit/import", { summary: "Import a body-composition file for a member", body: importBody, status: 201 }, async ({ user, params, body }) => {
  await staffFor(user, params.patientId);
  const exists = await prisma.patient.findUnique({ where: { id: params.patientId }, select: { id: true } });
  if (!exists) throw new HttpError(404, "Member not found.");
  const { source, fileName, content, ...options } = body;
  return importFile({ patientId: params.patientId, source: source as Source, fileName, content, actor: user, byMember: false, options });
});

const statusQuery = z.object({ status: z.enum(["PENDING_REVIEW", "CONFIRMED", "REJECTED"]).optional() });
api.get("/me/afit/records", { summary: "My imported readings", query: statusQuery }, async ({ user, query: q }) => ({ data: await recordsOf(await mine(user), q.status) }));
api.get("/me/afit/imports", { summary: "My import history (the sync log)" }, async ({ user }) => ({ data: await logOf(await mine(user)) }));
api.get("/members/:patientId/afit/records", { summary: "A member's imported readings", query: statusQuery }, async ({ user, params, query: q }) => {
  await staffFor(user, params.patientId);
  await audit(prisma, user, { action: "AFIT_RECORDS_VIEWED", entityType: "patient", entityId: params.patientId });
  return { data: await recordsOf(params.patientId, q.status) };
});
api.get("/members/:patientId/afit/imports", { summary: "A member's import history (the sync log)" }, async ({ user, params }) => {
  await staffFor(user, params.patientId);
  return { data: await logOf(params.patientId) };
});

/* ---------------- ownership review ---------------- */

const reviewBody = z.object({ decision: z.enum(["CONFIRMED", "REJECTED"]), note: text(300).optional() });

async function mayReview(user: Actor, patientId: string) {
  const { patientId: own, access } = await accessOf(user);
  if (own === patientId) return; // the member confirms whose reading it is
  if (!can(access, "afit.manage")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  await reach(user, access, patientId);
}

api.post("/afit/records/:id/review", { summary: "Confirm that a reading is the member's, or reject it", body: reviewBody }, async ({ user, params, body }) => {
  const found = await prisma.afitRecord.findUnique({ where: { id: params.id }, select: { patientId: true } });
  // A reading the person may not review looks the same as one that does not exist.
  if (!found) throw new HttpError(404, "Reading not found.");
  await mayReview(user, found.patientId).catch(() => { throw new HttpError(404, "Reading not found."); });
  return prisma.$transaction(async (tx) => {
    await lock(tx, "patient", found.patientId);
    const r = await tx.afitRecord.findUniqueOrThrow({ where: { id: params.id } });
    if (r.status !== "PENDING_REVIEW") throw new HttpError(409, "This reading has already been reviewed.", "ALREADY_REVIEWED");
    const done = await tx.afitRecord.update({ where: { id: r.id }, data: { status: body.decision, reviewedBy: user.id, reviewedAt: new Date(), reviewNote: body.note } });
    await audit(tx, user, { action: `AFIT_RECORD_${body.decision}`, entityType: "patient", entityId: r.patientId, detail: { recordId: r.id } });
    return view(done);
  });
});

api.post("/afit/imports/:id/review", { summary: "Confirm or reject every waiting reading from one import", body: reviewBody }, async ({ user, params, body }) => {
  const imp = await prisma.afitImport.findUnique({ where: { id: params.id }, select: { patientId: true } });
  if (!imp) throw new HttpError(404, "Import not found.");
  await mayReview(user, imp.patientId).catch(() => { throw new HttpError(404, "Import not found."); });
  return prisma.$transaction(async (tx) => {
    await lock(tx, "patient", imp.patientId);
    const where: Prisma.AfitRecordWhereInput = { importId: params.id, status: "PENDING_REVIEW" };
    const { count } = await tx.afitRecord.updateMany({ where, data: { status: body.decision, reviewedBy: user.id, reviewedAt: new Date(), reviewNote: body.note } });
    if (count) await audit(tx, user, { action: `AFIT_IMPORT_${body.decision}`, entityType: "patient", entityId: imp.patientId, detail: { importId: params.id, count } });
    return { reviewed: count };
  });
});

export default api.router;
