import { Router, Request, Response } from "express";
import { prisma } from "../db.js";
import { auth } from "../auth.js";
import { requireAdmin } from "../middleware/requireAuth.js";
import { logActivity } from "../lib/activity.js";

const router = Router();

const RECEIPT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const RECEIPT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

// Every column except the stored password and the (large) receipt bytes.
const registrationListSelect = {
  id: true, fullName: true, email: true, phone: true, dateOfBirth: true,
  gender: true, maritalStatus: true, address: true, emergencyContact: true,
  emergencyPhone: true, serviceType: true, planId: true, allergies: true,
  medicalHistory: true, status: true, adminNotes: true, reviewedAt: true,
  reviewedBy: true, patientId: true, receiptMimeType: true, receiptFileName: true,
  receiptUploadedAt: true, source: true, createdAt: true, updatedAt: true,
} as const;

// Public — anyone can submit a registration intake
router.post("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      fullName, email, phone, dateOfBirth, gender, maritalStatus,
      address, emergencyContact, emergencyPhone, serviceType, planId,
      allergies, medicalHistory, password,
    } = req.body;

    if (!fullName || !email || !phone) {
      res.status(400).json({ success: false, message: "Full name, email and phone are required" });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      res.status(400).json({ success: false, message: "Enter a valid email address" });
      return;
    }

    if (password != null && String(password).length < 8) {
      res.status(400).json({ success: false, message: "Password must be at least 8 characters" });
      return;
    }

    const [existing, existingUser] = await Promise.all([
      prisma.clientRegistration.findFirst({ where: { email: normalizedEmail } }),
      prisma.user.findUnique({ where: { email: normalizedEmail } }),
    ]);

    // Someone who joined through the app already has an account, so this public
    // form must not overwrite their registration.
    if (existing?.status === "APPROVED" || existingUser) {
      res.status(409).json({ success: false, message: "This email is already registered and approved" });
      return;
    }

    const registrationData = {
      fullName: String(fullName).trim(),
      email: normalizedEmail,
      phone: String(phone).trim(),
      dateOfBirth: dateOfBirth || null,
      gender: gender || null,
      maritalStatus: maritalStatus || null,
      address: address || null,
      emergencyContact: emergencyContact || null,
      emergencyPhone: emergencyPhone || null,
      serviceType: serviceType || null,
      planId: planId || null,
      allergies: allergies || null,
      medicalHistory: medicalHistory || null,
      password: password ? String(password) : null,
      status: "PENDING",
    };

    if (existing) {
      const registration = await prisma.clientRegistration.update({
        where: { id: existing.id },
        data: { ...registrationData, reviewedAt: null, reviewedBy: null, adminNotes: null, patientId: null },
      });

      await logActivity({
        type: "REGISTRATION_SUBMITTED",
        message: `Registration updated for ${registration.serviceType || "wellness services"}.`,
        patientId: null,
        metadata: { registrationId: registration.id, email: registration.email },
      });

      res.status(200).json({
        success: true,
        message: "Registration updated. Our team will review your application within 24 hours.",
        data: { id: registration.id },
      });
      return;
    }

    const registration = await prisma.clientRegistration.create({
      data: registrationData,
    });

    await logActivity({
      type: "REGISTRATION_SUBMITTED",
      message: `Registration submitted for ${registration.serviceType || "wellness services"}.`,
      patientId: null,
      metadata: { registrationId: registration.id, email: registration.email },
    });

    res.status(201).json({
      success: true,
      message: "Registration submitted. Our team will review your application within 24 hours.",
      data: { id: registration.id },
    });
  } catch (err) {
    console.error("Registration error:", err);
    res.status(500).json({ success: false, message: "Server error. Please try again." });
  }
});

// Public — the client uploads a proof-of-payment receipt for their own pending
// registration. The registration id (an unguessable cuid) is only returned to
// the person who submitted the form.
router.post("/:id/receipt", async (req: Request, res: Response): Promise<void> => {
  try {
    const { fileName, mimeType, data } = req.body ?? {};

    if (typeof data !== "string" || !data || typeof mimeType !== "string") {
      res.status(400).json({ success: false, message: "Please choose a receipt file to upload" });
      return;
    }
    if (!RECEIPT_MIME_TYPES.includes(mimeType)) {
      res.status(400).json({ success: false, message: "Receipt must be a JPG, PNG, WEBP image or a PDF" });
      return;
    }

    const bytes = Buffer.from(data, "base64");
    if (bytes.length === 0) {
      res.status(400).json({ success: false, message: "The receipt file is empty" });
      return;
    }
    if (bytes.length > RECEIPT_MAX_BYTES) {
      res.status(413).json({ success: false, message: "Receipt must be 5 MB or smaller" });
      return;
    }

    const reg = await prisma.clientRegistration.findUnique({
      where: { id: req.params.id },
      select: { id: true, status: true, email: true },
    });
    if (!reg) {
      res.status(404).json({ success: false, message: "Registration not found" });
      return;
    }
    if (reg.status !== "PENDING") {
      res.status(409).json({ success: false, message: "This registration has already been reviewed. Please contact us directly." });
      return;
    }

    const safeName = typeof fileName === "string" && fileName.trim()
      ? fileName.trim().replace(/[^\w.\- ]/g, "_").slice(0, 120)
      : "receipt";

    await prisma.clientRegistration.update({
      where: { id: reg.id },
      data: {
        receiptData: bytes,
        receiptMimeType: mimeType,
        receiptFileName: safeName,
        receiptUploadedAt: new Date(),
      },
    });

    await logActivity({
      type: "RECEIPT_UPLOADED",
      message: "Payment receipt uploaded.",
      metadata: { registrationId: reg.id, email: reg.email },
    });

    res.json({ success: true, message: "Receipt uploaded. We'll confirm your payment within 24 hours." });
  } catch (err) {
    console.error("Receipt upload error:", err);
    res.status(500).json({ success: false, message: "Server error. Please try again." });
  }
});

// Admin — view/download a registration's payment receipt
router.get("/:id/receipt", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const reg = await prisma.clientRegistration.findUnique({
      where: { id: req.params.id },
      select: { receiptData: true, receiptMimeType: true, receiptFileName: true },
    });
    if (!reg?.receiptData) {
      res.status(404).json({ message: "No receipt uploaded for this registration" });
      return;
    }
    res.setHeader("Content-Type", reg.receiptMimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${reg.receiptFileName || "receipt"}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(Buffer.from(reg.receiptData));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin — list all registrations
router.get("/", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;

    const where: Record<string, unknown> = {};
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { fullName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ];
    }

    const [registrations, total] = await Promise.all([
      prisma.clientRegistration.findMany({
        where,
        select: registrationListSelect,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.clientRegistration.count({ where }),
    ]);

    res.json({ data: registrations, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin — approve a registration.
// Creates the login account (better-auth User, role CLIENT) + a linked Patient record,
// then clears the stored password. The client can log in from this point on.
router.post("/:id/approve", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const reg = await prisma.clientRegistration.findUnique({ where: { id: req.params.id } });
    if (!reg) { res.status(404).json({ message: "Registration not found" }); return; }
    if (reg.status !== "PENDING") { res.status(409).json({ message: "Registration already processed" }); return; }

    let user = await prisma.user.findUnique({ where: { email: reg.email } });

    // People who signed up in the mobile app already have a login with their own password.
    const password: string | undefined = reg.password || req.body.password || undefined;
    if (!user && (!password || password.length < 8)) {
      res.status(400).json({
        message: "No password on file for this registration. Provide a temporary `password` (min 8 chars) to create the account.",
      });
      return;
    }

    // ── 1. Ensure a login account exists ────────────────────────────────────
    if (!user) {
      try {
        await auth.api.signUpEmail({ body: { name: reg.fullName, email: reg.email, password: password! } });
      } catch (signUpErr) {
        // Treat "already exists" as recoverable; anything else is fatal.
        user = await prisma.user.findUnique({ where: { email: reg.email } });
        if (!user) {
          console.error("signUpEmail failed:", signUpErr);
          res.status(502).json({ message: "Could not create the login account. Please try again." });
          return;
        }
      }
      user = user || (await prisma.user.findUnique({ where: { email: reg.email } }));
    }
    if (!user) { res.status(500).json({ message: "Account creation did not complete" }); return; }

    await prisma.user.update({
      where: { id: user.id },
      data: { role: "CLIENT", emailVerified: true },
    });

    // ── 2. Create (or reuse) the Patient record ─────────────────────────────
    const nameParts = reg.fullName.trim().split(" ");
    const firstName = nameParts[0];
    const lastName = nameParts.slice(1).join(" ") || "-";

    let patient = await prisma.patient.findUnique({ where: { userId: user.id } });
    // Someone who booked a facility before approval already has a record, marked PENDING.
    if (!patient || patient.status === "PENDING") {
      const details = {
        registrationId: reg.id,
        firstName,
        lastName,
        email: reg.email,
        phone: reg.phone,
        dateOfBirth: reg.dateOfBirth ? new Date(reg.dateOfBirth) : null,
        gender: reg.gender?.toUpperCase() || "NOT_SPECIFIED",
        maritalStatus: reg.maritalStatus?.toUpperCase() || "NOT_SPECIFIED",
        allergies: reg.allergies ? reg.allergies.split(",").map((a) => a.trim()) : [],
        medicalHistory: reg.medicalHistory || null,
        emergencyContactName: reg.emergencyContact || null,
        emergencyContactPhone: reg.emergencyPhone || null,
        address: reg.address || null,
        serviceType: reg.serviceType || null,
        planId: reg.planId || null,
        status: "ACTIVE",
      };
      patient = patient
        ? await prisma.patient.update({ where: { id: patient.id }, data: details })
        : await prisma.patient.create({ data: { userId: user.id, ...details } });
    }

    // ── 3. Finalise the registration (and destroy the stored password) ──────
    await prisma.clientRegistration.update({
      where: { id: reg.id },
      data: {
        status: "APPROVED",
        reviewedAt: new Date(),
        reviewedBy: req.user?.id,
        adminNotes: req.body.notes || null,
        patientId: patient.id,
        password: null,
      },
    });

    await logActivity({
      type: "REGISTRATION_APPROVED",
      message: "Your registration was approved — welcome to takehealth! You can now sign in.",
      userId: user.id,
      patientId: patient.id,
    });

    res.json({ success: true, patient });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Admin — reject a registration
router.post("/:id/reject", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const reg = await prisma.clientRegistration.findUnique({ where: { id: req.params.id } });
    if (!reg) { res.status(404).json({ message: "Registration not found" }); return; }

    const data = await prisma.clientRegistration.update({
      where: { id: reg.id },
      data: { status: "REJECTED", reviewedAt: new Date(), reviewedBy: req.user?.id, adminNotes: req.body.notes || null },
      select: registrationListSelect,
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

export default router;
