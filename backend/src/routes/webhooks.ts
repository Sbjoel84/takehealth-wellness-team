import { raw, Router, type Request, type Response } from "express";
import { prisma } from "../db.js";
import { audit } from "../lib/audit.js";
import { gateway, type GatewayEvent } from "../lib/gateway.js";
import { confirmPayment, finishRefund } from "../lib/payments.js";

// The payment provider calls this. It needs the raw body, because the signature covers the
// exact bytes sent, so it is mounted before the JSON parser.
const router = Router();

async function handle(event: GatewayEvent): Promise<string> {
  const t = event.reference
    ? await prisma.transaction.findUnique({ where: { reference: event.reference } })
    : null;
  if (!t) return "ignored: not one of our payments";
  switch (event.type) {
    case "payment":
      // Only a prompt to ask the provider. What the message says is never taken as proof.
      return (await confirmPayment(t.reference)).status;
    case "refund-processed":
    case "refund-failed": {
      const refund = await prisma.refund.findFirst({
        where: { transactionId: t.id, status: "PENDING", ...(event.amountKobo ? { amountKobo: event.amountKobo } : {}) },
        orderBy: { createdAt: "asc" },
      });
      if (!refund) return "ignored: no refund waiting";
      await finishRefund(refund.id, event.type === "refund-processed");
      return event.type;
    }
    case "dispute":
      await prisma.$transaction([
        prisma.transaction.update({
          where: { id: t.id },
          data: { attention: "The client's bank has opened a dispute. Answer it with the payment provider." },
        }),
        audit(prisma, null, {
          action: "PAYMENT_DISPUTED",
          entityType: "TRANSACTION",
          entityId: t.id,
          facilityId: t.facilityId,
          partnerId: t.partnerId,
        }),
      ]);
      return "flagged";
    default:
      return "ignored";
  }
}

router.post("/paystack", raw({ type: "*/*", limit: "1mb" }), async (req: Request, res: Response): Promise<void> => {
  const provider = gateway();
  if (!provider) {
    res.status(503).json({ message: "Online payment is off." });
    return;
  }
  let event: GatewayEvent | null = null;
  try {
    event = Buffer.isBuffer(req.body) ? provider.readWebhook(req.body, req.header("x-paystack-signature")) : null;
  } catch {
    event = null;
  }
  if (!event) {
    res.status(401).json({ message: "Bad signature" });
    return;
  }
  try {
    const seen = await prisma.paymentEvent.findUnique({ where: { eventKey: event.key } });
    if (!seen) {
      const outcome = await handle(event);
      // Recorded only once handled, so a failure part-way is tried again when it is resent.
      await prisma.paymentEvent.upsert({
        where: { eventKey: event.key },
        create: { gateway: provider.name, eventKey: event.key, type: event.name, reference: event.reference, outcome },
        update: {},
      });
    }
    res.json({ received: true });
  } catch (err) {
    console.error("Webhook failed:", (err as Error).message);
    // Anything but 200 makes the provider send it again later.
    res.status(500).json({ message: "Try again" });
  }
});

export default router;
