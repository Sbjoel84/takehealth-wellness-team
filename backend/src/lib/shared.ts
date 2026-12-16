import type { Transaction } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { audit } from "./audit.js";
import { payment as bankAccount } from "./catalog.js";
import { HttpError, text, type Actor, type apiGroup } from "./http.js";
import { startPayment, TRANSFER } from "./payments.js";
import { currentSubscription, CYCLES, quote, type Subject } from "./subscriptions.js";

/** A payment as the person who made it may see it. Commission stays between TakeHealth and the provider. */
export function transactionView(
  t: Transaction & {
    facility?: { name: string; address?: string | null } | null;
    partner?: { name: string; address?: string | null } | null;
  },
) {
  return {
    reference: t.reference,
    purpose: t.purpose,
    method: t.method,
    description: t.description,
    // For a subscription the seller is TakeHealth itself.
    seller: t.purpose === "SUBSCRIPTION" ? null : (t.facility ?? t.partner ?? null),
    amountKobo: t.amountKobo,
    discountKobo: t.discountKobo,
    refundedKobo: t.refundedKobo,
    currency: t.currency,
    status: t.status,
    checkoutUrl: t.status === "PENDING" ? t.checkoutUrl : null,
    byTransfer: t.gateway === TRANSFER,
    // Where to send the money, while a bank transfer is still to be made or checked.
    transfer:
      t.gateway === TRANSFER && ["PENDING", "FAILED", "MISMATCH"].includes(t.status)
        ? { ...bankAccount, proofSentAt: t.proofSentAt, declinedBecause: t.failureReason }
        : null,
    receiptNumber: t.receiptNumber,
    paidAt: t.paidAt,
    createdAt: t.createdAt,
  };
}

const purchase = z.object({
  planId: text(40).min(1),
  cycle: z.enum(CYCLES),
  discountCode: text(40).optional(),
  fromApp: z.boolean().optional(),
});

/** The same subscription endpoints for a client (`/subscription`) and a facility. */
export function subscriptionEndpoints(
  api: ReturnType<typeof apiGroup>,
  prefix: string,
  subjectOf: (user: Actor, params: Record<string, string>) => Promise<Subject>,
) {
  const path = `${prefix}/subscription`;

  api.get(path, { summary: "Current plan, or null" }, async ({ user, params }) => {
    const subject = await subjectOf(user, params);
    const s = await currentSubscription(prisma, subject);
    return {
      subscription: s && {
        id: s.id,
        status: s.status,
        cycle: s.cycle,
        plan: { id: s.plan.id, code: s.plan.code, name: s.plan.name, rank: s.plan.rank, entitlements: s.plan.entitlements },
        currentPeriodStart: s.currentPeriodStart,
        currentPeriodEnd: s.currentPeriodEnd,
        graceEndsAt: s.graceEndsAt,
        nextPlan: s.nextPlan && { id: s.nextPlan.id, name: s.nextPlan.name },
        nextCycle: s.nextCycle,
        cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      },
    };
  });

  api.post(
    `${path}/quote`,
    { summary: "What a plan would cost now, with credit and discount", body: purchase },
    async ({ user, params, body }) =>
      (await quote(prisma, await subjectOf(user, params), body.planId, body.cycle, body.discountCode)).quote,
  );

  api.post(
    path,
    { summary: "Subscribe, renew, upgrade, or change plan at the next renewal", body: purchase },
    async ({ user, params, body }) => {
      const subject = await subjectOf(user, params);
      const q = await quote(prisma, subject, body.planId, body.cycle, body.discountCode);
      if (!q.intent) {
        // A smaller plan starts when the period already paid for ends.
        const keep = q.quote.kind === "KEEP";
        await prisma.$transaction(async (tx) => {
          await tx.subscription.update({
            where: { id: q.currentId! },
            data: {
              nextPlanId: keep ? null : body.planId,
              nextCycle: keep ? null : body.cycle,
              cancelAtPeriodEnd: false,
            },
          });
          await audit(tx, user, {
            action: "SUBSCRIPTION_CHANGE_PLANNED",
            entityType: "SUBSCRIPTION",
            entityId: q.currentId!,
            ...("facilityId" in subject ? subject : {}),
            detail: { plan: q.quote.planName, cycle: body.cycle },
          });
        });
        return { quote: q.quote, payment: null };
      }
      const payment = await startPayment({
        payer: user,
        purpose: "SUBSCRIPTION",
        amountKobo: q.quote.totalKobo,
        description: `${q.quote.planName} plan, ${body.cycle.toLowerCase()}`,
        intent: q.intent,
        discountId: q.discountId,
        discountKobo: q.quote.discountKobo,
        fromApp: body.fromApp,
      });
      return { quote: q.quote, payment: transactionView(payment) };
    },
  );

  api.post(
    `${path}/cancel`,
    { summary: "Stop at the end of the paid period, or undo that", body: z.object({ cancel: z.boolean() }) },
    async ({ user, params, body }) => {
      const subject = await subjectOf(user, params);
      const s = await currentSubscription(prisma, subject);
      if (!s) throw new HttpError(404, "There is no plan to cancel.");
      await prisma.$transaction(async (tx) => {
        await tx.subscription.update({ where: { id: s.id }, data: { cancelAtPeriodEnd: body.cancel } });
        await audit(tx, user, {
          action: body.cancel ? "SUBSCRIPTION_CANCEL_PLANNED" : "SUBSCRIPTION_CANCEL_UNDONE",
          entityType: "SUBSCRIPTION",
          entityId: s.id,
          ...("facilityId" in subject ? subject : {}),
        });
      });
    },
  );
}
