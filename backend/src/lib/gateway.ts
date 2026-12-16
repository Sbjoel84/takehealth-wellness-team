import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** What TakeHealth needs from a payment provider. Swap the adapter to change provider. */
export interface Gateway {
  name: string;
  start(input: {
    reference: string;
    amountKobo: number;
    email: string;
    callbackUrl: string;
  }): Promise<{ checkoutUrl: string }>;
  verify(reference: string): Promise<{
    status: "success" | "failed" | "pending";
    amountKobo: number;
    currency: string;
    id: string;
    reason?: string;
  }>;
  refund(input: { reference: string; amountKobo: number }): Promise<{ id: string; processed: boolean }>;
  /** Null when the signature is wrong. */
  readWebhook(raw: Buffer, signature: string | undefined): GatewayEvent | null;
}

export interface GatewayEvent {
  key: string;
  type: "payment" | "refund-processed" | "refund-failed" | "dispute" | "other";
  name: string;
  reference: string | null;
  amountKobo: number | null;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    /** True when the provider clearly said no. False when we can't tell what happened. */
    readonly refused: boolean,
  ) {
    super(message);
  }
}

const EVENTS: Record<string, GatewayEvent["type"]> = {
  "charge.success": "payment",
  "refund.processed": "refund-processed",
  "refund.failed": "refund-failed",
  "charge.dispute.create": "dispute",
};

function paystack(secret: string): Gateway {
  const base = (process.env.PAYSTACK_BASE_URL || "https://api.paystack.co").replace(/\/$/, "");

  async function call<T>(path: string, body?: object): Promise<T> {
    let response: Response;
    let json: { status?: boolean; message?: string; data?: T } | null;
    try {
      response = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      json = (await response.json().catch(() => null)) as typeof json;
    } catch {
      throw new GatewayError("The payment service can't be reached.", false);
    }
    if (!response.ok || !json?.status || !json.data) {
      const refused = response.status >= 400 && response.status < 500;
      throw new GatewayError(json?.message ?? "The payment service refused the request.", refused);
    }
    return json.data;
  }

  return {
    name: "paystack",
    async start({ reference, amountKobo, email, callbackUrl }) {
      const data = await call<{ authorization_url: string }>("/transaction/initialize", {
        reference,
        email,
        amount: amountKobo,
        currency: "NGN",
        callback_url: callbackUrl,
      });
      return { checkoutUrl: data.authorization_url };
    },
    async verify(reference) {
      const d = await call<{
        id: number;
        status: string;
        amount: number;
        currency: string;
        gateway_response?: string;
      }>(`/transaction/verify/${encodeURIComponent(reference)}`);
      return {
        // "abandoned" means not finished yet: the checkout page still works.
        status: d.status === "success" || d.status === "failed" ? d.status : "pending",
        amountKobo: Number(d.amount),
        currency: d.currency,
        id: String(d.id),
        reason: d.gateway_response,
      };
    },
    async refund({ reference, amountKobo }) {
      const d = await call<{ id: number; status: string }>("/refund", {
        transaction: reference,
        amount: amountKobo,
      });
      return { id: String(d.id), processed: d.status === "processed" };
    },
    readWebhook(raw, signature) {
      const expected = createHmac("sha512", secret).update(raw).digest();
      const given = Buffer.from(signature ?? "", "hex");
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      const { event, data } = JSON.parse(raw.toString("utf8")) as {
        event: string;
        data?: {
          reference?: string;
          transaction_reference?: string;
          transaction?: { reference?: string };
          amount?: number | string;
        };
      };
      return {
        key: `paystack:${createHash("sha256").update(raw).digest("hex")}`,
        type: EVENTS[event] ?? "other",
        name: event,
        reference: data?.transaction_reference ?? data?.transaction?.reference ?? data?.reference ?? null,
        amountKobo: data?.amount == null ? null : Number(data.amount),
      };
    },
  };
}

let cached: Gateway | null | undefined;
/** Null until a payment provider's key is set. Online payment is then not offered anywhere. */
export function gateway(): Gateway | null {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (cached === undefined) cached = key ? paystack(key) : null;
  return cached;
}
