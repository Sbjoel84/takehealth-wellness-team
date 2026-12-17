import { Router, Request, Response } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { auth } from "../auth.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { logActivity } from "../lib/activity.js";
import { registrationLimit } from "../lib/rateLimit.js";
import { serviceTitle } from "../lib/catalog.js";
import {
  clientRecord,
  isUrgent,
  stableJson,
  syncBody,
  type AppointmentRequestData,
  type SyncItem,
} from "../lib/submissions.js";

// Endpoints for the TakeHealth mobile app. A signed-in person only ever reads and
// writes their own data here; admins review it through /api/app-submissions.
const router = Router();

const registerBody = z.object({
  fullName: z.string().trim().min(1).max(200),
  email: z.email().max(320),
  phone: z.string().trim().min(7).max(40),
  password: z.string().min(8).max(128),
  // Health data is only stored with explicit agreement.
  consent: z.literal(true),
});

// Public — create a login straight away, and a registration for an admin to approve.
router.post("/register", registrationLimit(), async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = registerBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: "Check your name, email, phone number and password, and agree to continue.",
      });
      return;
    }
    const { fullName, phone, password } = parsed.data;
    const email = parsed.data.email.toLowerCase();

    const [user, registration] = await Promise.all([
      prisma.user.findUnique({ where: { email } }),
      prisma.clientRegistration.findFirst({ where: { email } }),
    ]);
    if (user) {
      res.status(409).json({
        code: "EMAIL_TAKEN",
        message: "This email already has an account. Sign in instead.",
      });
      return;
    }
    if (registration) {
      res.status(409).json({
        code: "REGISTRATION_EXISTS",
        message:
          "This email is already registered on the TakeHealth website. You can sign in once the team approves it.",
      });
      return;
    }

    const created = await auth.api.signUpEmail({ body: { name: fullName, email, password } });
    try {
      const reg = await prisma.clientRegistration.create({
        data: { fullName, email, phone, source: "MOBILE_APP", consentedAt: new Date() },
      });
      await logActivity({
        type: "REGISTRATION_SUBMITTED",
        message: "Welcome to TakeHealth. Our team will review your registration.",
        userId: created.user.id,
        metadata: { registrationId: reg.id },
      });
    } catch (err) {
      // Without a registration no admin would ever see this person, so undo the login.
      await prisma.user.delete({ where: { id: created.user.id } });
      throw err;
    }
    res
      .status(201)
      .json({ token: created.token, user: { id: created.user.id, name: fullName, email } });
  } catch (err) {
    console.error("App registration failed:", (err as Error).message);
    res.status(500).json({ message: "Server error. Please try again." });
  }
});

router.use(requireAuth);

const registrationOf = (email: string) =>
  prisma.clientRegistration.findFirst({
    where: { email },
    orderBy: { createdAt: "desc" },
    select: { status: true, phone: true },
  });

/** What the phone shows for a visit request, from the admin's decision on it. */
function visitStatus(
  submission: { status: string; data: Prisma.JsonValue },
  appointment?: { status: string },
): string {
  const request = submission.data as unknown as AppointmentRequestData;
  if (request.cancelled || submission.status === "DECLINED") return "cancelled";
  if (!appointment) return submission.status === "NEW" ? "requested" : "awaiting_confirmation";
  return appointmentStatus(appointment.status);
}

/** An appointment's status in the app's words. */
function appointmentStatus(status: string): string {
  switch (status) {
    case "CONFIRMED":
      return "confirmed";
    case "RESCHEDULED":
      return "rescheduled";
    case "COMPLETED":
      return "completed";
    case "CANCELLED":
    case "NO_SHOW":
      return "cancelled";
    default:
      return "awaiting_confirmation";
  }
}

// Everything the phone needs to show this person's data, including on a new device.
router.get("/state", async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const [registration, submissions, activity, patient, unreadMessages] = await Promise.all([
      registrationOf(req.user!.email),
      prisma.appSubmission.findMany({
        where: { userId },
        orderBy: { capturedAt: "desc" },
        take: 2000,
      }),
      prisma.activityLog.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.patient.findUnique({ where: { userId } }),
      prisma.message.count({ where: { userId, fromStaff: true, readAt: null } }),
    ]);
    const ids = submissions.flatMap((s) => (s.appointmentId ? [s.appointmentId] : []));
    const [requested, teamVisits, source] = await Promise.all([
      prisma.appointment.findMany({
        where: { id: { in: ids } },
        include: { provider: { select: { name: true } } },
      }),
      // Visits the team arranged on the website. Those asked for in the app are in the
      // submissions, and bookings with a facility come from /api/client/bookings.
      patient
        ? prisma.appointment.findMany({
            where: { patientId: patient.id, facilityId: null, id: { notIn: ids } },
            include: { provider: { select: { name: true } } },
            orderBy: { scheduledAt: "desc" },
            take: 200,
          })
        : [],
      patient?.registrationId
        ? prisma.clientRegistration.findUnique({
            where: { id: patient.registrationId },
            select: { preferredTimes: true },
          })
        : null,
    ]);
    const appointments = new Map(requested.map((a) => [a.id, a]));

    res.json({
      user: { id: userId, name: req.user!.name, email: req.user!.email },
      registration,
      // What the website holds about them, to fill in what they have not told the app.
      record: patient ? clientRecord(patient, source?.preferredTimes) : null,
      visits: teamVisits.map((a) => ({
        id: a.id,
        status: appointmentStatus(a.status),
        scheduledAt: a.scheduledAt,
        providerName: a.provider.name,
        serviceId: a.serviceId,
        serviceTitle: serviceTitle(a.serviceId),
        cancelReason: a.cancelReason,
        createdAt: a.createdAt,
      })),
      unreadMessages,
      submissions: submissions.map((s) => {
        const appointment = s.appointmentId ? appointments.get(s.appointmentId) : undefined;
        return {
          kind: s.kind,
          ref: s.ref,
          data: s.data,
          message: s.clientMessage,
          ...(s.kind === "APPOINTMENT_REQUEST"
            ? {
                visit: {
                  status: visitStatus(s, appointment),
                  scheduledAt: appointment?.scheduledAt ?? null,
                  providerName: appointment?.provider.name ?? null,
                },
              }
            : {}),
        };
      }),
      activity: activity.map(({ id, type, message, createdAt }) => ({
        id,
        type,
        message,
        createdAt,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

/** Saves one item. Sending the same thing twice changes nothing. */
async function saveItem(userId: string, item: SyncItem) {
  const key = { userId_kind_ref: { userId, kind: item.kind, ref: item.ref } };
  const data = item.data as Prisma.InputJsonValue;
  const existing = await prisma.appSubmission.findUnique({ where: key });

  if (!existing) {
    // upsert, so two sends racing each other cannot create a duplicate
    await prisma.appSubmission.upsert({
      where: key,
      create: {
        userId,
        kind: item.kind,
        ref: item.ref,
        data,
        urgent: isUrgent(item),
        capturedAt: new Date(item.capturedAt),
      },
      update: {},
    });
    return;
  }
  if (stableJson(existing.data) === stableJson(data)) return;

  await prisma.$transaction(async (tx) => {
    // Changed since it was last reviewed, so it goes back to the admin's inbox.
    await tx.appSubmission.update({
      where: { id: existing.id },
      data: {
        data,
        urgent: isUrgent(item),
        capturedAt: new Date(item.capturedAt),
        status: "NEW",
        clientMessage: null,
        reviewedAt: null,
        reviewedBy: null,
      },
    });
    if (item.kind === "APPOINTMENT_REQUEST" && existing.appointmentId) {
      // Clients can withdraw or ask to move a visit, but not reopen a finished one.
      await tx.appointment.updateMany({
        where: {
          id: existing.appointmentId,
          status: { in: ["PENDING", "CONFIRMED", "RESCHEDULED"] },
        },
        data: item.data.cancelled
          ? { status: "CANCELLED", cancelReason: "Cancelled by the client in the app" }
          : { status: "PENDING" },
      });
    }
  });
}

router.post("/sync", async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = syncBody.safeParse(req.body);
    if (!parsed.success) {
      // Field paths only: the values are health data and must not reach the logs.
      const fields = parsed.error.issues.slice(0, 5).map((i) => i.path.join("."));
      console.error("App sync rejected:", fields.join(", "));
      res.status(400).json({ message: "Some information could not be read.", fields });
      return;
    }
    const { items } = parsed.data;
    const registration = await registrationOf(req.user!.email);
    if (
      registration?.status === "REJECTED" &&
      items.some((i) => i.kind !== "DELETION_REQUEST")
    ) {
      res.status(403).json({
        code: "REGISTRATION_REJECTED",
        message: "Your registration was not approved. Please contact TakeHealth.",
      });
      return;
    }
    for (const item of items) await saveItem(req.user!.id, item);
    res.json({ saved: items.length });
  } catch (err) {
    console.error("App sync failed:", (err as Error).message);
    res.status(500).json({ message: "Server error" });
  }
});

export default router;
