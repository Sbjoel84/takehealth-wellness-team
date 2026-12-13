import { Router, Request, Response } from "express";
import { prisma } from "../db.js";
import { requireAdmin } from "../middleware/requireAuth.js";

const router = Router();
// Other people's records. Clients read their own through /api/me and /api/app.
router.use(requireAdmin);

// How much is waiting for staff in each part of the admin area, for the menu badges.
router.get("/counts", async (_req: Request, res: Response): Promise<void> => {
  try {
    const [registrations, appSubmissions, planOrders, messages, enquiries, documents] = await Promise.all([
      prisma.clientRegistration.count({ where: { status: "PENDING" } }),
      prisma.appSubmission.count({ where: { status: "NEW" } }),
      prisma.planOrder.count({ where: { status: "PAYMENT_SUBMITTED" } }),
      prisma.message.count({ where: { fromStaff: false, readAt: null } }),
      prisma.enquiry.count({ where: { handledAt: null } }),
      prisma.clientDocument.count({ where: { uploadedByClient: true, verifiedAt: null } }),
    ]);
    res.json({ registrations, appSubmissions, planOrders, messages, enquiries, documents });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.get("/overview", async (req: Request, res: Response): Promise<void> => {
  try {
    const now = new Date();
    // "New" figures cover the chosen period and are compared with the one before it.
    const from = new Date(String(req.query.from ?? ""));
    const periodStart =
      !isNaN(from.getTime()) && from < now ? from : new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const previousStart = new Date(2 * periodStart.getTime() - now.getTime());

    const [
      totalUsers,
      totalPatients,
      newPatients,
      prevPeriodPatients,
      totalProviders,
      activeProviders,
      pendingProviders,
      totalAppointments,
      newAppointments,
      prevAppointments,
      confirmedAppointments,
      completedAppointments,
      prevCompletedAppointments,
      cancelledAppointments,
      pendingAppointments,
      noShowAppointments,
      pendingRegistrations,
      newAppSubmissions,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.patient.count(),
      prisma.patient.count({ where: { createdAt: { gte: periodStart } } }),
      prisma.patient.count({ where: { createdAt: { gte: previousStart, lt: periodStart } } }),
      prisma.healthServiceProvider.count(),
      prisma.healthServiceProvider.count({ where: { status: "ACTIVE" } }),
      prisma.healthServiceProvider.count({ where: { status: "PENDING" } }),
      prisma.appointment.count(),
      prisma.appointment.count({ where: { createdAt: { gte: periodStart } } }),
      prisma.appointment.count({ where: { createdAt: { gte: previousStart, lt: periodStart } } }),
      prisma.appointment.count({ where: { status: "CONFIRMED" } }),
      prisma.appointment.count({ where: { status: "COMPLETED" } }),
      prisma.appointment.count({ where: { status: "COMPLETED", updatedAt: { gte: previousStart, lt: periodStart } } }),
      prisma.appointment.count({ where: { status: "CANCELLED" } }),
      prisma.appointment.count({ where: { status: "PENDING" } }),
      prisma.appointment.count({ where: { status: "NO_SHOW" } }),
      prisma.clientRegistration.count({ where: { status: "PENDING" } }),
      prisma.appSubmission.count({ where: { status: "NEW" } }),
    ]);

    const completionRate = totalAppointments > 0 ? Math.round((completedAppointments / totalAppointments) * 100) : 0;
    const cancellationRate = totalAppointments > 0 ? Math.round((cancelledAppointments / totalAppointments) * 100) : 0;
    const noShowRate = totalAppointments > 0 ? Math.round((noShowAppointments / totalAppointments) * 100) : 0;

    const delta = (current: number, prev: number) =>
      prev === 0 ? 0 : Math.round(((current - prev) / prev) * 100);

    res.json({
      generatedAt: now.toISOString(),
      pendingRegistrations,
      newAppSubmissions,
      overview: {
        window: { from: periodStart.toISOString(), to: now.toISOString() },
        users: { total: totalUsers, active: totalUsers, new: newPatients, newDelta: delta(newPatients, prevPeriodPatients) },
        patients: { total: totalPatients, new: newPatients, newDelta: delta(newPatients, prevPeriodPatients) },
        providers: { total: totalProviders, active: activeProviders, pendingVerification: pendingProviders },
        appointments: {
          total: totalAppointments,
          new: newAppointments,
          newDelta: delta(newAppointments, prevAppointments),
          confirmed: confirmedAppointments,
          completed: completedAppointments,
          completedDelta: delta(completedAppointments, prevCompletedAppointments),
          cancelled: cancelledAppointments,
          pending: pendingAppointments,
          noShow: noShowAppointments,
          completionRate,
          cancellationRate,
          noShowRate,
        },
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.get("/upcoming-appointments", async (_req: Request, res: Response): Promise<void> => {
  try {
    const appointments = await prisma.appointment.findMany({
      where: {
        scheduledAt: { gte: new Date() },
        status: { in: ["PENDING", "CONFIRMED"] },
      },
      include: {
        patient: { select: { firstName: true, lastName: true, phone: true } },
        provider: { select: { name: true } },
      },
      orderBy: { scheduledAt: "asc" },
      take: 10,
    });
    res.json(appointments);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.get("/recent-activity", async (_req: Request, res: Response): Promise<void> => {
  try {
    const [recentPatients, recentAppointments, recentRegistrations] = await Promise.all([
      prisma.patient.findMany({ orderBy: { createdAt: "desc" }, take: 5, select: { id: true, firstName: true, lastName: true, createdAt: true, serviceType: true } }),
      prisma.appointment.findMany({ orderBy: { createdAt: "desc" }, take: 5, include: { patient: { select: { firstName: true, lastName: true } } } }),
      prisma.clientRegistration.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, fullName: true, email: true, serviceType: true, createdAt: true } }),
    ]);
    res.json({ recentPatients, recentAppointments, recentRegistrations });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

export default router;
