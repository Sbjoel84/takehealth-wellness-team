import { prisma } from "../db.js";

/** Recorded when someone signs up as staff. There is no role until a super admin approves them. */
export const STAFF_REQUESTED = "STAFF_ACCESS_REQUESTED";

export async function awaitingApproval(userId: string) {
  const asked = await prisma.auditLog.findFirst({ where: { action: STAFF_REQUESTED, entityType: "user", entityId: userId }, select: { id: true } });
  return !!asked && !(await prisma.fitdeskAssignment.findUnique({ where: { userId }, select: { userId: true } }));
}
