import { prisma } from "../db.js";
import type { Prisma } from "@prisma/client";

export type ActivityType =
  | "REGISTRATION_SUBMITTED"
  | "REGISTRATION_APPROVED"
  | "RECEIPT_UPLOADED"
  | "PROVIDER_ASSIGNED"
  | "APPOINTMENT_SCHEDULED"
  | "APPOINTMENT_CONFIRMED"
  | "APPOINTMENT_RESCHEDULED"
  | "APPOINTMENT_CANCELLED"
  | "APPOINTMENT_COMPLETED"
  | "APPOINTMENT_DECLINED"
  | "SUBMISSION_REVIEWED"
  | "PLAN_ACTIVATED"
  | "PLAN_DECLINED"
  | "DOCUMENT_SHARED"
  | "DOCUMENT_VERIFIED"
  | "PAYMENT_RECEIVED"
  | "PAYMENT_REFUNDED"
  | "PAYMENT_PROBLEM"
  | "SUBSCRIPTION_REMINDER"
  | "SUBSCRIPTION_UPDATED"
  | "LICENCE_REMINDER"
  | "APPLICATION_UPDATED"
  | "BOOKING_RECEIVED"
  | "ORDER_UPDATED"
  | "INSURANCE_UPDATED";

interface LogActivityInput {
  type: ActivityType;
  message: string;
  userId?: string | null;
  patientId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Append one entry to a client's activity feed. Best-effort: any failure is
 * swallowed so logging never breaks the request that triggered it.
 */
export async function logActivity(input: LogActivityInput): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        type: input.type,
        message: input.message,
        userId: input.userId ?? null,
        patientId: input.patientId ?? null,
        metadata: input.metadata,
      },
    });
  } catch (err) {
    console.error("logActivity failed:", (err as Error).message);
  }
}
