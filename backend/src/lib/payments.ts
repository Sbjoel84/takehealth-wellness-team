import type { CommissionRule, Prisma, Transaction } from "@prisma/client";
import { prisma } from "../db.js";
import { logActivity } from "./activity.js";
import { audit, lock, type Db } from "./audit.js";
import { gateway, GatewayError } from "./gateway.js";
import { HttpError, reference, type Actor } from "./http.js";
import { activate, type Intent } from "./subscriptions.js";

export const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString("en-NG", {
    minimumFractionDigits: kobo % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;

/* ---------------- commission ---------------- */

interface Sale {
  purpose: "APPOINTMENT" | "PRODUCT_ORDER";
  facilityId?: string;
  partnerId?: string;
  categoryCode?: string | null;
}

/** The most specific rule in force: for this provider, then its category, then everyone. */
export async function commissionRule(db: Db, sale: Sale): Promise<CommissionRule | null> {
  const now = new Date();
  const rules = await db.commissionRule.findMany({
    where: {
      purpose: sale.purpose,
      active: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        { OR: [{ facilityId: null }, { facilityId: sale.facilityId ?? "" }] },
        { OR: [{ partnerId: null }, { partnerId: sale.partnerId ?? "" }] },
        { OR: [{ categoryCode: null }, { categoryCode: sale.categoryCode ?? "" }] },
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  const weight = (r: CommissionRule) =>
    (r.facilityId || r.partnerId ? 2 : 0) + (r.categoryCode ? 1 : 0);
  return rules.sort((a, b) => weight(b) - weight(a))[0] ?? null;
}

export const commissionOn = (
  amount: number,
  r: Pick<CommissionRule, "percentBps" | "fixedKobo">,
) => Math.min(amount, Math.round((amount * r.percentBps) / 10_000) + r.fixedKobo);

/** Paying through TakeHealth is offered only once a commission is agreed. */
export const platformPaymentsReady = async (sale: Sale, db: Db = prisma) => !!(await commissionRule(db, sale));

/* ---------------- taking a payment ---------------- */

export const siteUrl = () =>
  (process.env.FRONTEND_URL || "http://localhost:8080").replace(/\/$/, "");

interface Charge {
  payer: Actor;
  purpose: "APPOINTMENT" | "SUBSCRIPTION" | "PRODUCT_ORDER";
  amountKobo: number;
  description: string;
  sale?: Sale;
  appointmentId?: string;
  orderId?: string;
  intent?: Intent;
  discountId?: string | null;
  discountKobo?: number;
  fromApp?: boolean;
}

/** `Transaction.gateway` for a bank transfer. Used whenever no payment provider's key is set. */
export const TRANSFER = "transfer";

/**
 * Records the payment as pending. The client then transfers the money to TakeHealth's account,
 * or pays on the payment provider's page if one is set up.
 */
export async function startPayment(charge: Charge): Promise<Transaction> {
  const { payer, sale, amountKobo, intent } = charge;
  const provider = gateway();
  const free = amountKobo === 0;
  const rule = sale ? await commissionRule(prisma, sale) : null;
  if (sale && !rule) {
    throw new HttpError(409, "Online payment isn't set up for this provider yet.", "NO_COMMISSION");
  }
  const commissionKobo = rule ? commissionOn(amountKobo, rule) : 0;
  const subscriber = intent && "facilityId" in intent.subject ? intent.subject.facilityId : null;

  if (intent && !free && !provider) {
    // Choosing the same plan twice must not ask for two transfers.
    const same = await prisma.transaction.findFirst({
      where: {
        userId: payer.id,
        facilityId: subscriber,
        purpose: "SUBSCRIPTION",
        gateway: TRANSFER,
        status: "PENDING",
        description: charge.description,
        amountKobo,
      },
    });
    if (same?.proofSentAt) return same;
    if (same) {
      return prisma.transaction.update({
        where: { id: same.id },
        data: {
          intent: intent as unknown as Prisma.InputJsonValue,
          discountId: charge.discountId,
          discountKobo: charge.discountKobo ?? 0,
        },
      });
    }
  }

  const transaction = await prisma.transaction.create({
    data: {
      reference: reference("TH", 14),
      purpose: charge.purpose,
      method: free ? "FREE" : "PLATFORM",
      userId: payer.id,
      facilityId: sale?.facilityId ?? subscriber,
      partnerId: sale?.partnerId,
      appointmentId: charge.appointmentId,
      orderId: charge.orderId,
      description: charge.description,
      intent: intent as unknown as Prisma.InputJsonValue | undefined,
      amountKobo,
      discountId: charge.discountId,
      discountKobo: charge.discountKobo ?? 0,
      commissionKobo,
      payableKobo: sale ? amountKobo - commissionKobo : 0,
      commissionRuleId: rule?.id,
      gateway: free ? null : (provider?.name ?? TRANSFER),
    },
  });
  if (free) return applySuccess(transaction.id, null);
  if (!provider) return transaction;

  try {
    const { checkoutUrl } = await provider.start({
      reference: transaction.reference,
      amountKobo,
      email: payer.email,
      callbackUrl: `${siteUrl()}/payments/return?ref=${transaction.reference}${charge.fromApp ? "&app=1" : ""}`,
    });
    return await prisma.transaction.update({ where: { id: transaction.id }, data: { checkoutUrl } });
  } catch (err) {
    await prisma.transaction.update({
      where: { id: transaction.id },
      data: { status: "FAILED", failureReason: (err as Error).message.slice(0, 300) },
    });
    throw new HttpError(502, "We couldn't open the payment page. Nothing was charged. Please try again.");
  }
}

/** Continues an unfinished payment rather than opening a second one that could also be paid. */
export async function openPayment(
  where: { appointmentId: string } | { orderId: string },
): Promise<Transaction | null> {
  const pending = await prisma.transaction.findFirst({
    where: {
      ...where,
      method: "PLATFORM",
      OR: [
        { status: "PENDING", checkoutUrl: { not: null } },
        { status: { in: UNSETTLED }, gateway: TRANSFER },
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  if (!pending) return null;
  if (pending.gateway === TRANSFER) return pending;
  const checked = await confirmPayment(pending.reference);
  return checked.status === "FAILED" ? null : checked;
}

/* ---------------- confirming it ---------------- */

/**
 * Asks the payment provider what really happened. This is the only way a payment is marked
 * successful: never because a browser, the app, or a webhook body says so.
 */
export async function confirmPayment(ref: string): Promise<Transaction> {
  const t = await prisma.transaction.findUnique({ where: { reference: ref } });
  if (!t) throw new HttpError(404, "Payment not found.");
  const open = t.method === "PLATFORM" && !!t.checkoutUrl && ["PENDING", "FAILED"].includes(t.status);
  if (!open) return t;
  const provider = gateway();
  if (!provider) throw new HttpError(503, "Online payment isn't available right now.", "PAYMENTS_OFF");

  let result;
  try {
    result = await provider.verify(ref);
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    throw new HttpError(502, "We couldn't check this payment. Please try again shortly.");
  }
  if (result.status === "pending") return t;
  if (result.status === "failed") {
    await prisma.transaction.updateMany({
      where: { id: t.id, status: "PENDING" },
      data: { status: "FAILED", failureReason: result.reason?.slice(0, 300), gatewayId: result.id },
    });
    return prisma.transaction.findUniqueOrThrow({ where: { id: t.id } });
  }
  if (result.amountKobo !== t.amountKobo || result.currency !== t.currency) {
    return recordMismatch(null, t, result);
  }
  return applySuccess(t.id, result.id);
}

const recordMismatch = (
  actor: Actor | null,
  t: Transaction,
  got: { amountKobo: number; currency: string; id: string },
) =>
  prisma.$transaction(async (tx) => {
    await audit(tx, actor, {
      action: "PAYMENT_MISMATCH",
      entityType: "TRANSACTION",
      entityId: t.id,
      detail: { expected: t.amountKobo, received: got.amountKobo, currency: got.currency },
    });
    const { count } = await tx.transaction.updateMany({
      where: { id: t.id, status: { in: UNSETTLED } },
      data: {
        status: "MISMATCH",
        gatewayId: got.id,
        attention: `Received ${got.currency} ${got.amountKobo / 100}, expected ${t.currency} ${t.amountKobo / 100}.`,
      },
    });
    if (!count) throw new HttpError(409, "This payment has just been confirmed.");
    return tx.transaction.findUniqueOrThrow({ where: { id: t.id } });
  });

/* ---------------- bank transfers ---------------- */

/** Not paid yet. A declined or wrong transfer can still be put right. */
const UNSETTLED = ["PENDING", "FAILED", "MISMATCH"];

const findTransfer = async (id: string) => {
  const t = await prisma.transaction.findUnique({ where: { id } });
  if (!t) throw new HttpError(404, "Payment not found.");
  if (t.gateway !== TRANSFER) throw new HttpError(409, "This wasn't a bank transfer.");
  return t;
};

/** Keeps the client's receipt. It proves nothing by itself: a person still checks the account. */
export async function saveProof(id: string, file: { fileName: string; mimeType: string; data: Buffer }) {
  const t = await findTransfer(id);
  const { fileName, mimeType, data } = file;
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.transaction.updateMany({
      where: { id, status: { in: UNSETTLED } },
      data: { status: "PENDING", proofSentAt: new Date(), failureReason: null },
    });
    if (!count) throw new HttpError(409, "This payment no longer needs a receipt.");
    await tx.paymentProof.upsert({
      where: { transactionId: id },
      create: { transactionId: id, fileName, mimeType, data },
      update: { fileName, mimeType, data, createdAt: new Date() },
    });
  });
  await logActivity({
    type: "RECEIPT_UPLOADED",
    message: `We received your receipt for ${t.description}. We'll check your payment.`,
    userId: t.userId,
    metadata: { reference: t.reference },
  });
}

/** An administrator has seen the money in TakeHealth's account. */
export async function confirmTransfer(
  actor: Actor,
  id: string,
  received: { amountKobo: number; bankReference: string },
  attention: string | null,
): Promise<Transaction> {
  const t = await findTransfer(id);
  if (!UNSETTLED.includes(t.status)) throw new HttpError(409, "This payment is already confirmed.");
  const used = await prisma.transaction.findFirst({
    where: { id: { not: id }, gateway: TRANSFER, gatewayId: received.bankReference, status: { not: "FAILED" } },
  });
  if (used) {
    throw new HttpError(409, `That bank reference is already recorded for ${used.reference}.`, "REFERENCE_USED");
  }
  if (received.amountKobo === t.amountKobo) return applySuccess(id, received.bankReference, actor, attention);
  const saved = await recordMismatch(actor, t, {
    amountKobo: received.amountKobo,
    currency: t.currency,
    id: received.bankReference,
  });
  await logActivity({
    type: "PAYMENT_PROBLEM",
    message: `We received ${naira(received.amountKobo)} for ${t.description}, but the price is ${naira(t.amountKobo)}. Please contact us with the reference ${t.reference}.`,
    userId: t.userId,
    metadata: { reference: t.reference },
  });
  return saved;
}

/** The money hasn't arrived, or the receipt is wrong. The client can send another receipt. */
export async function declineTransfer(actor: Actor, id: string, reason: string): Promise<void> {
  const t = await findTransfer(id);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.transaction.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "FAILED", failureReason: reason, proofSentAt: null },
    });
    if (!count) throw new HttpError(409, "This payment isn't waiting to be checked.");
    await audit(tx, actor, {
      action: "TRANSFER_DECLINED",
      entityType: "TRANSACTION",
      entityId: id,
      ...payeeOf(t),
      detail: { reference: t.reference, reason },
    });
  });
  await logActivity({
    type: "PAYMENT_PROBLEM",
    message: `We couldn't confirm your payment for ${t.description}: ${reason}`,
    userId: t.userId,
    metadata: { reference: t.reference },
  });
}

/** Marks a payment successful exactly once, with everything that follows from it. */
async function applySuccess(
  id: string,
  gatewayId: string | null,
  actor: Actor | null = null,
  note: string | null = null,
): Promise<Transaction> {
  const { t, first } = await prisma.$transaction(async (tx) => {
    const claimed = await tx.transaction.updateMany({
      where: { id, status: { in: UNSETTLED } },
      data: {
        status: "SUCCESS",
        paidAt: new Date(),
        gatewayId,
        failureReason: null,
        receiptNumber: reference("RCT"),
      },
    });
    const t = await tx.transaction.findUniqueOrThrow({ where: { id } });
    // The webhook and the returning client often arrive together. Only the first one acts.
    if (!claimed.count) return { t, first: false };

    let attention = note;
    let subscriptionId: string | undefined;
    if (t.appointmentId) {
      await lock(tx, "appointment", t.appointmentId);
      const a = await tx.appointment.findUniqueOrThrow({ where: { id: t.appointmentId } });
      if (a.paymentStatus === "PAID") {
        attention = "This visit was already paid for. Refund the extra payment.";
      } else if (a.status === "CANCELLED") {
        attention = "The visit was cancelled before this payment arrived.";
      }
      await tx.appointment.update({ where: { id: a.id }, data: { paymentStatus: "PAID" } });
    }
    if (t.orderId) {
      await lock(tx, "order", t.orderId);
      const order = await tx.productOrder.findUniqueOrThrow({
        where: { id: t.orderId },
        include: { items: true },
      });
      if (order.status === "PENDING_PAYMENT") {
        await tx.productOrder.update({ where: { id: order.id }, data: { status: "PAID" } });
        for (const item of order.items) {
          const taken = await tx.product.updateMany({
            where: { id: item.productId ?? "", stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity } },
          });
          if (!taken.count) attention = `"${item.name}" ran out before this payment arrived.`;
        }
      } else {
        attention = `The order was already ${order.status.toLowerCase()} when this payment arrived.`;
      }
    }
    if (t.intent) subscriptionId = (await activate(tx, t.intent as unknown as Intent)).id;
    if (t.discountId) {
      await tx.discount.update({ where: { id: t.discountId }, data: { uses: { increment: 1 } } });
    }
    if (hasPayee(t)) {
      const entry = { ...payeeOf(t), transactionId: t.id };
      await tx.ledgerEntry.createMany({
        data: [
          { ...entry, type: "SALE", amountKobo: t.amountKobo },
          ...(t.commissionKobo
            ? [{ ...entry, type: "COMMISSION", amountKobo: -t.commissionKobo }]
            : []),
        ],
      });
    }
    await audit(tx, actor, {
      action: "PAYMENT_CONFIRMED",
      entityType: "TRANSACTION",
      entityId: t.id,
      ...payeeOf(t),
      detail: {
        reference: t.reference,
        amountKobo: t.amountKobo,
        commissionKobo: t.commissionKobo,
        attention,
      },
    });
    const saved = await tx.transaction.update({ where: { id }, data: { attention, subscriptionId } });
    return { t: saved, first: true };
  });
  if (first && t.amountKobo) {
    await logActivity({
      type: "PAYMENT_RECEIVED",
      message: `We received ${naira(t.amountKobo)} for ${t.description}.`,
      userId: t.userId,
      metadata: { reference: t.reference },
    });
  }
  return t;
}

const payeeOf = (t: Transaction) => ({ facilityId: t.facilityId, partnerId: t.partnerId });
/** False for subscriptions, where the money is TakeHealth's own. */
const hasPayee = (t: Transaction) => t.payableKobo > 0 || t.commissionKobo > 0;

/* ---------------- giving it back ---------------- */

/** Takes a refund off the transaction and off what the provider is owed. */
async function reserveRefund(
  actor: Actor,
  id: string,
  amount: number | "everything left",
  reason: string,
  kind: "REFUND" | "REVERSAL",
) {
  return prisma.$transaction(async (tx) => {
    await lock(tx, "transaction", id);
    const t = await tx.transaction.findUnique({ where: { id } });
    if (!t) throw new HttpError(404, "Payment not found.");
    if (t.method !== "PLATFORM" || !["SUCCESS", "PARTIALLY_REFUNDED"].includes(t.status)) {
      throw new HttpError(409, "Only a successful TakeHealth payment can be refunded.");
    }
    const left = t.amountKobo - t.refundedKobo;
    const amountKobo = amount === "everything left" ? left : amount;
    if (amountKobo > left) throw new HttpError(409, `At most ${naira(left)} can still be refunded.`);
    const refunded = t.refundedKobo + amountKobo;
    // Worked out on the running total, so several part refunds never lose a kobo to rounding.
    const share = (n: number) => Math.round((t.commissionKobo * n) / t.amountKobo);
    const commissionBackKobo = share(refunded) - share(t.refundedKobo);
    const full = refunded === t.amountKobo;

    const refund = await tx.refund.create({
      data: {
        transactionId: id,
        amountKobo,
        commissionBackKobo,
        reason,
        kind,
        requestedBy: actor.id,
        status: kind === "REVERSAL" ? "PROCESSED" : "PENDING",
      },
    });
    const saved = await tx.transaction.update({
      where: { id },
      data: {
        refundedKobo: refunded,
        status: kind === "REVERSAL" ? "REVERSED" : full ? "REFUNDED" : "PARTIALLY_REFUNDED",
        ...(full ? { attention: null } : {}),
      },
    });
    if (hasPayee(t)) {
      const entry = { ...payeeOf(t), transactionId: id, refundId: refund.id };
      await tx.ledgerEntry.createMany({
        data: [
          { ...entry, type: "REFUND", amountKobo: -amountKobo },
          ...(commissionBackKobo
            ? [{ ...entry, type: "COMMISSION_BACK", amountKobo: commissionBackKobo }]
            : []),
        ],
      });
    }
    if (full && t.appointmentId) {
      // Another successful payment for the same visit keeps it paid.
      const others = await tx.transaction.count({
        where: { appointmentId: t.appointmentId, id: { not: id }, status: "SUCCESS" },
      });
      if (!others) {
        await tx.appointment.update({
          where: { id: t.appointmentId },
          data: { paymentStatus: "REFUNDED" },
        });
      }
    }
    if (full && t.orderId) {
      await tx.productOrder.update({ where: { id: t.orderId }, data: { status: "REFUNDED" } });
    }
    await audit(tx, actor, {
      action: kind === "REVERSAL" ? "PAYMENT_REVERSED" : "REFUND_REQUESTED",
      entityType: "TRANSACTION",
      entityId: id,
      ...payeeOf(t),
      detail: { amountKobo, reason },
    });
    return { transaction: saved, refund };
  });
}

export async function refundPayment(
  actor: Actor,
  id: string,
  amountKobo: number,
  reason: string,
  bankReference?: string,
) {
  const paid = await prisma.transaction.findUnique({ where: { id }, select: { gateway: true } });
  if (paid?.gateway === TRANSFER) {
    // Sent by hand from TakeHealth's bank, so this records it.
    if (!bankReference) throw new HttpError(400, "Enter the bank's reference for the money you sent back.", "INVALID");
    const { refund } = await reserveRefund(actor, id, amountKobo, reason, "REFUND");
    await prisma.refund.update({ where: { id: refund.id }, data: { gatewayId: bankReference } });
    await finishRefund(refund.id, true);
    return prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
  }
  const provider = gateway();
  if (!provider) {
    throw new HttpError(503, "Online payment is off, so refunds can't be sent.", "PAYMENTS_OFF");
  }
  const { transaction, refund } = await reserveRefund(actor, id, amountKobo, reason, "REFUND");
  try {
    const sent = await provider.refund({ reference: transaction.reference, amountKobo });
    await prisma.refund.update({ where: { id: refund.id }, data: { gatewayId: sent.id } });
    if (sent.processed) await finishRefund(refund.id, true);
  } catch (err) {
    if (err instanceof GatewayError && err.refused) {
      await finishRefund(refund.id, false);
      throw new HttpError(502, `The payment provider refused the refund: ${err.message}`);
    }
    // No clear answer. It stays pending: sending it again could refund twice.
    throw new HttpError(
      502,
      "We couldn't confirm the refund was sent. Check the provider's dashboard before trying again.",
    );
  }
  return prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
}

/** Records the provider's final answer on a refund. Repeating it changes nothing. */
export async function finishRefund(refundId: string, processed: boolean): Promise<void> {
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.refund.updateMany({
      where: { id: refundId, status: "PENDING" },
      data: { status: processed ? "PROCESSED" : "FAILED" },
    });
    if (!claimed.count) return null;
    const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
    await lock(tx, "transaction", r.transactionId);
    const t = await tx.transaction.findUniqueOrThrow({ where: { id: r.transactionId } });
    if (!processed) {
      const refundedKobo = t.refundedKobo - r.amountKobo;
      await tx.transaction.update({
        where: { id: t.id },
        data: {
          refundedKobo,
          status: refundedKobo ? "PARTIALLY_REFUNDED" : "SUCCESS",
          attention: "A refund failed. Check why, then send it again.",
        },
      });
      if (hasPayee(t)) {
        await tx.ledgerEntry.create({
          data: {
            ...payeeOf(t),
            transactionId: t.id,
            refundId: r.id,
            type: "REFUND_FAILED",
            amountKobo: r.amountKobo - r.commissionBackKobo,
          },
        });
      }
      if (t.appointmentId) {
        await tx.appointment.update({
          where: { id: t.appointmentId },
          data: { paymentStatus: "PAID" },
        });
      }
      if (t.orderId) {
        await tx.productOrder.updateMany({
          where: { id: t.orderId, status: "REFUNDED" },
          data: { status: "PAID" },
        });
      }
    }
    await audit(tx, null, {
      action: processed ? "REFUND_PROCESSED" : "REFUND_FAILED",
      entityType: "TRANSACTION",
      entityId: t.id,
      ...payeeOf(t),
      detail: { amountKobo: r.amountKobo },
    });
    return { r, t };
  });
  if (done && processed) {
    await logActivity({
      type: "PAYMENT_REFUNDED",
      message: `${naira(done.r.amountKobo)} for ${done.t.description} is on its way back to you.`,
      userId: done.t.userId,
      metadata: { reference: done.t.reference },
    });
  }
}

/** For money the bank has already taken back, such as a lost dispute. Sends nothing. */
export const reversePayment = async (actor: Actor, id: string, reason: string) =>
  (await reserveRefund(actor, id, "everything left", reason, "REVERSAL")).transaction;

/* ---------------- what providers are owed ---------------- */

export type Payee = { facilityId: string } | { partnerId: string };

export async function owedTo(db: Db, payee: Payee): Promise<number> {
  const { _sum } = await db.ledgerEntry.aggregate({
    where: { ...payee, settlementId: null },
    _sum: { amountKobo: true },
  });
  return _sum.amountKobo ?? 0;
}

/** Gathers everything owed right now into one payment for the provider. */
export async function createSettlement(actor: Actor, payee: Payee) {
  return prisma.$transaction(async (tx) => {
    let who: { bankAccountNumber: string | null } | null;
    if ("facilityId" in payee) {
      await lock(tx, "facility", payee.facilityId);
      who = await tx.facility.findUnique({ where: { id: payee.facilityId } });
    } else {
      await lock(tx, "partner", payee.partnerId);
      who = await tx.partnerOrganisation.findUnique({ where: { id: payee.partnerId } });
    }
    if (!who) throw new HttpError(404, "Provider not found.");
    if (!who.bankAccountNumber) {
      throw new HttpError(409, "This provider hasn't added its bank details yet.");
    }
    const entries = await tx.ledgerEntry.findMany({
      where: { ...payee, settlementId: null },
      select: { id: true, amountKobo: true },
    });
    const amountKobo = entries.reduce((sum, e) => sum + e.amountKobo, 0);
    if (amountKobo <= 0) throw new HttpError(409, "Nothing is owed to this provider.");
    const settlement = await tx.settlement.create({
      data: { ...payee, reference: reference("STL"), amountKobo, createdBy: actor.id },
    });
    const moved = await tx.ledgerEntry.updateMany({
      where: { id: { in: entries.map((e) => e.id) }, settlementId: null },
      data: { settlementId: settlement.id },
    });
    if (moved.count !== entries.length) {
      throw new HttpError(409, "The balance changed. Please try again.");
    }
    await audit(tx, actor, {
      action: "SETTLEMENT_CREATED",
      entityType: "SETTLEMENT",
      entityId: settlement.id,
      ...payee,
      detail: { amountKobo },
    });
    return settlement;
  });
}
