import { z } from "zod";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { book, bookingInclude, fmtWhen, notifyStaff, publicFacility, reschedule } from "../lib/facilities.js";
import { apiGroup, day, filled, HttpError, reference, text, type Actor } from "../lib/http.js";
import { live } from "../lib/onboarding.js";
import { confirmPayment, openPayment, platformPaymentsReady, saveProof, startPayment } from "../lib/payments.js";
import { readFile } from "../lib/receipts.js";
import { subscriptionEndpoints, transactionView } from "../lib/shared.js";

// A signed-in person's own bookings, payments, plan, insurance and orders. Every query is
// limited to their user id.
const api = apiGroup("/api/client", "Client", "user");

const fromApp = z.boolean().optional();
const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

/* ---------------- bookings ---------------- */

/** Payments whose receipt TakeHealth is checking. */
const receiptSent = { where: { status: "PENDING", proofSentAt: { not: null } }, select: { id: true } } as const;

api.get("/bookings", { summary: "My facility bookings" }, async ({ user }) => ({
  data: (
    await prisma.appointment.findMany({
      where: { userId: user.id, facilityId: { not: null } },
      include: { ...bookingInclude, transactions: receiptSent },
      orderBy: { scheduledAt: "desc" },
      take: 200,
    })
  ).map(({ transactions, ...b }) => ({ ...b, checkingPayment: transactions.length > 0 })),
}));

const ownBooking = async (user: Actor, id: string) => {
  const booking = await prisma.appointment.findFirst({
    where: { id, userId: user.id, facilityId: { not: null } },
    include: { facility: true, facilityService: true },
  });
  if (!booking) throw new HttpError(404, "Booking not found.");
  return booking;
};

api.post(
  "/bookings",
  {
    summary: "Book a visit, paying the facility directly or through TakeHealth",
    status: 201,
    body: z.object({
      facilityId: filled(40),
      serviceId: filled(40),
      scheduledAt: instant,
      paymentMethod: z.enum(["DIRECT", "PLATFORM"]),
      phone: text(40).min(7, "Enter a phone number the facility can reach you on"),
      note: text(2000).optional(),
    }),
  },
  ({ user, body }) => book(user, body),
);

api.post(
  "/bookings/:id/pay",
  { summary: "Bank details, or the payment page, for a booking", body: z.object({ fromApp }) },
  async ({ user, params, body }) => {
    const b = await ownBooking(user, params.id!);
    if (b.paymentMethod !== "PLATFORM" || !b.priceKobo) {
      throw new HttpError(409, "This visit is paid for at the facility.");
    }
    if (b.paymentStatus !== "UNPAID") throw new HttpError(409, "This visit is already paid for.");
    if (!["PENDING", "CONFIRMED", "RESCHEDULED"].includes(b.status)) {
      throw new HttpError(409, "This visit is no longer going ahead.");
    }
    const payment =
      (await openPayment({ appointmentId: b.id })) ??
      (await startPayment({
        payer: user,
        purpose: "APPOINTMENT",
        amountKobo: b.priceKobo,
        description: `${b.facilityService?.name ?? "Visit"} at ${b.facility!.name}`,
        sale: { purpose: "APPOINTMENT", facilityId: b.facilityId!, categoryCode: b.facility!.categoryCode },
        appointmentId: b.id,
        fromApp: body.fromApp,
      }));
    return transactionView(payment);
  },
);

api.post(
  "/bookings/:id/reschedule",
  { summary: "Ask for another time", body: z.object({ scheduledAt: instant }) },
  async ({ user, params, body }) => {
    const b = await ownBooking(user, params.id!);
    const moved = await reschedule(b.id, body.scheduledAt, "PENDING");
    await notifyStaff(
      b.facilityId!,
      "BOOKINGS",
      "BOOKING_RECEIVED",
      `A client asked to move a booking to ${fmtWhen(moved.scheduledAt)}.`,
    );
    return moved;
  },
);

api.post(
  "/bookings/:id/cancel",
  { summary: "Cancel my booking", body: z.object({ reason: text(500).optional() }) },
  async ({ user, params, body }) => {
    const b = await ownBooking(user, params.id!);
    await prisma.$transaction(async (tx) => {
      await lock(tx, "appointment", b.id);
      const { count } = await tx.appointment.updateMany({
        where: { id: b.id, status: { in: ["PENDING", "CONFIRMED", "RESCHEDULED"] } },
        data: { status: "CANCELLED", cancelReason: body.reason || "Cancelled by the client" },
      });
      if (!count) throw new HttpError(409, "This visit is already finished or cancelled.");
      // A person at TakeHealth decides the refund, so the payment goes on their list.
      await tx.transaction.updateMany({
        where: { appointmentId: b.id, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] }, method: "PLATFORM" },
        data: { attention: "The client cancelled this visit after paying." },
      });
    });
    await notifyStaff(
      b.facilityId!,
      "BOOKINGS",
      "APPOINTMENT_CANCELLED",
      `The booking on ${fmtWhen(b.scheduledAt)} was cancelled by the client.`,
    );
    return { success: true, refundReview: b.paymentStatus === "PAID" && b.paymentMethod === "PLATFORM" };
  },
);

/* ---------------- payments ---------------- */

api.get("/payments", { summary: "My payment history" }, async ({ user }) => {
  const rows = await prisma.transaction.findMany({
    where: { userId: user.id },
    include: { facility: { select: { name: true } }, partner: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return { data: rows.map((t) => transactionView(t)) };
});

const ownPayment = async (user: Actor, ref: string) => {
  const t = await prisma.transaction.findFirst({
    where: { reference: ref, userId: user.id },
    include: {
      facility: { select: { name: true, address: true } },
      partner: { select: { name: true, address: true } },
      refunds: { select: { amountKobo: true, status: true, createdAt: true } },
    },
  });
  if (!t) throw new HttpError(404, "Payment not found.");
  return t;
};

api.get("/payments/:reference", { summary: "A receipt, or an invoice while unpaid" }, async ({ user, params }) => {
  const t = await ownPayment(user, params.reference!);
  return { ...transactionView(t), refunds: t.refunds, payer: { name: user.name, email: user.email } };
});

api.post(
  "/payments/:reference/verify",
  { summary: "Check a payment with the payment provider" },
  async ({ user, params }) => {
    await ownPayment(user, params.reference!);
    await confirmPayment(params.reference!);
    return transactionView(await ownPayment(user, params.reference!));
  },
);

api.post(
  "/payments/:reference/receipt",
  {
    summary: "Send the receipt for a bank transfer, as base64",
    body: z.object({ fileName: z.string(), mimeType: z.string(), data: z.string() }),
  },
  async ({ user, params, body }) => {
    const t = await ownPayment(user, params.reference!);
    const { file, error, status } = readFile(body, "receipt");
    if (!file) throw new HttpError(status, error, "INVALID");
    await saveProof(t.id, file);
    return transactionView(await ownPayment(user, t.reference));
  },
);

/* ---------------- subscription ---------------- */

subscriptionEndpoints(api, "", async (user) => ({ userId: user.id }));

/* ---------------- insurance ---------------- */

const insuranceInclude = {
  partner: { select: { id: true, name: true, kind: true } },
  plan: { select: { id: true, name: true } },
  eligibility: {
    select: { id: true, service: true, status: true, note: true, createdAt: true, facility: { select: { name: true } } },
    orderBy: { createdAt: "desc" as const },
  },
  claims: {
    select: {
      id: true,
      reference: true,
      amountKobo: true,
      approvedKobo: true,
      status: true,
      createdAt: true,
      facility: { select: { name: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
};

api.get("/insurance", { summary: "My insurance, eligibility checks and claims" }, async ({ user }) => ({
  data: await prisma.clientInsurance.findMany({ where: { userId: user.id }, include: insuranceInclude }),
}));

api.put(
  "/insurance",
  {
    summary: "Add or change my insurance. The insurer confirms it.",
    body: z.object({
      partnerId: filled(40),
      planId: text(40).nullish(),
      memberNumber: filled(80),
      holderName: filled(200),
      validUntil: day.nullish(),
    }),
  },
  async ({ user, body }) => {
    const insurer = await prisma.partnerOrganisation.findFirst({
      where: { id: body.partnerId, kind: { in: ["INSURER", "HMO"] }, ...live() },
      include: { plans: { where: { id: body.planId ?? "", active: true } } },
    });
    if (!insurer) throw new HttpError(404, "Insurer not found.");
    const data = {
      planId: insurer.plans[0]?.id ?? null,
      memberNumber: body.memberNumber,
      holderName: body.holderName,
      validUntil: body.validUntil ? new Date(`${body.validUntil}T23:59:59+01:00`) : null,
      // Any change has to be confirmed again.
      status: "UNVERIFIED",
      reviewNote: null,
    };
    return prisma.clientInsurance.upsert({
      where: { userId_partnerId: { userId: user.id, partnerId: insurer.id } },
      create: { ...data, userId: user.id, partnerId: insurer.id },
      update: data,
      include: insuranceInclude,
    });
  },
);

api.delete("/insurance/:id", { summary: "Remove my insurance" }, async ({ user, params }) => {
  const own = await prisma.clientInsurance.findFirst({
    where: { id: params.id, userId: user.id },
    include: { _count: { select: { claims: true } } },
  });
  if (!own) throw new HttpError(404, "Insurance not found.");
  if (own._count.claims) throw new HttpError(409, "This insurance has claims, so it has to stay on record.");
  await prisma.clientInsurance.delete({ where: { id: own.id } });
});

api.post(
  "/insurance/:id/eligibility",
  {
    summary: "Ask my insurer whether a service is covered at a facility",
    status: 201,
    body: z.object({ facilityId: filled(40), service: filled(200) }),
  },
  async ({ user, params, body }) => {
    const own = await prisma.clientInsurance.findFirst({ where: { id: params.id, userId: user.id } });
    const facility = await prisma.facility.findFirst({ where: { id: body.facilityId, ...publicFacility() } });
    if (!own || !facility) throw new HttpError(404, "Insurance or facility not found.");
    return prisma.eligibilityCheck.create({
      data: { clientInsuranceId: own.id, facilityId: facility.id, service: body.service, requestedBy: user.id },
    });
  },
);

/* ---------------- product orders ---------------- */

const orderInclude = {
  items: { select: { id: true, name: true, unitPriceKobo: true, quantity: true } },
  partner: { select: { id: true, name: true, contactPhone: true } },
};

api.get("/orders", { summary: "My product orders" }, async ({ user }) => ({
  data: (
    await prisma.productOrder.findMany({
      where: { userId: user.id },
      include: { ...orderInclude, transactions: receiptSent },
      orderBy: { createdAt: "desc" },
      take: 200,
    })
  ).map(({ transactions, ...o }) => ({ ...o, checkingPayment: transactions.length > 0 })),
}));

api.post(
  "/orders",
  {
    summary: "Order products from one merchant",
    status: 201,
    body: z.object({
      items: z
        .array(z.object({ productId: filled(40), quantity: z.number().int().min(1).max(100) }))
        .min(1)
        .max(30),
      deliveryName: filled(200),
      deliveryPhone: text(40).min(7),
      deliveryAddress: filled(500),
    }),
  },
  async ({ user, body }) => {
    const ids = body.items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "List each product once.");
    const products = await prisma.product.findMany({
      where: { id: { in: ids }, status: "ACTIVE", partner: live() },
    });
    if (products.length !== ids.length) throw new HttpError(409, "One of these products is no longer sold.");
    const partnerId = products[0]!.partnerId;
    if (products.some((p) => p.partnerId !== partnerId)) {
      throw new HttpError(400, "Order from one merchant at a time.");
    }
    if (!(await platformPaymentsReady({ purpose: "PRODUCT_ORDER", partnerId }))) {
      throw new HttpError(503, "Ordering isn't available from this merchant yet.", "PAYMENTS_OFF");
    }
    const items = body.items.map(({ productId, quantity }) => {
      const p = products.find((x) => x.id === productId)!;
      if (p.stock < quantity) throw new HttpError(409, `Only ${p.stock} of "${p.name}" left.`, "OUT_OF_STOCK");
      return { productId, quantity, name: p.name, unitPriceKobo: p.priceKobo };
    });
    const totalKobo = items.reduce((sum, i) => sum + i.unitPriceKobo * i.quantity, 0);
    if (totalKobo > 2_000_000_000) throw new HttpError(400, "This order is too large to pay for online.");
    return prisma.productOrder.create({
      data: {
        reference: reference("ORD"),
        userId: user.id,
        partnerId,
        totalKobo,
        deliveryName: body.deliveryName,
        deliveryPhone: body.deliveryPhone,
        deliveryAddress: body.deliveryAddress,
        items: { create: items },
      },
      include: orderInclude,
    });
  },
);

const ownOrder = async (user: Actor, id: string) => {
  const order = await prisma.productOrder.findFirst({ where: { id, userId: user.id }, include: orderInclude });
  if (!order) throw new HttpError(404, "Order not found.");
  return order;
};

api.post(
  "/orders/:id/pay",
  { summary: "Bank details, or the payment page, for an order", body: z.object({ fromApp }) },
  async ({ user, params, body }) => {
    const order = await ownOrder(user, params.id!);
    if (order.status !== "PENDING_PAYMENT") throw new HttpError(409, "This order doesn't need paying for.");
    const payment =
      (await openPayment({ orderId: order.id })) ??
      (await startPayment({
        payer: user,
        purpose: "PRODUCT_ORDER",
        amountKobo: order.totalKobo,
        description: `order ${order.reference} from ${order.partner.name}`,
        sale: { purpose: "PRODUCT_ORDER", partnerId: order.partnerId },
        orderId: order.id,
        fromApp: body.fromApp,
      }));
    return transactionView(payment);
  },
);

api.post("/orders/:id/cancel", { summary: "Cancel an order before paying" }, async ({ user, params }) => {
  const order = await ownOrder(user, params.id!);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.productOrder.updateMany({
      where: { id: order.id, status: "PENDING_PAYMENT" },
      data: { status: "CANCELLED" },
    });
    if (!count) throw new HttpError(409, "This order is already paid. Contact TakeHealth to cancel it.");
    await audit(tx, user, {
      action: "ORDER_CANCELLED",
      entityType: "ORDER",
      entityId: order.id,
      partnerId: order.partnerId,
    });
  });
});

export default api.router;
