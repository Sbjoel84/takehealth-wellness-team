import { prisma } from "../../db.js";
import { HttpError, type Actor as User } from "../../lib/http.js";
import { accessOf } from "../access.js";
import { can, type Page } from "../permissions.js";
import type { Actor } from "./rules.js";

/** Who is acting, in the terms the rules use. Denies when they hold none of the pages asked for. */
export async function opsActor(user: User, anyOf: Page[]) {
  const { access, assignment } = await accessOf(user);
  if (!anyOf.some((p) => can(access, p))) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const leadOf = (await prisma.departmentMember.findMany({ where: { userId: user.id, isLead: true }, select: { departmentId: true } })).map((m) => m.departmentId);
  const actor: Actor = {
    userId: user.id,
    role: access.role,
    canApprove: can(access, "requests.approve"),
    isManager: can(access, "departments.manage"),
    leadOf,
  };
  return { access, assignment, actor };
}

export const has = (value: string) => ({ contains: value, mode: "insensitive" as const });
export const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
export const asDay = (d: Date) => d.toISOString().slice(0, 10);

/** Names for a list of user ids, so lists can show people without exposing more than their name. */
export async function namesOf(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((i): i is string => !!i))];
  const rows = unique.length ? await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }) : [];
  const map = new Map(rows.map((r) => [r.id, r.name]));
  return (id: string | null | undefined) => (id ? (map.get(id) ?? "Unknown") : null);
}
