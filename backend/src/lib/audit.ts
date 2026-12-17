import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import type { Actor } from "./http.js";

export type Db = Prisma.TransactionClient | typeof prisma;

interface Entry {
  action: string;
  entityType: string;
  entityId: string;
  facilityId?: string | null;
  partnerId?: string | null;
  detail?: Prisma.InputJsonValue;
}

/**
 * Records who did what. Unlike the activity feed this is not best-effort: pass the
 * transaction, and an action that cannot be recorded does not happen.
 */
export const audit = (db: Db, actor: Pick<Actor, "id" | "name"> | null, entry: Entry) =>
  db.auditLog.create({
    data: { ...entry, actorId: actor?.id ?? null, actorName: actor?.name ?? "System" },
  });

const LOCKABLE = {
  facility: `SELECT id FROM "facility" WHERE id = $1 FOR UPDATE`,
  partner: `SELECT id FROM "partner_organisation" WHERE id = $1 FOR UPDATE`,
  transaction: `SELECT id FROM "transaction" WHERE id = $1 FOR UPDATE`,
  appointment: `SELECT id FROM "appointment" WHERE id = $1 FOR UPDATE`,
  order: `SELECT id FROM "product_order" WHERE id = $1 FOR UPDATE`,
  ops_request: `SELECT id FROM "ops_request" WHERE id = $1 FOR UPDATE`,
  expense: `SELECT id FROM "expense_claim" WHERE id = $1 FOR UPDATE`,
  inventory_item: `SELECT id FROM "inventory_item" WHERE id = $1 FOR UPDATE`,
  deliverable: `SELECT id FROM "deliverable" WHERE id = $1 FOR UPDATE`,
  program: `SELECT id FROM "workout_program" WHERE id = $1 FOR UPDATE`,
  assessment: `SELECT id FROM "fitness_assessment" WHERE id = $1 FOR UPDATE`,
  department_report: `SELECT id FROM "department_report" WHERE id = $1 FOR UPDATE`,
  patient: `SELECT id FROM "patient" WHERE id = $1 FOR UPDATE`,
  user: `SELECT id FROM "user" WHERE id = $1 FOR UPDATE`,
} as const;

/** Holds a row until the transaction ends, so two requests cannot both act on it. */
export const lock = (tx: Prisma.TransactionClient, table: keyof typeof LOCKABLE, id: string) =>
  tx.$queryRawUnsafe(LOCKABLE[table], id);
