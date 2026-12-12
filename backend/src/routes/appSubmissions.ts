import { Router, Request, Response } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requireAdmin } from "../middleware/requireAuth.js";
import { logActivity } from "../lib/activity.js";
import type { AppointmentRequestData, ProfileData } from "../lib/submissions.js";

// Admin review of everything the mobile app collects.
const router = Router();
router.use(requireAdmin);

const when = (d: Date) =>
  d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

const userFields = {
  id: true,
  name: true,
  email: true,
  patient: { select: { id: true } },
} satisfies Prisma.UserSelect;

router.get("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const { status, kind, search } = req.query as Record<string, string | undefined>;

    const where: Prisma.AppSubmissionWhereInput = {
      ...(status ? { status } : {}),
      ...(kind ? { kind } : {}),
      ...(search
        ? {
            user: {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            },
          }
        : {}),
    };

    const [data, total, waiting, urgentWaiting] = await Promise.all([
      prisma.appSubmission.findMany({
        where,
        include: { user: { select: userFields } },
        orderBy: [{ urgent: "desc" }, { updatedAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.appSubmission.count({ where }),
      prisma.appSubmission.groupBy({ by: ["kind"], where: { status: "NEW" }, _count: true }),
      prisma.appSubmission.count({ where: { status: "NEW", urgent: true } }),
    ]);

    res.json({
      data,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      waiting: Object.fromEntries(waiting.map((w) => [w.kind, w._count])),
      urgentWaiting,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

const find = (id: string) =>
  prisma.appSubmission.findUnique({ where: { id }, include: { user: { select: userFields } } });

type Submission = NonNullable<Awaited<ReturnType<typeof find>>>;

/** Loads the submission first, so each action below only holds its own rules. */
const withSubmission =
  (run: (s: Submission, req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const submission = await find(req.params.id);
      if (!submission) {
        res.status(404).json({ message: "Not found" });
        return;
      }
      await run(submission, req, res);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: "Server error" });
    }
  };

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const reviewedBy = (req: Request) => ({
  reviewedAt: new Date(),
  reviewedBy: req.user?.id ?? null,
  ...(typeof req.body.notes === "string" ? { adminNotes: trimmed(req.body.notes) || null } : {}),
});

const NEEDS_APPROVAL =
  "Approve this person's registration first. That creates their client record.";

// Mark as reviewed, optionally with a message the client sees in the app.
router.post(
  "/:id/review",
  withSubmission(async (s, req, res) => {
    if (
      s.kind === "APPOINTMENT_REQUEST" &&
      !(s.data as unknown as AppointmentRequestData).cancelled
    ) {
      res.status(409).json({ message: "Confirm or decline a visit request instead." });
      return;
    }
    const message = trimmed(req.body.message);
    await prisma.appSubmission.update({
      where: { id: s.id },
      data: { status: "REVIEWED", clientMessage: message || null, ...reviewedBy(req) },
    });
    if (message) {
      await logActivity({
        type: "SUBMISSION_REVIEWED",
        message,
        userId: s.userId,
        patientId: s.user.patient?.id,
        metadata: { submissionId: s.id, kind: s.kind },
      });
    }
    res.json({ success: true });
  }),
);

// Copy an app profile onto the client record that the rest of the admin area uses.
router.post(
  "/:id/apply-profile",
  withSubmission(async (s, req, res) => {
    if (s.kind !== "PROFILE") {
      res.status(400).json({ message: "This is not a profile." });
      return;
    }
    if (!s.user.patient) {
      res.status(409).json({ message: NEEDS_APPROVAL });
      return;
    }
    const { profile, medical } = s.data as unknown as ProfileData;
    const labels = (items: { label: string; detail?: string }[]) =>
      items.map((i) => (i.detail ? `${i.label} (${i.detail})` : i.label));
    const history = (
      [
        ["Conditions", medical.conditions],
        ["Current medicines", medical.medications],
        ["History", medical.history],
        ["Procedures", medical.procedures],
        ["Family history", medical.familyHistory],
      ] as const
    )
      .filter(([, items]) => items.length)
      .map(([title, items]) => `${title}: ${labels(items).join("; ")}`)
      .join("\n");
    const [firstName, ...rest] = profile.fullName.trim().split(/\s+/);
    const gender = { female: "FEMALE", male: "MALE", non_binary: "OTHER" }[profile.gender];

    // Blank answers never wipe what is already on the record.
    await prisma.$transaction([
      prisma.patient.update({
        where: { id: s.user.patient.id },
        data: {
          ...(firstName ? { firstName, lastName: rest.join(" ") || "-" } : {}),
          ...(profile.phone ? { phone: profile.phone } : {}),
          ...(profile.dateOfBirth ? { dateOfBirth: new Date(profile.dateOfBirth) } : {}),
          ...(gender ? { gender } : {}),
          ...(profile.area ? { address: profile.area } : {}),
          ...(profile.emergencyContactName
            ? { emergencyContactName: profile.emergencyContactName }
            : {}),
          ...(profile.emergencyContactPhone
            ? { emergencyContactPhone: profile.emergencyContactPhone }
            : {}),
          ...(medical.allergies.length ? { allergies: labels(medical.allergies) } : {}),
          ...(history ? { medicalHistory: history } : {}),
        },
      }),
      prisma.appSubmission.update({
        where: { id: s.id },
        data: { status: "REVIEWED", ...reviewedBy(req) },
      }),
    ]);
    res.json({ success: true });
  }),
);

// Confirm a visit request: creates (or updates) the real appointment.
router.post(
  "/:id/confirm",
  withSubmission(async (s, req, res) => {
    if (s.kind !== "APPOINTMENT_REQUEST") {
      res.status(400).json({ message: "This is not a visit request." });
      return;
    }
    const request = s.data as unknown as AppointmentRequestData;
    if (request.cancelled) {
      res.status(409).json({ message: "The client has cancelled this request." });
      return;
    }
    if (!s.user.patient) {
      res.status(409).json({ message: NEEDS_APPROVAL });
      return;
    }
    const scheduledAt = new Date(req.body.scheduledAt);
    const provider = await prisma.healthServiceProvider.findUnique({
      where: { id: trimmed(req.body.providerId) },
    });
    if (!provider || Number.isNaN(scheduledAt.getTime())) {
      res.status(400).json({ message: "Choose a provider, a date and a time." });
      return;
    }

    const patientId = s.user.patient.id;
    const appointment = await prisma.$transaction(async (tx) => {
      const values = {
        providerId: provider.id,
        scheduledAt,
        status: "CONFIRMED",
        cancelReason: null,
      };
      // The earlier appointment may have been deleted from the Appointments page.
      const previous = s.appointmentId
        ? await tx.appointment.findUnique({ where: { id: s.appointmentId } })
        : null;
      const saved = previous
        ? await tx.appointment.update({ where: { id: previous.id }, data: values })
        : await tx.appointment.create({
            data: {
              ...values,
              patientId,
              userId: s.userId,
              notes: [
                request.reason,
                request.note,
                `Asked for ${request.facilityName} in the app`,
              ]
                .filter(Boolean)
                .join("\n"),
            },
          });
      await tx.appSubmission.update({
        where: { id: s.id },
        data: {
          status: "CONFIRMED",
          clientMessage: null,
          appointmentId: saved.id,
          ...reviewedBy(req),
        },
      });
      return saved;
    });

    await logActivity({
      type: "APPOINTMENT_CONFIRMED",
      message: `Your visit with ${provider.name} is confirmed for ${when(scheduledAt)}.`,
      userId: s.userId,
      patientId,
      metadata: { appointmentId: appointment.id },
    });
    res.json(appointment);
  }),
);

router.post(
  "/:id/decline",
  withSubmission(async (s, req, res) => {
    if (s.kind !== "APPOINTMENT_REQUEST") {
      res.status(400).json({ message: "This is not a visit request." });
      return;
    }
    const message = trimmed(req.body.message);
    if (!message) {
      res.status(400).json({ message: "Tell the client why, so they know what to do next." });
      return;
    }
    await prisma.$transaction([
      prisma.appSubmission.update({
        where: { id: s.id },
        data: { status: "DECLINED", clientMessage: message, ...reviewedBy(req) },
      }),
      prisma.appointment.updateMany({
        where: { id: s.appointmentId ?? "" },
        data: { status: "CANCELLED", cancelReason: message },
      }),
    ]);
    await logActivity({
      type: "APPOINTMENT_DECLINED",
      message: `We couldn't arrange your visit: ${message}`,
      userId: s.userId,
      patientId: s.user.patient?.id,
      metadata: { submissionId: s.id },
    });
    res.json({ success: true });
  }),
);

export default router;
