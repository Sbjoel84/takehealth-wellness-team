import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { HttpError } from "../lib/http.js";
import { isPin, hashPin, verifyPassToken, type Subject } from "./credentials.js";
import { effectiveStatus, MEMBERSHIP_REFUSAL, remainingDays } from "./membership.js";
import { notify, peopleWith } from "./ops/notify.js";
import { minutesLate } from "./lateness.js";

/** A session open longer than this was forgotten, not still going. */
export const STALE_AFTER_MS = 16 * 60 * 60 * 1000;
/** Two scans this close are one scan that arrived twice. */
export const DUPLICATE_WINDOW_MS = 30 * 1000;

export type Method = "GATE_QR" | "PASS_QR" | "PIN" | "MEMBER_NO" | "STAFF_CODE" | "DESK";

export interface PunchResult {
  action: "CLOCK_IN" | "CLOCK_OUT";
  kind: "MEMBER" | "STAFF";
  name: string;
  at: Date;
  durationMinutes?: number;
  lateMinutes?: number;
  /** Members only, on the way in, so the desk can warn them to renew. */
  daysRemaining?: number;
}

/** Works out who a typed value belongs to: a 4-digit PIN, a member number or a staff code. */
export async function findByCode(raw: string): Promise<{ subject: Subject; method: Method } | null> {
  const value = raw.trim().toUpperCase();
  if (!value || value.length > 40) return null;
  if (isPin(value)) {
    const pinHash = hashPin(value);
    const [patient, staff] = await Promise.all([
      prisma.patient.findUnique({ where: { pinHash }, select: { id: true } }),
      prisma.fitdeskAssignment.findUnique({ where: { pinHash }, select: { userId: true } }),
    ]);
    if (patient && staff) throw new HttpError(409, "That PIN is shared. Ask the front desk to issue a new one.", "PIN_CLASH");
    if (patient) return { subject: { kind: "MEMBER", patientId: patient.id }, method: "PIN" };
    if (staff) return { subject: { kind: "STAFF", userId: staff.userId }, method: "PIN" };
    return null;
  }
  const [patient, staff] = await Promise.all([
    prisma.patient.findUnique({ where: { memberNumber: value }, select: { id: true } }),
    prisma.fitdeskAssignment.findUnique({ where: { staffCode: value }, select: { userId: true } }),
  ]);
  if (patient) return { subject: { kind: "MEMBER", patientId: patient.id }, method: "MEMBER_NO" };
  if (staff) return { subject: { kind: "STAFF", userId: staff.userId }, method: "STAFF_CODE" };
  return null;
}

/** Checks a personal pass and spends it, so a photographed pass cannot be scanned twice. */
export async function spendPass(token: string): Promise<Subject> {
  const pass = verifyPassToken(token);
  if (!pass) throw new HttpError(400, "This pass is not valid or has expired. Open a fresh one.", "BAD_PASS");
  try {
    await prisma.passUse.create({ data: { nonce: pass.nonce, expiresAt: pass.expiresAt } });
  } catch {
    throw new HttpError(409, "This pass was already scanned. Open a fresh one.", "PASS_USED");
  }
  return pass.subject;
}

/**
 * Clocks someone in, or out when they are already in. All of it happens on the server, in one
 * transaction that holds the person's row, so two scans at once cannot open two sessions.
 */
export function punch(subject: Subject, method: Method, recordedBy: { id: string; name: string } | null): Promise<PunchResult> {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const isMember = subject.kind === "MEMBER";
    const id = isMember ? subject.patientId : subject.userId;
    await lock(tx, isMember ? "patient" : "user", id);

    let name: string;
    let shiftStart = "08:00";
    if (isMember) {
      const patient = await tx.patient.findUnique({ where: { id } });
      if (!patient) throw new HttpError(404, "No member found.");
      if (patient.status !== "ACTIVE") throw new HttpError(403, "This membership is not active. Please see the front desk.", "NOT_ACTIVE");
      name = `${patient.firstName} ${patient.lastName}`.trim();
    } else {
      const staff = await tx.fitdeskAssignment.findUnique({ where: { userId: id }, include: { user: true } });
      if (!staff?.active) throw new HttpError(403, "This staff account is not active for FitDesk.", "NOT_ACTIVE");
      name = staff.user.name;
      shiftStart = staff.shiftStart;
    }

    const who = isMember ? { patientId: id } : { userId: id };
    const last = await tx.attendance.findFirst({ where: who, orderBy: { checkInAt: "desc" } });
    const lastEvent = last ? (last.checkOutAt ?? last.checkInAt) : null;
    if (lastEvent && now.getTime() - lastEvent.getTime() < DUPLICATE_WINDOW_MS) {
      throw new HttpError(429, `${name} was just recorded. Please wait a moment.`, "DUPLICATE_PUNCH");
    }

    let open = last && !last.checkOutAt && !last.autoClosed ? last : null;
    if (open && now.getTime() - open.checkInAt.getTime() > STALE_AFTER_MS) {
      await tx.attendance.update({ where: { id: open.id }, data: { autoClosed: true } });
      open = null;
    }

    if (open) {
      await tx.attendance.update({ where: { id: open.id }, data: { checkOutAt: now } });
      return {
        action: "CLOCK_OUT", kind: subject.kind, name, at: now,
        durationMinutes: Math.round((now.getTime() - open.checkInAt.getTime()) / 60_000),
      };
    }
    // Leaving is always allowed. Entering needs a paid, running membership, judged by its dates.
    let daysRemaining: number | undefined;
    if (isMember) {
      const membership = await tx.membership.findUnique({ where: { patientId: id } });
      const state = effectiveStatus(membership, now);
      daysRemaining = remainingDays(membership, now);
      if (state !== "ACTIVE") {
        const [code, message] = MEMBERSHIP_REFUSAL[state];
        throw new HttpError(403, message, code);
      }
    }
    const lateMinutes = isMember ? null : minutesLate(now, shiftStart);
    await tx.attendance.create({
      data: { kind: subject.kind, ...who, checkInAt: now, method, lateMinutes, recordedBy: recordedBy?.id ?? null },
    });
    if (lateMinutes && lateMinutes > 0) {
      await audit(tx, recordedBy, { action: "STAFF_LATE", entityType: "user", entityId: id, detail: { lateMinutes } });
      await notify(tx, await peopleWith(tx, ["gym_admin", "org_admin"]), { type: "STAFF_LATE", title: `${name} clocked in ${lateMinutes} min late`, link: "/admin/fitdesk" }, id);
    }
    return { action: "CLOCK_IN", kind: subject.kind, name, at: now, ...(lateMinutes != null && { lateMinutes }), ...(daysRemaining != null && { daysRemaining }) };
  });
}
