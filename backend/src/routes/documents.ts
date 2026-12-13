import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth } from "../middleware/requireAuth.js";
import { logActivity } from "../lib/activity.js";
import { everyWord } from "../lib/search.js";
import { readFile, sendFile } from "../lib/receipts.js";

const TYPES = [
  "MEDICAL_RECORD", "LAB_RESULT", "PRESCRIPTION", "ID_VERIFICATION",
  "INSURANCE_DOC", "CONSENT_FORM", "PHOTO", "OTHER",
] as const;
const details = z.object({
  title: z.string().trim().min(1).max(200),
  type: z.enum(TYPES).default("OTHER"),
});

// Keeps one client from filling the database, which also holds everybody's records.
const MAX_CLIENT_UPLOADS = 30;

// Every column except the (large) file itself.
const listed = {
  id: true, patientId: true, title: true, type: true, fileName: true, mimeType: true, size: true,
  uploadedByClient: true, sharedWithClient: true, verifiedAt: true, createdAt: true,
} as const;

const fail = (res: Response, err: unknown) => {
  console.error("Documents:", err);
  res.status(500).json({ message: "Server error" });
};

// ─── Staff ───────────────────────────────────────────────────────────────────

export const adminDocuments = Router();
adminDocuments.use(requireAdmin);

adminDocuments.get("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 20, 1), 100);
    const { patientId, type, status, search } = req.query as Record<string, string | undefined>;
    const where = {
      ...(patientId ? { patientId } : {}),
      ...(type ? { type } : {}),
      ...(status === "verified" ? { verifiedAt: { not: null } } : {}),
      ...(status === "pending" ? { verifiedAt: null } : {}),
      AND: everyWord(search, (word) => [
        { title: word },
        { fileName: word },
        { patient: { firstName: word } },
        { patient: { lastName: word } },
        { patient: { email: word } },
      ]),
    };
    const [data, total, all, pending, medical] = await Promise.all([
      prisma.clientDocument.findMany({
        where,
        select: {
          ...listed,
          patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.clientDocument.count({ where }),
      prisma.clientDocument.count(),
      prisma.clientDocument.count({ where: { verifiedAt: null } }),
      prisma.clientDocument.count({ where: { type: "MEDICAL_RECORD" } }),
    ]);
    res.json({
      data,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      totals: { all, pending, verified: all - pending, medical },
    });
  } catch (err) {
    fail(res, err);
  }
});

const tellClient = async (documentId: string, type: "DOCUMENT_SHARED" | "DOCUMENT_VERIFIED") => {
  const doc = await prisma.clientDocument.findUnique({
    where: { id: documentId },
    select: { title: true, patient: { select: { id: true, userId: true } } },
  });
  if (!doc?.patient?.userId) return;
  await logActivity({
    type,
    message:
      type === "DOCUMENT_SHARED"
        ? `Your team shared a document with you: ${doc.title}.`
        : `Your document "${doc.title}" was checked and accepted.`,
    userId: doc.patient.userId,
    patientId: doc.patient.id,
    metadata: { documentId },
  });
};

adminDocuments.post("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = details.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Enter a title and choose a document type." }); return; }
    const upload = readFile(req.body, "document");
    if (!upload.file) { res.status(upload.status).json({ message: upload.error }); return; }

    const patientId = req.body.patientId ? String(req.body.patientId) : null;
    if (patientId && !(await prisma.patient.findUnique({ where: { id: patientId }, select: { id: true } }))) {
      res.status(404).json({ message: "Client not found" });
      return;
    }
    const sharedWithClient = !!patientId && req.body.sharedWithClient === true;

    const doc = await prisma.clientDocument.create({
      data: {
        ...parsed.data,
        ...upload.file,
        patientId,
        sharedWithClient,
        uploadedById: req.user!.id,
        // Staff have seen what they upload, so there is nothing left to check.
        verifiedAt: new Date(),
        verifiedBy: req.user!.id,
      },
      select: listed,
    });
    if (sharedWithClient) await tellClient(doc.id, "DOCUMENT_SHARED");
    res.status(201).json(doc);
  } catch (err) {
    fail(res, err);
  }
});

adminDocuments.get("/:id/file", async (req: Request, res: Response): Promise<void> => {
  try {
    const doc = await prisma.clientDocument.findUnique({
      where: { id: req.params.id },
      select: { data: true, mimeType: true, fileName: true },
    });
    if (!doc) { res.status(404).json({ message: "Document not found" }); return; }
    sendFile(res, doc);
  } catch (err) {
    fail(res, err);
  }
});

// Mark as checked (or not), and share with the client (or stop sharing).
const change = z.object({ verified: z.boolean(), sharedWithClient: z.boolean() }).partial();

adminDocuments.patch("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = change.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Nothing to change." }); return; }
    const { verified, sharedWithClient } = parsed.data;

    const before = await prisma.clientDocument.findUnique({ where: { id: req.params.id }, select: listed });
    if (!before) { res.status(404).json({ message: "Document not found" }); return; }
    if (sharedWithClient && !before.patientId) {
      res.status(409).json({ message: "This document doesn't belong to a client." });
      return;
    }

    const doc = await prisma.clientDocument.update({
      where: { id: before.id },
      data: {
        ...(verified === undefined
          ? {}
          : verified
            ? { verifiedAt: new Date(), verifiedBy: req.user!.id }
            : { verifiedAt: null, verifiedBy: null }),
        ...(sharedWithClient === undefined ? {} : { sharedWithClient }),
      },
      select: listed,
    });
    if (verified && !before.verifiedAt && before.uploadedByClient) await tellClient(doc.id, "DOCUMENT_VERIFIED");
    if (sharedWithClient && !before.sharedWithClient && !before.uploadedByClient) {
      await tellClient(doc.id, "DOCUMENT_SHARED");
    }
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

adminDocuments.delete("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const { count } = await prisma.clientDocument.deleteMany({ where: { id: req.params.id } });
    if (!count) { res.status(404).json({ message: "Document not found" }); return; }
    res.status(204).send();
  } catch (err) {
    fail(res, err);
  }
});

// ─── Clients, for their own documents only ───────────────────────────────────

export const myDocuments = Router();
myDocuments.use(requireAuth);

const visibleTo = (userId: string) => ({
  patient: { userId },
  OR: [{ uploadedByClient: true }, { sharedWithClient: true }],
});

myDocuments.get("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const data = await prisma.clientDocument.findMany({
      where: visibleTo(req.user!.id),
      select: listed,
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({ data });
  } catch (err) {
    fail(res, err);
  }
});

myDocuments.post("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const patient = await prisma.patient.findUnique({
      where: { userId: req.user!.id },
      select: { id: true },
    });
    if (!patient) {
      res.status(403).json({ message: "You can add documents once your registration is approved." });
      return;
    }
    const parsed = details.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Enter a title and choose a document type." }); return; }
    const upload = readFile(req.body, "document");
    if (!upload.file) { res.status(upload.status).json({ message: upload.error }); return; }

    const uploaded = await prisma.clientDocument.count({ where: { patientId: patient.id, uploadedByClient: true } });
    if (uploaded >= MAX_CLIENT_UPLOADS) {
      res.status(409).json({ message: `You can keep up to ${MAX_CLIENT_UPLOADS} documents. Remove one first, or message your team.` });
      return;
    }

    const doc = await prisma.clientDocument.create({
      data: {
        ...parsed.data,
        ...upload.file,
        patientId: patient.id,
        uploadedByClient: true,
        uploadedById: req.user!.id,
      },
      select: listed,
    });
    res.status(201).json(doc);
  } catch (err) {
    fail(res, err);
  }
});

myDocuments.get("/:id/file", async (req: Request, res: Response): Promise<void> => {
  try {
    const doc = await prisma.clientDocument.findFirst({
      where: { id: req.params.id, ...visibleTo(req.user!.id) },
      select: { data: true, mimeType: true, fileName: true },
    });
    if (!doc) { res.status(404).json({ message: "Document not found" }); return; }
    sendFile(res, doc);
  } catch (err) {
    fail(res, err);
  }
});

// Once the team has accepted a document it is part of the record, so only they can remove it.
myDocuments.delete("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const { count } = await prisma.clientDocument.deleteMany({
      where: {
        id: req.params.id,
        patient: { userId: req.user!.id },
        uploadedByClient: true,
        verifiedAt: null,
      },
    });
    if (!count) { res.status(409).json({ message: "This document can't be removed. Message your team for help." }); return; }
    res.status(204).send();
  } catch (err) {
    fail(res, err);
  }
});
