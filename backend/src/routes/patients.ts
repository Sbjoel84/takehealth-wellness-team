import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin } from "../middleware/requireAuth.js";
import { ADMIN_ROLES, MAX_PASSWORD, MIN_PASSWORD, setPassword } from "../lib/accounts.js";
import { logActivity } from "../lib/activity.js";
import { everyWord } from "../lib/search.js";

// The only fields an edit may change, so a request can never move a record to another login.
const text = z.string().trim().max(5000).nullable().transform((v) => v || null);
const patientEdit = z
  .object({
    firstName: z.string().trim().min(1).max(200),
    lastName: z.string().trim().min(1).max(200),
    email: text.transform((v) => v?.toLowerCase() ?? null),
    phone: text,
    dateOfBirth: z.union([z.literal("").transform(() => null), z.null(), z.string().min(1).pipe(z.coerce.date())]),
    gender: text.transform((v) => v ?? "NOT_SPECIFIED"),
    maritalStatus: text.transform((v) => v ?? "NOT_SPECIFIED"),
    bloodType: text,
    allergies: z.array(z.string().trim().max(200)).max(100),
    medicalHistory: text,
    emergencyContactName: text,
    emergencyContactPhone: text,
    address: text,
    serviceType: text,
    planId: text,
    status: z.enum(["ACTIVE", "INACTIVE", "PAUSED", "COMPLETED", "CANCELLED"]),
  })
  .partial();

const router = Router();
// Other people's records. Clients read their own through /api/me and /api/app.
router.use(requireAdmin);

router.get("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const search = req.query.search as string | undefined;

    const where = {
      AND: everyWord(search, (word) => [
        { firstName: word },
        { lastName: word },
        { email: word },
        { phone: word },
      ]),
    };

    const [patients, total] = await Promise.all([
      prisma.patient.findMany({
        where,
        include: { assignedProvider: { select: { id: true, name: true, type: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.patient.count({ where }),
    ]);

    res.json({ data: patients, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.get("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const patient = await prisma.patient.findUnique({
      where: { id: req.params.id },
      include: {
        appointments: {
          include: { provider: { select: { name: true, type: true } } },
          orderBy: { scheduledAt: "desc" },
          take: 10,
        },
      },
    });
    if (!patient) { res.status(404).json({ message: "Patient not found" }); return; }
    res.json(patient);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.post("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      firstName, lastName, dateOfBirth, gender, maritalStatus, phone, email,
      bloodType, allergies, medicalHistory, emergencyContactName,
      emergencyContactPhone, address, serviceType, planId,
    } = req.body;

    if (!firstName || !lastName) {
      res.status(400).json({ message: "First name and last name are required" });
      return;
    }

    const patient = await prisma.patient.create({
      data: {
        firstName,
        lastName,
        email: email?.toLowerCase().trim() || null,
        phone: phone || null,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
        gender: gender || "NOT_SPECIFIED",
        maritalStatus: maritalStatus || "NOT_SPECIFIED",
        bloodType: bloodType || null,
        allergies: Array.isArray(allergies) ? allergies : allergies ? [allergies] : [],
        medicalHistory: medicalHistory || null,
        emergencyContactName: emergencyContactName || null,
        emergencyContactPhone: emergencyContactPhone || null,
        address: address || null,
        serviceType: serviceType || null,
        planId: planId || null,
      },
    });

    res.status(201).json(patient);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin — assign (or clear) the instructor / service provider for a client.
router.patch("/:id/assign-provider", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const { providerId } = req.body as { providerId?: string | null };

    const patient = await prisma.patient.findUnique({ where: { id: req.params.id } });
    if (!patient) { res.status(404).json({ message: "Patient not found" }); return; }

    let provider = null;
    if (providerId) {
      provider = await prisma.healthServiceProvider.findUnique({ where: { id: providerId } });
      if (!provider) { res.status(404).json({ message: "Provider not found" }); return; }
    }

    const updated = await prisma.patient.update({
      where: { id: patient.id },
      data: { assignedProviderId: providerId || null },
      include: { assignedProvider: true },
    });

    if (provider) {
      await logActivity({
        type: "PROVIDER_ASSIGNED",
        message: `You've been matched with ${provider.name}${provider.specialty ? ` (${provider.specialty})` : ""}.`,
        userId: patient.userId,
        patientId: patient.id,
        metadata: { providerId: provider.id },
      });
    }

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.patch("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: req.params.id } });
    if (!patient) { res.status(404).json({ message: "Patient not found" }); return; }

    const parsed = patientEdit.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: `Check the ${parsed.error.issues[0].path.join(".") || "details"} and try again.` });
      return;
    }

    const updated = await prisma.patient.update({
      where: { id: req.params.id },
      data: parsed.data,
    });
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin — give a client a new password, for when they forget it and call or write in.
router.post("/:id/password", async (req: Request, res: Response): Promise<void> => {
  try {
    const password = req.body?.password;
    if (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
      res.status(400).json({ message: `Password must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters` });
      return;
    }
    const patient = await prisma.patient.findUnique({
      where: { id: req.params.id },
      include: { user: { select: { id: true, role: true } } },
    });
    if (!patient) { res.status(404).json({ message: "Patient not found" }); return; }
    if (!patient.user) {
      res.status(409).json({ message: "This client has no login yet. They need to register on the website or the app first." });
      return;
    }
    // Otherwise one member of staff could take over another's login from here.
    if (ADMIN_ROLES.includes(patient.user.role)) {
      res.status(403).json({ message: "Admin passwords can't be changed here." });
      return;
    }
    await setPassword(patient.user.id, password);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.delete("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: req.params.id } });
    if (!patient) { res.status(404).json({ message: "Patient not found" }); return; }

    await prisma.patient.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

export default router;
