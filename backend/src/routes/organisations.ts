import type { PartnerOrganisation } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { logActivity } from "../lib/activity.js";
import { audit } from "../lib/audit.js";
import { apiGroup, day, filled, HttpError, kobo, reference, text, type Actor } from "../lib/http.js";
import {
  checkAgreement,
  checklist,
  documentBody,
  documentFields,
  EDITABLE,
  isLive,
  missingForPartner,
  requirementsFor,
  saveDocument,
  sendDocument,
} from "../lib/onboarding.js";
import { owedTo } from "../lib/payments.js";
import { getSetting } from "../lib/settings.js";
import { bankBody } from "./partner.js";

// Insurers, HMOs and merchants. Only the account that registered one can open it.
const api = apiGroup("/api/partner/organisations", "Insurers and merchants", "user");

async function own(user: Actor, id: string, kind?: "INSURANCE" | "MERCHANT"): Promise<PartnerOrganisation> {
  const p = await prisma.partnerOrganisation.findFirst({ where: { id, ownerId: user.id } });
  if (!p) throw new HttpError(404, "Organisation not found.");
  if (kind) {
    if ((kind === "MERCHANT") !== (p.kind === "MERCHANT")) throw new HttpError(404, "Not found.");
    if (!isLive(p)) throw new HttpError(403, "This opens once TakeHealth has approved your organisation.", "NOT_APPROVED");
  }
  return p;
}

export async function organisationApplication(p: PartnerOrganisation) {
  const [requirements, documents, agreement] = await Promise.all([
    requirementsFor({ subject: p.kind, state: p.state }),
    prisma.onboardingDocument.findMany({ where: { partnerId: p.id }, select: documentFields }),
    getSetting("agreement"),
  ]);
  const items = checklist(requirements, documents);
  return { checklist: items, missing: missingForPartner(p, items), agreementVersion: agreement?.version ?? null };
}

const forOwner = ({ adminNotes: _n, reviewedBy: _r, bankAccountNumber, ...p }: PartnerOrganisation) => ({
  ...p,
  bankAccountNumber: bankAccountNumber ? `••••••${bankAccountNumber.slice(-4)}` : null,
  listed: isLive(p),
  editable: EDITABLE.includes(p.status),
});

/* ---------------- registration ---------------- */

api.get("/", { summary: "Organisations I registered" }, async ({ user }) => ({
  data: (await prisma.partnerOrganisation.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: "asc" } })).map(
    forOwner,
  ),
}));

api.post(
  "/",
  {
    summary: "Start registering an insurer, HMO or merchant",
    status: 201,
    body: z.object({ kind: z.enum(["INSURER", "HMO", "MERCHANT"]), name: filled(200) }),
  },
  async ({ user, body }) => {
    const drafts = await prisma.partnerOrganisation.count({ where: { ownerId: user.id, status: "DRAFT" } });
    if (drafts >= 5) throw new HttpError(409, "You have several unfinished applications. Finish one of those first.");
    return prisma.$transaction(async (tx) => {
      const p = await tx.partnerOrganisation.create({
        data: { ...body, ownerId: user.id, reference: reference("ORG", 8) },
      });
      await audit(tx, user, { action: "ORGANISATION_CREATED", entityType: "ORGANISATION", entityId: p.id, partnerId: p.id });
      return forOwner(p);
    });
  },
);

api.get("/:id", { summary: "One of my organisations, with its checklist" }, async ({ user, params }) => {
  const p = await own(user, params.id!);
  return { ...forOwner(p), ...(await organisationApplication(p)) };
});

const optional = (max: number) => text(max).nullish();
export const organisationPatch = z.object({
  name: filled(200).optional(),
  registrationNumber: optional(80),
  contactName: optional(200),
  contactPhone: optional(40),
  contactEmail: z.email().max(320).nullish().or(z.literal("").transform(() => null)),
  website: z.url({ protocol: /^https?$/ }).max(300).nullish().or(z.literal("").transform(() => null)),
  address: optional(500),
  state: optional(60),
  description: optional(3000),
});

api.patch("/:id", { summary: "Save the application", body: organisationPatch }, async ({ user, params, body }) => {
  const p = await own(user, params.id!);
  if (!EDITABLE.includes(p.status)) {
    throw new HttpError(409, "These details are fixed once sent. Contact TakeHealth to change them.", "LOCKED");
  }
  const saved = await prisma.partnerOrganisation.update({ where: { id: p.id }, data: body });
  return { ...forOwner(saved), ...(await organisationApplication(saved)) };
});

api.post(
  "/:id/submit",
  { summary: "Accept the agreement and send the application", body: z.object({ agreementVersion: filled(40), accepted: z.literal(true) }) },
  async ({ user, params, body }) => {
    const p = await own(user, params.id!);
    if (!EDITABLE.includes(p.status)) throw new HttpError(409, "This application has already been sent.");
    checkAgreement(await getSetting("agreement"), body.agreementVersion);
    const { missing } = await organisationApplication(p);
    if (missing.length) throw new HttpError(409, `Still needed: ${missing.join(", ")}.`, "INCOMPLETE", { missing });
    await prisma.$transaction([
      prisma.partnerOrganisation.update({
        where: { id: p.id },
        data: {
          status: "SUBMITTED",
          submittedAt: new Date(),
          agreementVersion: body.agreementVersion,
          agreementAcceptedAt: new Date(),
        },
      }),
      audit(prisma, user, {
        action: "ORGANISATION_SUBMITTED",
        entityType: "ORGANISATION",
        entityId: p.id,
        partnerId: p.id,
        detail: { agreementVersion: body.agreementVersion },
      }),
    ]);
  },
);

api.post("/:id/documents", { summary: "Upload a document", status: 201, body: documentBody }, async ({ user, params, body }) => {
  const p = await own(user, params.id!);
  if (["SUBMITTED", "UNDER_REVIEW"].includes(p.status)) {
    throw new HttpError(409, "Your application is being reviewed, so documents can't change now.", "LOCKED");
  }
  return saveDocument(user, { partnerId: p.id }, await requirementsFor({ subject: p.kind, state: p.state }), body);
});

api.get("/:id/documents/:documentId", { summary: "Open a document" }, async ({ user, params, res }) => {
  const p = await own(user, params.id!);
  return sendDocument(user, res, { id: params.documentId!, partnerId: p.id });
});

/* ---------------- insurers and HMOs ---------------- */

const planBody = z.object({
  name: filled(200),
  code: text(60).nullish(),
  description: text(2000).nullish(),
  coverage: z.array(filled(200)).max(100).optional(),
  active: z.boolean().optional(),
});

api.get("/:id/insurance", { summary: "Plans, network, members, checks, claims and totals" }, async ({ user, params }) => {
  const p = await own(user, params.id!, "INSURANCE");
  const where = { partnerId: p.id };
  const facility = { select: { id: true, name: true, state: true, reference: true } };
  const member = { select: { holderName: true, memberNumber: true } };
  const [plans, networks, members, eligibility, claims, totals] = await Promise.all([
    prisma.insurancePlan.findMany({ where, orderBy: { name: "asc" } }),
    prisma.networkMembership.findMany({ where, include: { facility }, orderBy: { createdAt: "desc" } }),
    prisma.clientInsurance.findMany({
      where,
      select: {
        id: true,
        memberNumber: true,
        holderName: true,
        validUntil: true,
        status: true,
        reviewNote: true,
        plan: { select: { name: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 500,
    }),
    prisma.eligibilityCheck.findMany({
      where: { clientInsurance: where },
      include: { facility, clientInsurance: member },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.insuranceClaim.findMany({
      where,
      include: { facility, clientInsurance: member },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.insuranceClaim.groupBy({ by: ["status"], where, _count: true, _sum: { amountKobo: true, approvedKobo: true } }),
  ]);
  return {
    plans,
    networks,
    members,
    eligibility,
    claims,
    report: totals.map((t) => ({
      status: t.status,
      count: t._count,
      claimedKobo: t._sum.amountKobo ?? 0,
      approvedKobo: t._sum.approvedKobo ?? 0,
    })),
  };
});

api.post("/:id/plans", { summary: "Add an insurance plan", status: 201, body: planBody }, async ({ user, params, body }) => {
  const p = await own(user, params.id!, "INSURANCE");
  return prisma.insurancePlan.create({ data: { ...body, partnerId: p.id } });
});

api.patch("/:id/plans/:planId", { summary: "Change an insurance plan", body: planBody.partial() }, async ({ user, params, body }) => {
  const p = await own(user, params.id!, "INSURANCE");
  const { count } = await prisma.insurancePlan.updateMany({ where: { id: params.planId, partnerId: p.id }, data: body });
  if (!count) throw new HttpError(404, "Plan not found.");
});

export const networkDecision = z
  .object({
    status: z.enum(["VERIFIED", "REJECTED", "ENDED"]),
    /** What shows this is true, such as a letter or certificate and its date. */
    evidence: text(1000).optional(),
    expiresAt: day.nullish(),
  })
  .refine((b) => b.status !== "VERIFIED" || !!b.evidence, {
    path: ["evidence"],
    message: "Say what evidence shows this accreditation",
  });

export async function decideNetwork(
  actor: Actor,
  where: { id: string; partnerId?: string },
  body: z.infer<typeof networkDecision>,
) {
  const row = await prisma.networkMembership.findFirst({ where, include: { partner: true } });
  if (!row) throw new HttpError(404, "Network record not found.");
  await prisma.$transaction([
    prisma.networkMembership.update({
      where: { id: row.id },
      data: {
        status: body.status,
        ...(body.evidence ? { evidence: body.evidence } : {}),
        expiresAt: body.expiresAt ? new Date(`${body.expiresAt}T23:59:59+01:00`) : null,
        verifiedBy: actor.id,
        verifiedAt: new Date(),
      },
    }),
    audit(prisma, actor, {
      action: `NETWORK_${body.status}`,
      entityType: "NETWORK",
      entityId: row.id,
      facilityId: row.facilityId,
      partnerId: row.partnerId,
      detail: { insurer: row.partner.name, evidence: body.evidence ?? null },
    }),
  ]);
}

api.post("/:id/networks/:networkId", { summary: "Confirm, refuse or end a facility's accreditation", body: networkDecision }, async ({ user, params, body }) => {
  const p = await own(user, params.id!, "INSURANCE");
  await decideNetwork(user, { id: params.networkId!, partnerId: p.id }, body);
});

api.post(
  "/:id/members/:memberId",
  {
    summary: "Confirm or refuse a client's membership",
    body: z.object({ status: z.enum(["VERIFIED", "REJECTED"]), note: text(500).optional(), validUntil: day.nullish() }),
  },
  async ({ user, params, body }) => {
    const p = await own(user, params.id!, "INSURANCE");
    const member = await prisma.clientInsurance.findFirst({ where: { id: params.memberId, partnerId: p.id } });
    if (!member) throw new HttpError(404, "Member not found.");
    await prisma.$transaction([
      prisma.clientInsurance.update({
        where: { id: member.id },
        data: {
          status: body.status,
          reviewNote: body.note ?? null,
          ...(body.validUntil ? { validUntil: new Date(`${body.validUntil}T23:59:59+01:00`) } : {}),
        },
      }),
      audit(prisma, user, { action: `MEMBER_${body.status}`, entityType: "MEMBER", entityId: member.id, partnerId: p.id }),
    ]);
    await logActivity({
      type: "INSURANCE_UPDATED",
      message:
        body.status === "VERIFIED"
          ? `${p.name} confirmed your insurance.`
          : `${p.name} couldn't confirm your insurance${body.note ? `: ${body.note}` : ""}.`,
      userId: member.userId,
    });
  },
);

api.post(
  "/:id/eligibility/:checkId",
  {
    summary: "Answer an eligibility check",
    body: z.object({ status: z.enum(["ELIGIBLE", "NOT_ELIGIBLE"]), note: text(500).optional() }),
  },
  async ({ user, params, body }) => {
    const p = await own(user, params.id!, "INSURANCE");
    const check = await prisma.eligibilityCheck.findFirst({
      where: { id: params.checkId, clientInsurance: { partnerId: p.id } },
      include: { clientInsurance: true, facility: true },
    });
    if (!check) throw new HttpError(404, "Check not found.");
    if (check.status !== "PENDING") throw new HttpError(409, "This has already been answered.");
    if (body.status === "ELIGIBLE" && check.clientInsurance.status !== "VERIFIED") {
      throw new HttpError(409, "Confirm this client's membership first.");
    }
    await prisma.eligibilityCheck.update({
      where: { id: check.id },
      data: { ...body, decidedBy: user.id, decidedAt: new Date() },
    });
    await logActivity({
      type: "INSURANCE_UPDATED",
      message: `${p.name} says ${check.service} at ${check.facility.name} is ${body.status === "ELIGIBLE" ? "covered" : "not covered"}.`,
      userId: check.clientInsurance.userId,
    });
  },
);

const CLAIM_FROM: Record<string, string[]> = {
  IN_REVIEW: ["SUBMITTED"],
  APPROVED: ["SUBMITTED", "IN_REVIEW"],
  REJECTED: ["SUBMITTED", "IN_REVIEW"],
  PAID: ["APPROVED"],
};

api.post(
  "/:id/claims/:claimId",
  {
    summary: "Move a claim on",
    body: z.object({
      status: z.enum(["IN_REVIEW", "APPROVED", "REJECTED", "PAID"]),
      approvedKobo: kobo.optional(),
      note: text(1000).optional(),
    }),
  },
  async ({ user, params, body }) => {
    const p = await own(user, params.id!, "INSURANCE");
    const claim = await prisma.insuranceClaim.findFirst({ where: { id: params.claimId, partnerId: p.id } });
    if (!claim) throw new HttpError(404, "Claim not found.");
    const approved = body.status === "APPROVED" ? (body.approvedKobo ?? claim.amountKobo) : undefined;
    if (approved != null && approved > claim.amountKobo) throw new HttpError(400, "You can't approve more than was claimed.");
    if (body.status === "REJECTED" && !body.note) throw new HttpError(400, "Say why the claim is refused.");
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.insuranceClaim.updateMany({
        where: { id: claim.id, status: { in: CLAIM_FROM[body.status] } },
        data: { status: body.status, approvedKobo: approved, decidedBy: user.id, ...(body.note ? { note: body.note } : {}) },
      });
      if (!count) throw new HttpError(409, "This claim can't move to that status.");
      await audit(tx, user, {
        action: `CLAIM_${body.status}`,
        entityType: "CLAIM",
        entityId: claim.id,
        facilityId: claim.facilityId,
        partnerId: p.id,
        detail: { approvedKobo: approved ?? null },
      });
    });
  },
);

/* ---------------- merchants ---------------- */

const productBody = z.object({
  name: filled(200),
  category: z.enum(["MEDICAL_EQUIPMENT", "WELLNESS"]),
  description: text(3000).nullish(),
  priceKobo: kobo.min(1),
  stock: z.number().int().min(0).max(1_000_000),
});

api.get("/:id/shop", { summary: "Products, orders, balance and settlements" }, async ({ user, params }) => {
  const p = await own(user, params.id!, "MERCHANT");
  const where = { partnerId: p.id };
  const [products, orders, owedKobo, settlements] = await Promise.all([
    prisma.product.findMany({ where, orderBy: { name: "asc" } }),
    prisma.productOrder.findMany({
      where: { ...where, status: { not: "PENDING_PAYMENT" } },
      include: { items: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    owedTo(prisma, where),
    prisma.settlement.findMany({ where: { ...where, status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return { products, orders, owedKobo, settlements };
});

api.post("/:id/products", { summary: "Add a product. TakeHealth checks it before it is shown.", status: 201, body: productBody }, async ({ user, params, body }) => {
  const p = await own(user, params.id!, "MERCHANT");
  return prisma.product.create({ data: { ...body, partnerId: p.id } });
});

api.patch(
  "/:id/products/:productId",
  { summary: "Change a product", body: productBody.partial().extend({ hidden: z.boolean().optional() }) },
  async ({ user, params, body: { hidden, ...body } }) => {
    const p = await own(user, params.id!, "MERCHANT");
    const product = await prisma.product.findFirst({ where: { id: params.productId, partnerId: p.id } });
    if (!product) throw new HttpError(404, "Product not found.");
    // Price and stock can change freely. What the product is has to be checked again.
    const described = (["name", "category", "description"] as const).some(
      (k) => body[k] !== undefined && body[k] !== product[k],
    );
    let status = product.status;
    if (hidden && status === "ACTIVE") status = "HIDDEN";
    else if (hidden === false && status === "HIDDEN") status = "ACTIVE";
    if (described) status = "PENDING_REVIEW";
    return prisma.product.update({ where: { id: product.id }, data: { ...body, status } });
  },
);

api.post(
  "/:id/orders/:orderId",
  { summary: "Mark an order as sent or delivered", body: z.object({ status: z.enum(["SHIPPED", "DELIVERED"]) }) },
  async ({ user, params, body }) => {
    const p = await own(user, params.id!, "MERCHANT");
    const order = await prisma.productOrder.findFirst({ where: { id: params.orderId, partnerId: p.id } });
    if (!order) throw new HttpError(404, "Order not found.");
    const { count } = await prisma.productOrder.updateMany({
      where: { id: order.id, status: body.status === "SHIPPED" ? "PAID" : "SHIPPED" },
      data: { status: body.status },
    });
    if (!count) throw new HttpError(409, "This order can't move to that status.");
    await logActivity({
      type: "ORDER_UPDATED",
      message: `Your order ${order.reference} from ${p.name} was ${body.status === "SHIPPED" ? "sent" : "delivered"}.`,
      userId: order.userId,
      metadata: { orderId: order.id },
    });
  },
);

api.put("/:id/bank", { summary: "Where settlements are paid", body: bankBody }, async ({ user, params, body }) => {
  const p = await own(user, params.id!, "MERCHANT");
  await prisma.$transaction([
    prisma.partnerOrganisation.update({ where: { id: p.id }, data: body }),
    audit(prisma, user, {
      action: "BANK_DETAILS_CHANGED",
      entityType: "ORGANISATION",
      entityId: p.id,
      partnerId: p.id,
      detail: { bankName: body.bankName, endsWith: body.bankAccountNumber.slice(-4) },
    }),
  ]);
});

export default api.router;
