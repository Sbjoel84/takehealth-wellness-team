/**
 * A person's rights over their own data (Nigeria Data Protection Act 2023): a copy of it, and a
 * request to have it deleted. Deletion is decided by a person, because some records, such as
 * payments, have to be kept by law.
 */
import { apiGroup, HttpError } from "../lib/http.js";
import { prisma } from "../db.js";
import { audit } from "../lib/audit.js";
import { ownView } from "../fitdesk/assessmentRoutes.js";

const api = apiGroup("/api/account", "My data", "user");

api.get("/export", { summary: "A copy of the data held about me" }, async ({ user, res }) => {
  const patient = await prisma.patient.findUnique({ where: { userId: user.id } });
  const patientId = patient?.id ?? "-none-";
  const where = { patientId };
  const [appointments, messages, documents, submissions, payments, attendance, membership, gymPayments, assessments, wellness, checkins, profile] =
    await Promise.all([
      prisma.appointment.findMany({ where, select: { reference: true, scheduledAt: true, type: true, status: true, duration: true } }),
      prisma.message.findMany({ where: { userId: user.id }, select: { fromStaff: true, content: true, createdAt: true } }),
      prisma.clientDocument.findMany({
        where: { patientId, OR: [{ uploadedByClient: true }, { sharedWithClient: true }] },
        select: { title: true, type: true, fileName: true, createdAt: true },
      }),
      prisma.appSubmission.findMany({ where: { userId: user.id }, select: { kind: true, data: true, capturedAt: true } }),
      prisma.transaction.findMany({
        where: { userId: user.id },
        select: { reference: true, description: true, amountKobo: true, status: true, createdAt: true },
      }),
      prisma.attendance.findMany({ where: { OR: [where, { userId: user.id }] }, select: { checkInAt: true, checkOutAt: true, method: true } }),
      prisma.membership.findUnique({
        where: { patientId },
        include: { cycles: { select: { planName: true, dueKobo: true, paidKobo: true, status: true, startsAt: true, endsAt: true } } },
      }),
      prisma.gymPayment.findMany({ where, select: { amountKobo: true, method: true, createdAt: true } }),
      prisma.fitnessAssessment.findMany({ where: { patientId, status: "COMPLETED" } }),
      prisma.wellnessEntry.findMany({ where }),
      prisma.progressCheckin.findMany({ where }),
      prisma.memberFitnessProfile.findUnique({ where: { patientId }, select: { heightCm: true, targetWeightKg: true, goal: true, allergies: true } }),
    ]);
  await audit(prisma, user, { action: "DATA_EXPORTED", entityType: "USER", entityId: user.id });
  const { pinHash: _secret, ...record } = patient ?? { pinHash: null };
  res.set("Cache-Control", "no-store").set("Content-Disposition", 'attachment; filename="my-takehealth-data.json"');
  return {
    createdAt: new Date().toISOString(),
    account: { name: user.name, email: user.email },
    clientRecord: patient ? record : null,
    appointments, messages, documents, appSubmissions: submissions, payments, attendance, membership, gymPayments,
    assessments: assessments.map(ownView), wellness, progressCheckins: checkins, fitnessProfile: profile,
    note: "Files you uploaded can be downloaded from your portal. To request anything not included here, contact us.",
  };
});

api.post("/deletion-request", { summary: "Ask for my account and data to be deleted", status: 201 }, async ({ user }) => {
  const key = { userId: user.id, kind: "DELETION_REQUEST", ref: "website" };
  const waiting = await prisma.appSubmission.findUnique({ where: { userId_kind_ref: key } });
  if (waiting?.status === "NEW") throw new HttpError(409, "Your request is already waiting. We'll be in touch.");
  const fresh = { data: { source: "website" }, status: "NEW", capturedAt: new Date() };
  await prisma.$transaction(async (tx) => {
    await tx.appSubmission.upsert({ where: { userId_kind_ref: key }, create: { ...key, ...fresh }, update: fresh });
    await audit(tx, user, { action: "DELETION_REQUESTED", entityType: "USER", entityId: user.id });
  });
});

export default api.router;
