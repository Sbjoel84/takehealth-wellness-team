/** Turned on with REQUIRE_STAFF_MFA=true, after staff have had a chance to set it up. */
import { prisma } from "../db.js";

export const MFA_MESSAGE = "Staff must turn on two-step sign-in before continuing. Open Security & privacy.";

export async function lacksRequiredMfa(user: { id: string; role?: string; twoFactorEnabled?: boolean | null }) {
  if (process.env.REQUIRE_STAFF_MFA !== "true" || user.twoFactorEnabled) return false;
  if (user.role === "ADMIN" || user.role === "STAFF_ADMIN") return true;
  return !!(await prisma.fitdeskAssignment.findUnique({ where: { userId: user.id }, select: { userId: true } }));
}
