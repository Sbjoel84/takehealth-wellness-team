import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { paymentOptions, publicFacility, publicInclude, slotsFor, toPublic } from "../lib/facilities.js";
import { gateway } from "../lib/gateway.js";
import { distanceKm, opensOn, type OpenPeriod } from "../lib/hours.js";
import { apiGroup, day, flag, HttpError, meta, paging, skipTake, text } from "../lib/http.js";
import { live } from "../lib/onboarding.js";
import { siteUrl } from "../lib/payments.js";
import { getSetting } from "../lib/settings.js";
import { publicPlans } from "../lib/subscriptions.js";

// Open to everyone, signed in or not. Nothing here needs a membership.
const api = apiGroup("/api/directory", "Directory", "public");

api.get("/meta", { summary: "Categories, states with facilities, the website's address, and whether online payment is on" }, async () => {
  const [categories, states] = await Promise.all([
    prisma.facilityCategory.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    prisma.facility.findMany({
      where: publicFacility(),
      distinct: ["state"],
      select: { state: true },
      orderBy: { state: "asc" },
    }),
  ]);
  return { categories, states: states.flatMap((s) => s.state ?? []), onlinePayment: !!gateway(), website: siteUrl() };
});

const has = (value: string) => ({ contains: value, mode: "insensitive" as const });

api.get(
  "/facilities",
  {
    summary: "Search verified facilities by name, place, category, service and availability",
    query: z
      .object({
        ...paging,
        q: text(120).optional(),
        place: text(120).optional(),
        state: text(60).optional(),
        category: text(40).optional(),
        service: text(120).optional(),
        insurer: text(40).optional(),
        openNow: flag.optional(),
        /** Only facilities with a free time on this day. */
        availableOn: day.optional(),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
        radiusKm: z.coerce.number().positive().max(1000).optional(),
      })
      .refine((q) => (q.lat == null) === (q.lng == null), "Send lat and lng together")
      .refine((q) => q.radiusKm == null || q.lat != null, "radiusKm needs lat and lng"),
  },
  async ({ query: q }) => {
    const now = new Date();
    const AND: Prisma.FacilityWhereInput[] = [];
    if (q.q) {
      AND.push({
        OR: [
          { name: has(q.q) },
          { type: has(q.q) },
          { category: { name: has(q.q) } },
          { services: { some: { active: true, name: has(q.q) } } },
        ],
      });
    }
    if (q.place) {
      AND.push({ OR: [{ city: has(q.place) }, { lga: has(q.place) }, { state: has(q.place) }, { address: has(q.place) }] });
    }
    if (q.service) {
      AND.push({
        services: { some: { active: true, OR: [{ name: has(q.service) }, { category: has(q.service) }] } },
      });
    }
    if (q.insurer) {
      AND.push({
        networks: {
          some: {
            partnerId: q.insurer,
            status: "VERIFIED",
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            partner: live(now),
          },
        },
      });
    }
    const rows = await prisma.facility.findMany({
      where: {
        ...publicFacility(now),
        ...(q.state ? { state: q.state } : {}),
        ...(q.category ? { categoryCode: q.category } : {}),
        AND,
      },
      include: publicInclude,
      orderBy: { name: "asc" },
    });

    const here = q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : null;
    const distance = (f: (typeof rows)[number]) =>
      here && f.lat != null && f.lng != null ? distanceKm(here, { lat: f.lat, lng: f.lng }) : null;
    let found = rows.map((row) => ({ row, view: toPublic(row, now), distanceKm: distance(row) }));
    if (q.openNow) found = found.filter((f) => f.view.openNow);
    if (q.radiusKm != null) found = found.filter((f) => f.distanceKm != null && f.distanceKm <= q.radiusKm!);
    if (q.availableOn) {
      const date = q.availableOn;
      const open = found.filter((f) => opensOn(f.row.hours as unknown as OpenPeriod[], date));
      const slots = await slotsFor(prisma, open.map((f) => f.row), date);
      found = open.filter((f) => slots.get(f.row.id)!.length > 0);
    }

    const featured = await featuredIds(found.map((f) => f.row));
    found.sort(
      (a, b) =>
        (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
        Number(featured.has(b.row.id)) - Number(featured.has(a.row.id)) ||
        a.view.name.localeCompare(b.view.name),
    );
    const { skip, take } = skipTake(q);
    return {
      data: found.slice(skip, skip + take).map((f) => ({
        ...f.view,
        featured: featured.has(f.row.id),
        distanceKm: f.distanceKm == null ? null : Math.round(f.distanceKm * 10) / 10,
      })),
      meta: meta(q, found.length),
    };
  },
);

/** Facilities whose plan puts them first. Shown as "Featured", so it is never mistaken for quality. */
async function featuredIds(rows: { id: string; parentId: string | null }[]): Promise<Set<string>> {
  const roots = [...new Set(rows.map((r) => r.parentId ?? r.id))];
  const subscriptions = await prisma.subscription.findMany({
    where: { facilityId: { in: roots }, status: { in: ["ACTIVE", "GRACE"] }, graceEndsAt: { gt: new Date() } },
    include: { plan: { select: { entitlements: true } } },
  });
  const paid = new Set(
    subscriptions
      .filter((s) =>
        (s.plan.entitlements as { key: string; limit: number | null }[]).some(
          (e) => e.key === "featured_listing" && e.limit !== 0,
        ),
      )
      .map((s) => s.facilityId),
  );
  return new Set(rows.filter((r) => paid.has(r.parentId ?? r.id)).map((r) => r.id));
}

api.get("/facilities/:id", { summary: "One facility's public profile" }, async ({ params }) => {
  const f = await prisma.facility.findFirst({
    where: { id: params.id, ...publicFacility() },
    include: publicInclude,
  });
  if (!f) throw new HttpError(404, "Facility not found.");
  const root = f.parentId ?? f.id;
  const [branches, payment] = await Promise.all([
    prisma.facility.findMany({
      where: { AND: [publicFacility(), { OR: [{ id: root }, { parentId: root }] }], id: { not: f.id } },
      select: { id: true, name: true, address: true, city: true, state: true },
    }),
    paymentOptions(f, 1),
  ]);
  return { ...toPublic(f), branches, payment };
});

api.get(
  "/facilities/:id/slots",
  {
    summary: "Free times on a day",
    query: z.object({ date: day, serviceId: text(40).optional() }),
  },
  async ({ params, query }) => {
    const f = await prisma.facility.findFirst({
      where: { id: params.id, ...publicFacility() },
      include: { services: { where: { id: query.serviceId ?? "", active: true } } },
    });
    if (!f) throw new HttpError(404, "Facility not found.");
    const slots = await slotsFor(prisma, [f], query.date, { duration: f.services[0]?.durationMinutes });
    return { data: slots.get(f.id) };
  },
);

api.get(
  "/plans",
  {
    summary: "Subscription plans and their prices",
    query: z.object({ audience: z.enum(["CLIENT", "FACILITY"]).optional() }),
  },
  async ({ query }) => ({
    data: (await publicPlans(query.audience)).map(({ id, code, audience, name, description, rank, entitlements, prices }) => ({
      id,
      code,
      audience,
      name,
      description,
      rank,
      entitlements,
      prices,
    })),
  }),
);

api.get("/agreement", { summary: "The provider agreement and SLA in force" }, async () => ({
  agreement: await getSetting("agreement"),
}));

api.get("/insurers", { summary: "Approved insurers and HMOs, with their plans" }, async () => ({
  data: await prisma.partnerOrganisation.findMany({
    where: { kind: { in: ["INSURER", "HMO"] }, ...live() },
    select: {
      id: true,
      name: true,
      kind: true,
      website: true,
      plans: { where: { active: true }, select: { id: true, name: true, description: true, coverage: true } },
    },
    orderBy: { name: "asc" },
  }),
}));

api.get(
  "/products",
  {
    summary: "Products from approved merchants",
    query: z.object({
      ...paging,
      q: text(120).optional(),
      category: z.enum(["MEDICAL_EQUIPMENT", "WELLNESS"]).optional(),
    }),
  },
  async ({ query: q }) => {
    const where: Prisma.ProductWhereInput = {
      status: "ACTIVE",
      partner: live(),
      ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { OR: [{ name: has(q.q) }, { description: has(q.q) }] } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.product.findMany({
        where,
        select: {
          id: true,
          name: true,
          category: true,
          description: true,
          priceKobo: true,
          stock: true,
          partner: { select: { id: true, name: true } },
        },
        orderBy: { name: "asc" },
        ...skipTake(q),
      }),
      prisma.product.count({ where }),
    ]);
    return { data, meta: meta(q, total) };
  },
);

export default api.router;
