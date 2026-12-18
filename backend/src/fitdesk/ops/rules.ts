/** The rules for requests, expenses and stock. Pure, so they can be tested without a database. */

export const DEPARTMENTS = [
  // The services TakeHealth offers.
  ["FITNESS", "Gym & Fitness"],
  ["SPA", "Spa & Massage"],
  ["SKINCARE", "Skin Care"],
  ["DENTAL", "Dental Clinic"],
  ["ELITE_SPORT", "Elite Sport Care"],
  ["REHAB", "Rehabilitative Care"],
  ["NUTRITION", "Nutrition & Dietetics"],
  ["COUNSELLING", "Counselling"],
  // The teams that serve them.
  ["FINANCE", "Finance & Accounts"],
  ["PROCUREMENT", "Procurement & Logistics"],
  ["FACILITIES", "Facilities & Maintenance"],
  ["ADMIN_HR", "Administration & HR"],
] as const;

/* ---------------- requests ---------------- */

export const REQUEST_TYPES = ["SERVICE", "EQUIPMENT", "CONSUMABLES", "MAINTENANCE", "SOFTWARE", "PURCHASE", "FACILITY", "HR", "OTHER"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export type RequestStatus = "DRAFT" | "SUBMITTED" | "IN_REVIEW" | "NEEDS_INFO" | "APPROVED" | "REJECTED" | "IN_PROGRESS" | "FULFILLED" | "COMPLETED" | "CANCELLED";
/** Waiting for someone to decide. */
export const AWAITING_DECISION: RequestStatus[] = ["SUBMITTED", "IN_REVIEW"];
/** Sent and not yet finished. A draft has not been sent, so it is not open. */
export const OPEN_STATUSES: RequestStatus[] = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO", "APPROVED", "IN_PROGRESS", "FULFILLED"];

const NEXT: Record<RequestStatus, RequestStatus[]> = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["IN_REVIEW", "APPROVED", "REJECTED", "NEEDS_INFO", "CANCELLED"],
  IN_REVIEW: ["APPROVED", "REJECTED", "NEEDS_INFO", "CANCELLED"],
  NEEDS_INFO: ["SUBMITTED", "CANCELLED"],
  APPROVED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["FULFILLED", "COMPLETED"],
  FULFILLED: ["COMPLETED"],
  REJECTED: [],
  COMPLETED: [],
  CANCELLED: [],
};
export const canMove = (from: string, to: string) => (NEXT[from as RequestStatus] ?? []).includes(to as RequestStatus);
export const nextSteps = (from: string) => NEXT[from as RequestStatus] ?? [];

export const PROCUREMENT_TYPES: string[] = ["PURCHASE", "EQUIPMENT", "CONSUMABLES"];
export const FACILITIES_TYPES: string[] = ["FACILITY", "MAINTENANCE"];

/** Whose decision a request type needs. Anything else goes to the lead of its department. */
export const laneOf = (type: string): "procurement_reviewer" | "facilities_reviewer" | "dept_lead" =>
  PROCUREMENT_TYPES.includes(type) ? "procurement_reviewer" : FACILITIES_TYPES.includes(type) ? "facilities_reviewer" : "dept_lead";

export interface Actor {
  userId: string;
  role: string | null;
  canApprove: boolean; // holds requests.approve
  isManager: boolean; // holds departments.manage
  leadOf: string[]; // department ids they lead
}

/** May this person decide a request? Never their own, and only in their lane. */
export function mayDecide(actor: Actor, req: { type: string; departmentId: string; requesterId: string }): boolean {
  if (req.requesterId === actor.userId) return false;
  if (actor.isManager) return true;
  if (!actor.canApprove) return false;
  const lane = laneOf(req.type);
  if (lane === "dept_lead") return actor.role === "dept_lead" && actor.leadOf.includes(req.departmentId);
  return actor.role === lane;
}

/** Who may make a given move. The state machine says what is possible; this says who can do it. */
export function mayMove(
  to: string,
  who: { isRequester: boolean; mayDecide: boolean; isAssignee: boolean },
): boolean {
  switch (to) {
    case "IN_REVIEW": case "APPROVED": case "REJECTED": case "NEEDS_INFO": return who.mayDecide;
    case "SUBMITTED": return who.isRequester; // sending a draft, or answering a request for more information
    case "CANCELLED": return who.isRequester || who.mayDecide;
    case "IN_PROGRESS": case "FULFILLED": case "COMPLETED": return who.mayDecide || who.isAssignee;
    default: return false;
  }
}

/* ---------------- deliverables ---------------- */

const D_NEXT: Record<string, string[]> = { TODO: ["IN_PROGRESS", "BLOCKED"], IN_PROGRESS: ["DONE", "BLOCKED", "TODO"], BLOCKED: ["IN_PROGRESS", "TODO"], DONE: [] };
export const canMoveDeliverable = (from: string, to: string) => (D_NEXT[from] ?? []).includes(to);
export const isOverdue = (d: { status: string; dueOn: string | null }, today: string) => d.status !== "DONE" && !!d.dueOn && d.dueOn < today;

/* ---------------- expenses ---------------- */

const E_NEXT: Record<string, string[]> = { SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"], APPROVED: ["PAID"], REJECTED: [], PAID: [], CANCELLED: [] };
export const canMoveExpense = (from: string, to: string) => (E_NEXT[from] ?? []).includes(to);
export const EXPENSE_CATEGORIES = ["TRAVEL", "SUPPLIES", "EQUIPMENT", "MAINTENANCE", "TRAINING", "MEALS", "COMMUNICATION", "OTHER"] as const;

/** Reviewers never decide on, or pay out, their own claim. */
export const mayReviewExpense = (reviewerId: string, claimantId: string, holdsReview: boolean) => holdsReview && reviewerId !== claimantId;

/* ---------------- stock ---------------- */

export type MovementType = "RECEIVE" | "ISSUE" | "ADJUST" | "TRANSFER" | "WASTAGE";
/** The signed change a movement makes. ADJUST is given already signed; RECEIVE and ISSUE are positive amounts. */
export function signedChange(type: MovementType, quantity: number): number {
  if (!Number.isInteger(quantity) || quantity === 0) throw new Error("The quantity must be a whole number that is not zero");
  if (type === "ADJUST") return quantity;
  if (quantity < 0) throw new Error("Enter the quantity as a positive number");
  return type === "RECEIVE" ? quantity : -quantity;
}
/** The new balance, or an error when stock would go below zero. */
export function nextBalance(onHand: number, change: number): number {
  const after = onHand + change;
  if (after < 0) throw new Error(`Only ${onHand} in stock`);
  return after;
}
export const isLow = (onHand: number, reorderLevel: number) => reorderLevel > 0 && onHand <= reorderLevel;

/* ---------------- receipts ---------------- */

/** A file's first bytes must match what it claims to be, so a renamed file is not stored as a receipt. */
export function matchesType(bytes: Uint8Array, mime: string): boolean {
  const at = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  switch (mime) {
    case "image/jpeg": return at(0xff, 0xd8, 0xff);
    case "image/png": return at(0x89, 0x50, 0x4e, 0x47);
    case "image/webp": return at(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    case "application/pdf": return at(0x25, 0x50, 0x44, 0x46);
    default: return false;
  }
}
