import { z } from "zod";
import { prisma } from "../../db.js";
import { audit, lock } from "../../lib/audit.js";
import { apiGroup, filled, HttpError, meta, paging, skipTake, text } from "../../lib/http.js";
import { has, opsActor } from "./common.js";
import { notify, peopleWith } from "./notify.js";
import { isLow, nextBalance, signedChange } from "./rules.js";

const api = apiGroup("/api/fitdesk", "FitDesk: inventory", "user");

const itemBody = z.object({
  sku: filled(40).transform((s) => s.toUpperCase()), name: filled(120), category: text(60).optional(), unit: text(20).default("unit"),
  departmentId: z.string().optional(), reorderLevel: z.number().int().min(0).max(1_000_000).default(0),
  minLevel: z.number().int().min(0).max(1_000_000).default(0), location: text(80).optional(), custodian: text(80).optional(),
});

const shape = (i: { id: string; sku: string; name: string; category: string | null; unit: string; onHand: number; reorderLevel: number; active: boolean; minLevel: number; location: string | null; custodian: string | null; department?: { name: string } | null }) => ({
  id: i.id, sku: i.sku, name: i.name, category: i.category, unit: i.unit, onHand: i.onHand, reorderLevel: i.reorderLevel, minLevel: i.minLevel, location: i.location, custodian: i.custodian, active: i.active,
  department: i.department?.name ?? null, low: isLow(i.onHand, i.reorderLevel),
});

api.get("/inventory", { summary: "Stock items", query: z.object({ ...paging, search: text(100).optional(), lowOnly: z.enum(["true", "false"]).optional() }) }, async ({ user, query: q }) => {
  await opsActor(user, ["inventory.view", "inventory.manage"]);
  const where = { ...(q.search && { OR: [{ name: has(q.search) }, { sku: has(q.search) }] }) };
  // "Low" compares two columns, which the query builder cannot do, so low items are found first.
  const lowIds = q.lowOnly === "true" ? (await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "inventory_item" WHERE active AND "reorderLevel" > 0 AND "onHand" <= "reorderLevel"`).map((r) => r.id) : null;
  const filter = lowIds ? { ...where, id: { in: lowIds } } : where;
  const [rows, total] = await Promise.all([
    prisma.inventoryItem.findMany({ where: filter, orderBy: { name: "asc" }, ...skipTake(q), include: { department: { select: { name: true } } } }),
    prisma.inventoryItem.count({ where: filter }),
  ]);
  return { data: rows.map(shape), meta: meta(q, total) };
});

api.post("/inventory", { summary: "Add a stock item. It starts at zero; receive stock to fill it", body: itemBody, status: 201 }, async ({ user, body }) => {
  await opsActor(user, ["inventory.manage"]);
  return prisma.$transaction(async (tx) => {
    const row = await tx.inventoryItem.create({ data: body, include: { department: { select: { name: true } } } });
    await audit(tx, user, { action: "INVENTORY_ITEM_CREATED", entityType: "inventory_item", entityId: row.id, detail: { sku: row.sku } });
    return shape(row);
  });
});

api.patch("/inventory/:id", { summary: "Change an item's details. Stock changes go through movements", body: itemBody.partial().extend({ active: z.boolean().optional() }) }, async ({ user, params, body }) => {
  await opsActor(user, ["inventory.manage"]);
  return prisma.$transaction(async (tx) => {
    const row = await tx.inventoryItem.update({ where: { id: params.id }, data: body, include: { department: { select: { name: true } } } });
    await audit(tx, user, { action: "INVENTORY_ITEM_CHANGED", entityType: "inventory_item", entityId: row.id, detail: body });
    return shape(row);
  });
});

api.post(
  "/inventory/:id/movements",
  {
    summary: "Receive, issue or adjust stock. Safe to send twice with the same key", status: 201,
    body: z.object({
      type: z.enum(["RECEIVE", "ISSUE", "ADJUST", "TRANSFER", "WASTAGE"]), quantity: z.number().int().min(-1_000_000).max(1_000_000), reason: text(300).optional(), reference: text(80).optional(),
      requestId: z.string().optional(), departmentId: z.string().optional(), idempotencyKey: z.string().trim().min(8).max(80).optional(),
    }),
  },
  async ({ user, params, body }) => {
    await opsActor(user, ["inventory.manage"]);
    if (["ADJUST", "WASTAGE"].includes(body.type) && !body.reason?.trim()) throw new HttpError(400, "Say why this stock is being corrected or written off.");
    if (body.type === "TRANSFER" && !body.departmentId) throw new HttpError(400, "Choose the department the stock is going to.");
    let change: number;
    try { change = signedChange(body.type, body.quantity); } catch (e) { throw new HttpError(400, (e as Error).message); }
    return prisma.$transaction(async (tx) => {
      await lock(tx, "inventory_item", params.id);
      if (body.idempotencyKey) {
        const again = await tx.inventoryMovement.findUnique({ where: { idempotencyKey: body.idempotencyKey } });
        if (again) {
          if (again.itemId !== params.id) throw new HttpError(409, "That key was used for another item.", "KEY_REUSED");
          return { replayed: true, balance: again.balanceAfter, movementId: again.id };
        }
      }
      const item = await tx.inventoryItem.findUnique({ where: { id: params.id } });
      if (!item) throw new HttpError(404, "Item not found.");
      if (!item.active) throw new HttpError(409, "This item is retired.", "RETIRED");
      if (body.requestId && !(await tx.opsRequest.findUnique({ where: { id: body.requestId }, select: { id: true } }))) throw new HttpError(400, "That request does not exist.");
      let balance: number;
      try { balance = nextBalance(item.onHand, change); } catch (e) { throw new HttpError(409, (e as Error).message, "INSUFFICIENT_STOCK"); }
      const m = await tx.inventoryMovement.create({
        data: {
          itemId: item.id, type: body.type, quantity: change, balanceAfter: balance, reason: body.reason?.trim(), reference: body.reference, requestId: body.requestId,
          departmentId: body.departmentId, idempotencyKey: body.idempotencyKey, actorId: user.id, actorName: user.name,
        },
      });
      await tx.inventoryItem.update({ where: { id: item.id }, data: { onHand: balance } });
      await audit(tx, user, { action: `STOCK_${body.type}`, entityType: "inventory_item", entityId: item.id, detail: { change, balance } });
      // Tell procurement once, when stock first drops to the reorder level.
      if (isLow(balance, item.reorderLevel) && !isLow(item.onHand, item.reorderLevel)) {
        await notify(tx, await peopleWith(tx, ["procurement_reviewer"]), { type: "LOW_STOCK", title: `Low stock: ${item.name}`, body: `${balance} ${item.unit} left (reorder at ${item.reorderLevel})`, link: "/admin/operations?tab=inventory" }, user.id);
      }
      return { replayed: false, balance, movementId: m.id };
    });
  },
);

api.get("/inventory/:id/movements", { summary: "An item's stock ledger", query: z.object({ ...paging }) }, async ({ user, params, query: q }) => {
  await opsActor(user, ["inventory.view", "inventory.manage"]);
  const where = { itemId: params.id };
  const [rows, total] = await Promise.all([
    prisma.inventoryMovement.findMany({ where, orderBy: { createdAt: "desc" }, ...skipTake(q) }),
    prisma.inventoryMovement.count({ where }),
  ]);
  // Show what each entry was for: the request it filled and the department it went to.
  const [requests, departments] = await Promise.all([
    prisma.opsRequest.findMany({ where: { id: { in: rows.flatMap((m) => m.requestId ?? []) } }, select: { id: true, reference: true } }),
    prisma.department.findMany({ where: { id: { in: rows.flatMap((m) => m.departmentId ?? []) } }, select: { id: true, name: true } }),
  ]);
  const requestRef = new Map(requests.map((r) => [r.id, r.reference]));
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  return {
    data: rows.map((m) => ({ request: (m.requestId && requestRef.get(m.requestId)) || null, department: (m.departmentId && deptName.get(m.departmentId)) || null, id: m.id, type: m.type, quantity: m.quantity, balanceAfter: m.balanceAfter, reason: m.reason, reference: m.reference, by: m.actorName, at: m.createdAt })),
    meta: meta(q, total),
  };
});

export default api.router;
