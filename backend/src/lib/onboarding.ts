import type { Response } from "express";
import type {
  Facility,
  OnboardingDocument,
  OnboardingRequirement,
  PartnerOrganisation,
  Prisma,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { audit, type Db } from "./audit.js";
import { day, filled, HttpError, SENT, text, type Actor } from "./http.js";

/** Everything facilities, insurers and merchants share: requirements, documents and review. */

export const EDITABLE = ["DRAFT", "INFO_REQUESTED", "REJECTED"];
const MAX_BYTES = 5 * 1024 * 1024;

export type Owner = { facilityId: string } | { partnerId: string };

/** Every document column except the file itself. */
export const documentFields = {
  id: true,
  requirementKey: true,
  label: true,
  fileName: true,
  mimeType: true,
  size: true,
  licenceNumber: true,
  issuer: true,
  expiresAt: true,
  status: true,
  reviewNote: true,
  reviewedAt: true,
  createdAt: true,
} satisfies Prisma.OnboardingDocumentSelect;
type DocumentInfo = Pick<OnboardingDocument, keyof typeof documentFields>;

/** The most specific requirement wins: a state's own rule replaces the general one. */
export async function requirementsFor(where: {
  subject: string;
  categoryCode?: string | null;
  state?: string | null;
}): Promise<OnboardingRequirement[]> {
  const rows = await prisma.onboardingRequirement.findMany({
    where: {
      active: true,
      subject: where.subject,
      AND: [
        { OR: [{ categoryCode: null }, { categoryCode: where.categoryCode ?? "" }] },
        { OR: [{ state: null }, { state: where.state ?? "" }] },
      ],
    },
    orderBy: { sortOrder: "asc" },
  });
  const weight = (r: OnboardingRequirement) => (r.state ? 2 : 0) + (r.categoryCode ? 1 : 0);
  const best = new Map<string, OnboardingRequirement>();
  for (const r of rows) {
    const current = best.get(r.key);
    if (!current || weight(r) > weight(current)) best.set(r.key, r);
  }
  return [...best.values()].sort((a, b) => a.sortOrder - b.sortOrder);
}

const inDate = (d: { expiresAt: Date | null }) => !d.expiresAt || d.expiresAt > new Date();

export function checklist(
  requirements: OnboardingRequirement[],
  documents: DocumentInfo[],
  answers: Record<string, string> = {},
) {
  const newestFirst = documents
    .filter((d) => d.status !== "REPLACED")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return requirements.map((r) => {
    const base = { key: r.key, kind: r.kind, label: r.label, help: r.help, required: r.required };
    if (r.kind === "FIELD") {
      return { ...base, state: answers[r.key]?.trim() ? "ANSWERED" : "MISSING", document: null };
    }
    const own = newestFirst.filter((d) => d.requirementKey === r.key);
    const document = own.find((d) => d.status === "VERIFIED" && inDate(d)) ?? own[0] ?? null;
    const state = !document ? "MISSING" : inDate(document) ? document.status : "EXPIRED";
    return { ...base, state, document };
  });
}
export type ChecklistItem = ReturnType<typeof checklist>[number];

const REQUIRED_FACILITY: [keyof Facility, string][] = [
  ["name", "Facility name"],
  ["registrationNumber", "Registration number"],
  ["categoryCode", "Category"],
  ["type", "Type"],
  ["ownershipType", "Ownership"],
  ["ownerName", "Owner's name"],
  ["contactName", "Contact person"],
  ["contactPhone", "Contact person's phone"],
  ["contactEmail", "Contact person's email"],
  ["phone", "Facility phone"],
  ["address", "Address"],
  ["state", "State"],
  ["lga", "Local government area"],
  ["lat", "Map location"],
];
const REQUIRED_PARTNER: [keyof PartnerOrganisation, string][] = [
  ["name", "Name"],
  ["registrationNumber", "Registration number"],
  ["contactName", "Contact person"],
  ["contactPhone", "Contact phone"],
  ["contactEmail", "Contact email"],
  ["address", "Address"],
  ["state", "State"],
];

const unmet = (items: ChecklistItem[]) =>
  items
    .filter((i) => i.required && ["MISSING", "REJECTED", "EXPIRED"].includes(i.state))
    .map((i) => i.label);

/** What is still missing before an application can be sent. */
export const missingForFacility = (f: Facility, items: ChecklistItem[], services: number): string[] => [
  ...REQUIRED_FACILITY.filter(([key]) => f[key] == null || f[key] === "").map(([, label]) => label),
  ...((f.hours as unknown[]).length ? [] : ["Opening hours"]),
  ...(services ? [] : ["At least one service"]),
  ...unmet(items),
];
export const missingForPartner = (p: PartnerOrganisation, items: ChecklistItem[]): string[] => [
  ...REQUIRED_PARTNER.filter(([key]) => !p[key]).map(([, label]) => label),
  ...unmet(items),
];

/** Required documents an admin has not yet verified. Nothing is approved while any remain. */
export const unverified = (items: ChecklistItem[]) =>
  items
    .filter((i) => i.required && i.kind !== "FIELD" && i.state !== "VERIFIED")
    .map((i) => i.label);

/* ---------------- documents ---------------- */

export const documentBody = z.object({
  requirementKey: filled(80),
  fileName: filled(200),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"], {
    error: "Upload a PDF, JPG, PNG or WEBP file",
  }),
  /** The file, base64 encoded. */
  data: z.string().min(1, "Choose a file"),
  licenceNumber: text(120).optional(),
  issuer: text(200).optional(),
  expiresAt: day.optional(),
});

const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  "application/pdf": (b) => b.subarray(0, 5).toString("latin1") === "%PDF-",
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b.subarray(1, 4).toString("latin1") === "PNG",
  "image/webp": (b) => b.subarray(8, 12).toString("latin1") === "WEBP",
};

const endOfDay = (date: string) => new Date(`${date}T23:59:59+01:00`);

export async function saveDocument(
  actor: Actor,
  owner: Owner,
  requirements: OnboardingRequirement[],
  body: z.infer<typeof documentBody>,
): Promise<DocumentInfo> {
  const requirement = requirements.find((r) => r.key === body.requirementKey && r.kind !== "FIELD");
  if (!requirement) throw new HttpError(400, "That document isn't one we ask for.");
  if (requirement.kind === "LICENCE" && (!body.licenceNumber || !body.expiresAt)) {
    throw new HttpError(400, "Add the licence number and its expiry date.");
  }
  const expiresAt = body.expiresAt ? endOfDay(body.expiresAt) : null;
  if (expiresAt && expiresAt < new Date()) throw new HttpError(400, "That licence has already expired.");

  const bytes = Buffer.from(body.data, "base64");
  if (bytes.length > MAX_BYTES) throw new HttpError(413, "Files must be 5 MB or smaller.");
  // The browser's word for the file type is not enough: check the file itself.
  if (!SIGNATURES[body.mimeType]!(bytes)) {
    throw new HttpError(400, "That file doesn't match its type. Save it again as a PDF or image.");
  }

  return prisma.$transaction(async (tx) => {
    // A verified licence stays in force until its renewal is verified.
    await tx.onboardingDocument.updateMany({
      where: { ...owner, requirementKey: requirement.key, status: { in: ["PENDING", "REJECTED"] } },
      data: { status: "REPLACED" },
    });
    const document = await tx.onboardingDocument.create({
      data: {
        ...owner,
        requirementKey: requirement.key,
        label: requirement.label,
        fileName: body.fileName.replace(/[^\w.\- ]/g, "_").slice(0, 120),
        mimeType: body.mimeType,
        size: bytes.length,
        data: bytes,
        licenceNumber: body.licenceNumber,
        issuer: body.issuer,
        expiresAt,
        uploadedBy: actor.id,
      },
      select: documentFields,
    });
    await audit(tx, actor, {
      action: "DOCUMENT_UPLOADED",
      entityType: "DOCUMENT",
      entityId: document.id,
      ...owner,
      detail: { label: document.label },
    });
    return document;
  });
}

/** Sends a private document, after the caller's right to it has been checked. */
export async function sendDocument(
  actor: Actor,
  res: Response,
  where: { id: string; facilityId?: string; partnerId?: string },
) {
  const d = await prisma.onboardingDocument.findFirst({ where });
  if (!d) throw new HttpError(404, "Document not found.");
  await audit(prisma, actor, {
    action: "DOCUMENT_VIEWED",
    entityType: "DOCUMENT",
    entityId: d.id,
    facilityId: d.facilityId,
    partnerId: d.partnerId,
  });
  res.setHeader("Content-Type", d.mimeType);
  res.setHeader("Content-Disposition", `inline; filename="${d.fileName}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(Buffer.from(d.data));
  return SENT;
}

/** The listing lasts as long as its first verified licence to run out. */
export async function refreshLicence(db: Db, owner: Owner): Promise<void> {
  const first = await db.onboardingDocument.findFirst({
    where: { ...owner, status: "VERIFIED", expiresAt: { not: null } },
    orderBy: { expiresAt: "asc" },
    select: { expiresAt: true },
  });
  const data = { licenceValidUntil: first?.expiresAt ?? null };
  if ("facilityId" in owner) await db.facility.update({ where: { id: owner.facilityId }, data });
  else await db.partnerOrganisation.update({ where: { id: owner.partnerId }, data });
}

/** Live means approved and with every verified licence in date. */
export const live = (now = new Date()) => ({
  status: "APPROVED",
  OR: [{ licenceValidUntil: null }, { licenceValidUntil: { gt: now } }],
});
export const isLive = (o: { status: string; licenceValidUntil: Date | null }) =>
  o.status === "APPROVED" && (!o.licenceValidUntil || o.licenceValidUntil > new Date());

/* ---------------- review ---------------- */

export const decisionBody = z.object({
  action: z.enum(["START_REVIEW", "REQUEST_INFO", "APPROVE", "REJECT", "SUSPEND", "REACTIVATE"]),
  /** Shown to the applicant. Needed unless the news is good. */
  message: text(2000).optional(),
  /** Seen by admins only. */
  notes: text(4000).optional(),
});
type Decision = z.infer<typeof decisionBody>;

const STEPS: Record<Decision["action"], { from: string[]; to: string; explain?: boolean }> = {
  START_REVIEW: { from: ["SUBMITTED"], to: "UNDER_REVIEW" },
  REQUEST_INFO: { from: ["SUBMITTED", "UNDER_REVIEW"], to: "INFO_REQUESTED", explain: true },
  APPROVE: { from: ["SUBMITTED", "UNDER_REVIEW"], to: "APPROVED" },
  REJECT: { from: ["SUBMITTED", "UNDER_REVIEW"], to: "REJECTED", explain: true },
  SUSPEND: { from: ["APPROVED"], to: "SUSPENDED", explain: true },
  REACTIVATE: { from: ["SUSPENDED"], to: "APPROVED" },
};

/** The status a decision leads to, or an error saying why it can't be made. */
export function decide(current: string, body: Decision, notVerified: string[]): string {
  const step = STEPS[body.action];
  if (!step.from.includes(current)) {
    const status = current.toLowerCase().replace("_", " ");
    throw new HttpError(409, `This can't be done while the status is "${status}".`);
  }
  if (step.explain && !body.message) {
    throw new HttpError(400, "Write a message so the applicant knows what to do next.");
  }
  if (step.to === "APPROVED" && notVerified.length) {
    throw new HttpError(409, `Verify these documents first: ${notVerified.join(", ")}.`, "NOT_VERIFIED");
  }
  return step.to;
}

export const DECISION_TEXT: Record<string, string> = {
  UNDER_REVIEW: "is being reviewed",
  INFO_REQUESTED: "needs more information",
  APPROVED: "is approved and can now be found on TakeHealth",
  REJECTED: "was not approved",
  SUSPENDED: "has been suspended",
};

export const reviewDocumentBody = z.object({
  status: z.enum(["VERIFIED", "REJECTED"]),
  note: text(1000).optional(),
  expiresAt: day.optional(),
});

export async function reviewDocument(actor: Actor, id: string, body: z.infer<typeof reviewDocumentBody>) {
  const d = await prisma.onboardingDocument.findUnique({
    where: { id },
    select: { ...documentFields, facilityId: true, partnerId: true },
  });
  if (!d) throw new HttpError(404, "Document not found.");
  if (d.status === "REPLACED") throw new HttpError(409, "A newer file has replaced this one.");
  if (body.status === "REJECTED" && !body.note) {
    throw new HttpError(400, "Say what is wrong with the document.");
  }
  const owner: Owner = d.facilityId ? { facilityId: d.facilityId } : { partnerId: d.partnerId! };
  const expiresAt = body.expiresAt ? endOfDay(body.expiresAt) : d.expiresAt;
  if (body.status === "VERIFIED" && expiresAt && expiresAt < new Date()) {
    throw new HttpError(409, "This licence has expired, so it can't be verified.");
  }
  return prisma.$transaction(async (tx) => {
    if (body.status === "VERIFIED") {
      await tx.onboardingDocument.updateMany({
        where: { ...owner, requirementKey: d.requirementKey, status: "VERIFIED", id: { not: id } },
        data: { status: "REPLACED" },
      });
    }
    const saved = await tx.onboardingDocument.update({
      where: { id },
      data: {
        status: body.status,
        reviewNote: body.note || null,
        expiresAt,
        remindedDays: null,
        reviewedBy: actor.id,
        reviewedAt: new Date(),
      },
      select: documentFields,
    });
    await refreshLicence(tx, owner);
    await audit(tx, actor, {
      action: `DOCUMENT_${body.status}`,
      entityType: "DOCUMENT",
      entityId: id,
      ...owner,
      detail: { label: d.label, note: body.note ?? null },
    });
    return saved;
  });
}

/** Checks the agreement the applicant accepted is the one TakeHealth publishes now. */
export function checkAgreement(current: { version: string } | null, accepted: string) {
  if (!current) {
    throw new HttpError(
      409,
      "TakeHealth hasn't published its provider agreement yet. Your draft is saved. Please try again later.",
      "NO_AGREEMENT",
    );
  }
  if (accepted !== current.version) {
    throw new HttpError(
      409,
      "The agreement has been updated. Read the new version, then accept it.",
      "AGREEMENT_CHANGED",
    );
  }
}
