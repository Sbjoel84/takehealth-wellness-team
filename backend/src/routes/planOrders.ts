import { Router, Request, Response } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth } from "../middleware/requireAuth.js";
import { logActivity } from "../lib/activity.js";
import { choosePlan, payment } from "../lib/catalog.js";
import { readReceipt, sendReceipt } from "../lib/receipts.js";

// Plans bought in the mobile app. The client chooses a plan, pays by bank transfer and
// uploads the receipt; an admin checks the payment and activates the plan.
//
// AWAITING_PAYMENT -> PAYMENT_SUBMITTED -> ACTIVE
//                                       -> DECLINED (they can upload another receipt)
// CANCELLED by the client, unless a payment is being checked.

const handle =
  (run: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      await run(req, res);
    } catch (err) {
      console.error("Plan order failed:", (err as Error).message);
      res.status(500).json({ message: "Server error. Please try again." });
    }
  };

// What the client may see: never the admin's notes, and not the receipt bytes.
const clientFields = {
  id: true,
  serviceId: true,
  planId: true,
  optionName: true,
  serviceTitle: true,
  planName: true,
  priceText: true,
  amount: true,
  status: true,
  clientMessage: true,
  receiptFileName: true,
  receiptUploadedAt: true,
  activatedAt: true,
  createdAt: true,
} satisfies Prisma.PlanOrderSelect;

// ─── Mobile app: a person's own orders ───────────────────────────────────────

export const appPlanOrders = Router();
appPlanOrders.use(requireAuth);

const orderBody = z.object({
  serviceId: z.string().max(40),
  planId: z.string().max(40),
  option: z.string().max(40).optional(),
});

appPlanOrders.get(
  "/",
  handle(async (req, res) => {
    const orders = await prisma.planOrder.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: "desc" },
      select: clientFields,
    });
    res.json({ data: orders, payment });
  }),
);

appPlanOrders.post(
  "/",
  handle(async (req, res) => {
    const parsed = orderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Choose a service and a plan." });
      return;
    }
    const plan = choosePlan(parsed.data.serviceId, parsed.data.planId, parsed.data.option);
    if ("error" in plan) {
      res.status(400).json({ message: plan.error });
      return;
    }
    const registration = await prisma.clientRegistration.findFirst({
      where: { email: req.user!.email },
      orderBy: { createdAt: "desc" },
      select: { status: true },
    });
    if (registration?.status === "REJECTED") {
      res.status(403).json({
        code: "REGISTRATION_REJECTED",
        message: "Your registration was not approved. Please contact TakeHealth.",
      });
      return;
    }

    const userId = req.user!.id;
    const { serviceId, planId, optionName } = plan;
    // Tapping twice, or retrying on a bad connection, must not create a second order.
    const unpaid = await prisma.planOrder.findFirst({
      where: { userId, serviceId, planId, optionName, status: "AWAITING_PAYMENT" },
      select: { id: true },
    });
    const order = unpaid
      ? await prisma.planOrder.update({
          where: { id: unpaid.id },
          data: plan, // today's price
          select: clientFields,
        })
      : await prisma.planOrder.create({ data: { userId, ...plan }, select: clientFields });
    res.status(unpaid ? 200 : 201).json({ order, payment });
  }),
);

appPlanOrders.post(
  "/:id/receipt",
  handle(async (req, res) => {
    const result = readReceipt(req.body);
    if (!result.receipt) {
      res.status(result.status).json({ message: result.error });
      return;
    }
    const mine = { id: req.params.id, userId: req.user!.id };
    const { count } = await prisma.planOrder.updateMany({
      where: { ...mine, status: { in: ["AWAITING_PAYMENT", "PAYMENT_SUBMITTED", "DECLINED"] } },
      data: {
        ...result.receipt,
        status: "PAYMENT_SUBMITTED",
        clientMessage: null,
        reviewedAt: null,
        reviewedBy: null,
      },
    });
    const order = await prisma.planOrder.findFirst({ where: mine, select: clientFields });
    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    if (!count) {
      res.status(409).json({ message: "This order no longer needs a receipt." });
      return;
    }
    await logActivity({
      type: "RECEIPT_UPLOADED",
      message: `We received your receipt for ${order.serviceTitle}. We'll check your payment.`,
      userId: req.user!.id,
      metadata: { planOrderId: order.id },
    });
    res.json({ order });
  }),
);

appPlanOrders.post(
  "/:id/cancel",
  handle(async (req, res) => {
    const { count } = await prisma.planOrder.updateMany({
      where: {
        id: req.params.id,
        userId: req.user!.id,
        // Once they say they have paid, an admin has to sort it out with them.
        status: { in: ["AWAITING_PAYMENT", "DECLINED"] },
      },
      data: { status: "CANCELLED" },
    });
    if (!count) {
      res.status(409).json({ message: "This order can't be cancelled. Please contact TakeHealth." });
      return;
    }
    res.json({ success: true });
  }),
);

// ─── Admin ───────────────────────────────────────────────────────────────────

export const adminPlanOrders = Router();
adminPlanOrders.use(requireAdmin);

adminPlanOrders.get(
  "/",
  handle(async (req, res) => {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const { status } = req.query as Record<string, string | undefined>;
    const where: Prisma.PlanOrderWhereInput = status ? { status } : {};
    const [data, total] = await Promise.all([
      prisma.planOrder.findMany({
        where,
        select: {
          ...clientFields,
          adminNotes: true,
          user: { select: { name: true, email: true, patient: { select: { id: true } } } },
        },
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.planOrder.count({ where }),
    ]);
    res.json({ data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  }),
);

adminPlanOrders.get(
  "/:id/receipt",
  handle(async (req, res) => {
    sendReceipt(
      res,
      await prisma.planOrder.findUnique({
        where: { id: req.params.id },
        select: { receiptData: true, receiptMimeType: true, receiptFileName: true },
      }),
    );
  }),
);

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const reviewed = (req: Request) => ({
  reviewedAt: new Date(),
  reviewedBy: req.user!.id,
  adminNotes: trimmed(req.body.notes) || null,
});

// Also allowed without a receipt, for someone who sent proof by phone or email.
adminPlanOrders.post(
  "/:id/activate",
  handle(async (req, res) => {
    const order = await prisma.planOrder.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        userId: true,
        serviceId: true,
        planId: true,
        serviceTitle: true,
        planName: true,
        user: { select: { patient: { select: { id: true } } } },
      },
    });
    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    const patientId = order.user.patient?.id;
    if (!patientId) {
      res.status(409).json({
        message: "Approve this person's registration first. That creates their client record.",
      });
      return;
    }
    const activated = await prisma.$transaction(async (tx) => {
      // Checked again here in case the client cancelled, or another admin got there first.
      const { count } = await tx.planOrder.updateMany({
        where: { id: order.id, status: { in: ["AWAITING_PAYMENT", "PAYMENT_SUBMITTED"] } },
        data: { status: "ACTIVE", activatedAt: new Date(), clientMessage: null, ...reviewed(req) },
      });
      if (!count) return false;
      await tx.patient.update({
        where: { id: patientId },
        data: { serviceType: order.serviceId.toUpperCase(), planId: order.planId },
      });
      return true;
    });
    if (!activated) {
      res.status(409).json({ message: "This order has already been handled. Refresh the list." });
      return;
    }
    await logActivity({
      type: "PLAN_ACTIVATED",
      message: `Your payment is confirmed. ${order.serviceTitle}: ${order.planName} is now active.`,
      userId: order.userId,
      patientId,
      metadata: { planOrderId: order.id },
    });
    res.json({ success: true });
  }),
);

adminPlanOrders.post(
  "/:id/decline",
  handle(async (req, res) => {
    const message = trimmed(req.body.message);
    if (!message) {
      res.status(400).json({ message: "Tell the client why, so they know what to do next." });
      return;
    }
    const { count } = await prisma.planOrder.updateMany({
      where: { id: req.params.id, status: { in: ["AWAITING_PAYMENT", "PAYMENT_SUBMITTED"] } },
      data: { status: "DECLINED", clientMessage: message, ...reviewed(req) },
    });
    if (!count) {
      res.status(409).json({ message: "This order has already been handled. Refresh the list." });
      return;
    }
    const order = await prisma.planOrder.findUnique({
      where: { id: req.params.id },
      select: { id: true, userId: true, serviceTitle: true },
    });
    await logActivity({
      type: "PLAN_DECLINED",
      message: `We couldn't confirm your payment for ${order!.serviceTitle}: ${message}`,
      userId: order!.userId,
      metadata: { planOrderId: order!.id },
    });
    res.json({ success: true });
  }),
);
