import type { Facility, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { logActivity } from "../lib/activity.js";
import { audit, type Db } from "../lib/audit.js";
import { apiGroup, filled, flag, HttpError, meta, paging, skipTake, text, type Actor } from "../lib/http.js";
import {
  DECISION_TEXT,
  decide,
  decisionBody,
  documentFields,
  isLive,
  reviewDocument,
  reviewDocumentBody,
  sendDocument,
  unverified,
} from "../lib/onboarding.js";
import { getSetting, settingSchemas, type SettingKey } from "../lib/settings.js";
import { DAY } from "../lib/subscriptions.js";
import { decideNetwork, networkDecision, organisationApplication, organisationPatch } from "./organisations.js";
import { applicationOf, facilityPatch } from "./partner.js";

// Review and management by TakeHealth's own team.
const api = apiGroup("/api/admin", "Admin: facilities", "admin");

const has = (value: string) => ({ contains: value, mode: "insensitive" as const });
const STATUSES = ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED", "REJECTED", "SUSPENDED"] as const;

/* ---------------- facilities ---------------- */

api.get(
  "/facilities",
  {
    summary: "Applications and facilities",
    query: z.object({
      ...paging,
      status: z.enum(STATUSES).optional(),
      search: text(120).optional(),
      category: text(40).optional(),
      state: text(60).optional(),
      /** A licence that has expired or will within this many days. */
      expiringDays: z.coerce.number().int().min(0).max(365).optional(),
      /** Live facilities with a renewed document waiting to be checked. */
      newDocuments: flag.optional(),
    }),
  },
  async ({ query: q }) => {
    const where: Prisma.FacilityWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.category ? { categoryCode: q.category } : {}),
      ...(q.state ? { state: q.state } : {}),
      ...(q.search ? { OR: [{ name: has(q.search) }, { reference: has(q.search) }, { contactEmail: has(q.search) }] } : {}),
      ...(q.expiringDays != null
        ? { status: "APPROVED", licenceValidUntil: { lte: new Date(Date.now() + q.expiringDays * DAY) } }
        : {}),
      ...(q.newDocuments
        ? { status: { in: ["APPROVED", "SUSPENDED"] }, documents: { some: { status: "PENDING" } } }
        : {}),
    };
    const [rows, total, counts] = await Promise.all([
      prisma.facility.findMany({
        where,
        include: {
          category: { select: { name: true } },
          parent: { select: { id: true, name: true } },
          _count: { select: { branches: true, documents: { where: { status: "PENDING" } } } },
        },
        orderBy: [{ submittedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
        ...skipTake(q),
      }),
      prisma.facility.count({ where }),
      prisma.facility.groupBy({ by: ["status"], _count: true }),
    ]);
    return {
      data: rows.map((f) => ({
        id: f.id,
        reference: f.reference,
        name: f.name,
        category: f.category?.name ?? null,
        type: f.type,
        city: f.city,
        state: f.state,
        status: f.status,
        listed: isLive(f),
        licenceValidUntil: f.licenceValidUntil,
        submittedAt: f.submittedAt,
        parent: f.parent,
        branches: f._count.branches,
        documentsToCheck: f._count.documents,
      })),
      meta: meta(q, total),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    };
  },
);

const facilityOr404 = async (id: string) => {
  const f = await prisma.facility.findUnique({ where: { id } });
  if (!f) throw new HttpError(404, "Facility not found.");
  return f;
};

const history = (where: Prisma.AuditLogWhereInput) =>
  prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take: 100 });

api.get("/facilities/:id", { summary: "Everything about a facility" }, async ({ params }) => {
  const f = await facilityOr404(params.id!);
  const [application, documents, staff, branches, services, networks, log, parent] = await Promise.all([
    applicationOf(f),
    prisma.onboardingDocument.findMany({ where: { facilityId: f.id }, select: documentFields, orderBy: { createdAt: "desc" } }),
    prisma.facilityStaff.findMany({
      where: { facilityId: f.id },
      select: { id: true, isOwner: true, permissions: true, user: { select: { name: true, email: true } } },
    }),
    prisma.facility.findMany({ where: { parentId: f.id }, select: { id: true, name: true, status: true, city: true, state: true } }),
    prisma.facilityService.findMany({ where: { facilityId: f.id }, orderBy: { name: "asc" } }),
    prisma.networkMembership.findMany({ where: { facilityId: f.id }, include: { partner: { select: { id: true, name: true } } } }),
    history({ facilityId: f.id }),
    f.parentId ? prisma.facility.findUnique({ where: { id: f.parentId }, select: { id: true, name: true } }) : null,
  ]);
  const { bankAccountNumber, ...rest } = f;
  return {
    ...rest,
    bankAccountNumber: bankAccountNumber ? `••••••${bankAccountNumber.slice(-4)}` : null,
    listed: isLive(f),
    unverified: unverified(application.checklist),
    ...application,
    documents,
    staff,
    branches,
    services,
    networks,
    history: log,
    parent,
  };
});

api.patch("/facilities/:id", { summary: "Correct a facility's details", body: facilityPatch }, async ({ user, params, body }) => {
  const f = await facilityOr404(params.id!);
  const { categoryCode, ...data } = body;
  if (categoryCode && !(await prisma.facilityCategory.findUnique({ where: { code: categoryCode } }))) {
    throw new HttpError(400, "Choose a category from the list.");
  }
  await prisma.$transaction(async (tx) => {
    const saved = await tx.facility.update({
      where: { id: f.id },
      data: {
        ...data,
        ...(categoryCode !== undefined
          ? { category: categoryCode ? { connect: { code: categoryCode } } : { disconnect: true } }
          : {}),
      },
    });
    await syncProvider(tx, saved);
    await audit(tx, user, {
      action: "FACILITY_CORRECTED",
      entityType: "FACILITY",
      entityId: f.id,
      facilityId: f.id,
      detail: { fields: Object.keys(body).filter((k) => body[k as keyof typeof body] !== undefined) },
    });
  });
});

/** Keeps the provider record behind a facility's appointments in step with it. */
async function syncProvider(db: Db, f: Facility): Promise<void> {
  if (!f.providerId && f.status !== "APPROVED") return;
  const data = {
    name: f.name,
    phone: f.phone,
    type: "FACILITY",
    specialty: f.type,
    location: [f.city, f.state].filter(Boolean).join(", ") || null,
    status: f.status === "APPROVED" ? "ACTIVE" : "INACTIVE",
  };
  if (f.providerId) await db.healthServiceProvider.update({ where: { id: f.providerId }, data });
  else {
    const provider = await db.healthServiceProvider.create({ data });
    await db.facility.update({ where: { id: f.id }, data: { providerId: provider.id } });
  }
}

api.post(
  "/facilities/:id/decision",
  { summary: "Review, ask for more, approve, reject, suspend or reactivate", body: decisionBody },
  async ({ user, params, body }) => {
    const f = await facilityOr404(params.id!);
    const application = await applicationOf(f);
    const status = decide(f.status, body, unverified(application.checklist));
    if (status === "APPROVED") {
      if (application.missing.length) {
        throw new HttpError(409, `Still needed: ${application.missing.join(", ")}.`, "INCOMPLETE");
      }
      if (f.parentId) {
        const parent = await facilityOr404(f.parentId);
        if (parent.status !== "APPROVED") throw new HttpError(409, "Approve the main facility before its branches.");
      }
    }
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.facility.updateMany({
        where: { id: f.id, status: f.status },
        data: {
          status,
          reviewedAt: new Date(),
          reviewedBy: user.id,
          reviewMessage: body.message || null,
          ...(body.notes !== undefined ? { adminNotes: body.notes || null } : {}),
          ...(status === "APPROVED" && !f.approvedAt ? { approvedAt: new Date() } : {}),
        },
      });
      if (!count) throw new HttpError(409, "Someone else has just changed this. Refresh and look again.");
      await syncProvider(tx, await tx.facility.findUniqueOrThrow({ where: { id: f.id } }));
      await audit(tx, user, {
        action: `FACILITY_${body.action}`,
        entityType: "FACILITY",
        entityId: f.id,
        facilityId: f.id,
        detail: { from: f.status, to: status, message: body.message ?? null },
      });
    });
    const owners = await prisma.facilityStaff.findMany({ where: { facilityId: f.id, isOwner: true } });
    for (const { userId } of owners) {
      await logActivity({
        type: "APPLICATION_UPDATED",
        message: `${f.name} ${DECISION_TEXT[status]}${body.message ? `: ${body.message}` : "."}`,
        userId,
        metadata: { facilityId: f.id },
      });
    }
    return { status };
  },
);

/* ---------------- documents ---------------- */

api.get("/documents/:id", { summary: "Open a document. The view is recorded." }, ({ user, params, res }) =>
  sendDocument(user, res, { id: params.id! }),
);
api.post("/documents/:id", { summary: "Verify or reject a document", body: reviewDocumentBody }, ({ user, params, body }) =>
  reviewDocument(user, params.id!, body),
);

/* ---------------- insurers and merchants ---------------- */

api.get(
  "/organisations",
  {
    summary: "Insurers, HMOs and merchants",
    query: z.object({
      ...paging,
      kind: z.enum(["INSURER", "HMO", "MERCHANT"]).optional(),
      status: z.enum(STATUSES).optional(),
      search: text(120).optional(),
    }),
  },
  async ({ query: q }) => {
    const where: Prisma.PartnerOrganisationWhereInput = {
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ name: has(q.search) }, { reference: has(q.search) }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.partnerOrganisation.findMany({ where, orderBy: { updatedAt: "desc" }, ...skipTake(q) }),
      prisma.partnerOrganisation.count({ where }),
    ]);
    return {
      data: rows.map((p) => ({
        id: p.id,
        reference: p.reference,
        kind: p.kind,
        name: p.name,
        state: p.state,
        status: p.status,
        listed: isLive(p),
        licenceValidUntil: p.licenceValidUntil,
        submittedAt: p.submittedAt,
      })),
      meta: meta(q, total),
    };
  },
);

const organisationOr404 = async (id: string) => {
  const p = await prisma.partnerOrganisation.findUnique({ where: { id } });
  if (!p) throw new HttpError(404, "Organisation not found.");
  return p;
};

api.get("/organisations/:id", { summary: "Everything about an organisation" }, async ({ params }) => {
  const p = await organisationOr404(params.id!);
  const [application, documents, owner, log] = await Promise.all([
    organisationApplication(p),
    prisma.onboardingDocument.findMany({ where: { partnerId: p.id }, select: documentFields, orderBy: { createdAt: "desc" } }),
    prisma.user.findUnique({ where: { id: p.ownerId }, select: { name: true, email: true } }),
    history({ partnerId: p.id }),
  ]);
  return {
    ...p,
    bankAccountNumber: p.bankAccountNumber ? `••••••${p.bankAccountNumber.slice(-4)}` : null,
    listed: isLive(p),
    unverified: unverified(application.checklist),
    ...application,
    documents,
    owner,
    history: log,
  };
});

api.patch("/organisations/:id", { summary: "Correct an organisation's details", body: organisationPatch }, async ({ user, params, body }) => {
  const p = await organisationOr404(params.id!);
  await prisma.$transaction([
    prisma.partnerOrganisation.update({ where: { id: p.id }, data: body }),
    audit(prisma, user, {
      action: "ORGANISATION_CORRECTED",
      entityType: "ORGANISATION",
      entityId: p.id,
      partnerId: p.id,
      detail: { fields: Object.keys(body) },
    }),
  ]);
});

api.post("/organisations/:id/decision", { summary: "Review an organisation", body: decisionBody }, async ({ user, params, body }) => {
  const p = await organisationOr404(params.id!);
  const { checklist, missing } = await organisationApplication(p);
  const status = decide(p.status, body, unverified(checklist));
  if (status === "APPROVED" && missing.length) {
    throw new HttpError(409, `Still needed: ${missing.join(", ")}.`, "INCOMPLETE");
  }
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.partnerOrganisation.updateMany({
      where: { id: p.id, status: p.status },
      data: {
        status,
        reviewedAt: new Date(),
        reviewedBy: user.id,
        reviewMessage: body.message || null,
        ...(body.notes !== undefined ? { adminNotes: body.notes || null } : {}),
        ...(status === "APPROVED" && !p.approvedAt ? { approvedAt: new Date() } : {}),
      },
    });
    if (!count) throw new HttpError(409, "Someone else has just changed this. Refresh and look again.");
    await audit(tx, user, {
      action: `ORGANISATION_${body.action}`,
      entityType: "ORGANISATION",
      entityId: p.id,
      partnerId: p.id,
      detail: { from: p.status, to: status, message: body.message ?? null },
    });
  });
  await logActivity({
    type: "APPLICATION_UPDATED",
    message: `${p.name} ${DECISION_TEXT[status]}${body.message ? `: ${body.message}` : "."}`,
    userId: p.ownerId,
    metadata: { partnerId: p.id },
  });
  return { status };
});

api.post("/networks/:id", { summary: "Confirm, refuse or end an accreditation", body: networkDecision }, ({ user, params, body }) =>
  decideNetwork(user, { id: params.id! }, body),
);

/* ---------------- products ---------------- */

api.get("/products", { summary: "Products waiting to be checked", query: z.object(paging) }, async ({ query: q }) => {
  const where = { status: "PENDING_REVIEW" };
  const [data, total] = await Promise.all([
    prisma.product.findMany({ where, include: { partner: { select: { id: true, name: true } } }, orderBy: { updatedAt: "asc" }, ...skipTake(q) }),
    prisma.product.count({ where }),
  ]);
  return { data, meta: meta(q, total) };
});

api.post(
  "/products/:id",
  { summary: "Approve or reject a product", body: z.object({ status: z.enum(["ACTIVE", "REJECTED"]), note: text(500).optional() }) },
  async ({ user, params, body }) => {
    const product = await prisma.product.findUnique({ where: { id: params.id } });
    if (!product) throw new HttpError(404, "Product not found.");
    if (body.status === "REJECTED" && !body.note) throw new HttpError(400, "Say why, so the merchant can fix it.");
    await prisma.$transaction([
      prisma.product.update({ where: { id: product.id }, data: { status: body.status, reviewNote: body.note ?? null } }),
      audit(prisma, user, {
        action: `PRODUCT_${body.status}`,
        entityType: "PRODUCT",
        entityId: product.id,
        partnerId: product.partnerId,
        detail: { name: product.name, note: body.note ?? null },
      }),
    ]);
  },
);

/* ---------------- what applicants are asked for ---------------- */

const requirementBody = z.object({
  subject: z.enum(["FACILITY", "INSURER", "HMO", "MERCHANT"]),
  kind: z.enum(["DOCUMENT", "LICENCE", "FIELD"]),
  key: z.string().regex(/^[a-z0-9_]{2,60}$/, "Use lower-case letters, numbers and _"),
  label: filled(200),
  help: text(500).nullish(),
  categoryCode: text(40).nullish(),
  state: text(60).nullish(),
  required: z.boolean(),
  active: z.boolean(),
});

api.get("/requirements", { summary: "Every onboarding requirement" }, async () => ({
  data: await prisma.onboardingRequirement.findMany({ orderBy: [{ subject: "asc" }, { sortOrder: "asc" }] }),
}));

const requirementAudit = (db: Db, user: Actor, id: string, body: object) =>
  audit(db, user, {
    action: "REQUIREMENT_SAVED",
    entityType: "REQUIREMENT",
    entityId: id,
    detail: body as Prisma.InputJsonObject,
  });

api.post("/requirements", { summary: "Add a requirement", status: 201, access: "money-admin", body: requirementBody }, ({ user, body }) =>
  prisma.$transaction(async (tx) => {
    const last = await tx.onboardingRequirement.aggregate({ _max: { sortOrder: true } });
    const row = await tx.onboardingRequirement.create({
      data: { ...body, categoryCode: body.categoryCode || null, state: body.state || null, sortOrder: (last._max.sortOrder ?? 0) + 1 },
    });
    await requirementAudit(tx, user, row.id, body);
    return row;
  }),
);

api.patch("/requirements/:id", { summary: "Change a requirement", access: "money-admin", body: requirementBody.partial() }, ({ user, params, body }) =>
  prisma.$transaction(async (tx) => {
    const row = await tx.onboardingRequirement.update({ where: { id: params.id }, data: body });
    await requirementAudit(tx, user, row.id, body);
    return row;
  }),
);

const categoryBody = z.object({
  name: filled(100),
  group: z.enum(["HEALTHCARE", "WELLNESS"]),
  types: z.array(filled(100)).max(50),
  active: z.boolean(),
});
api.put("/categories/:code", { summary: "Add or change a facility category", access: "money-admin", body: categoryBody }, async ({ user, params, body }) => {
  const code = params.code!.toUpperCase();
  if (!/^[A-Z0-9_]{2,40}$/.test(code)) throw new HttpError(400, "Use letters, numbers and _ for the code.");
  return prisma.$transaction(async (tx) => {
    const sortOrder = await tx.facilityCategory.count();
    const row = await tx.facilityCategory.upsert({ where: { code }, create: { code, ...body, sortOrder }, update: body });
    await audit(tx, user, { action: "CATEGORY_SAVED", entityType: "CATEGORY", entityId: code, detail: body });
    return row;
  });
});

/* ---------------- settings ---------------- */

api.get("/settings", { summary: "Agreement, booking and reminder settings" }, async () => ({
  agreement: await getSetting("agreement"),
  booking: await getSetting("booking"),
  licenceReminders: await getSetting("licenceReminders"),
}));

api.put("/settings/:key", { summary: "Change a setting", access: "money-admin", body: z.record(z.string(), z.unknown()) }, async ({ user, params, body }) => {
  const key = params.key as SettingKey;
  if (!Object.hasOwn(settingSchemas, key)) throw new HttpError(404, "Setting not found.");
  const parsed = settingSchemas[key].safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new HttpError(400, `Check "${issue.path.join(".")}": ${issue.message}`, "INVALID");
  }
  if (key === "agreement") {
    const current = await getSetting("agreement");
    const next = parsed.data as NonNullable<typeof current>;
    const changed =
      current &&
      (current.providerAgreement !== next.providerAgreement || current.serviceLevelAgreement !== next.serviceLevelAgreement);
    // People accepted a version by name, so its words must never change under them.
    if (changed && current.version === next.version) {
      throw new HttpError(409, "Give the new wording a new version.", "SAME_VERSION");
    }
  }
  const value = parsed.data as Prisma.InputJsonValue;
  await prisma.$transaction(async (tx) => {
    await tx.platformSetting.upsert({
      where: { key },
      create: { key, value, updatedBy: user.id },
      update: { value, updatedBy: user.id },
    });
    // The whole value, so the wording of every past agreement stays on record.
    await audit(tx, user, { action: "SETTING_CHANGED", entityType: "SETTING", entityId: key, detail: value });
  });
});

/* ---------------- audit log ---------------- */

api.get(
  "/audit",
  {
    summary: "Who did what",
    query: z.object({ ...paging, action: text(60).optional(), entityType: text(40).optional(), entityId: text(60).optional() }),
  },
  async ({ query: q }) => {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.action ? { action: has(q.action) } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, ...skipTake(q) }),
      prisma.auditLog.count({ where }),
    ]);
    return { data, meta: meta(q, total) };
  },
);

export default api.router;
