import { get } from "./ecosystem";
import { getToken } from "./api";
import { serverBase } from "./server";

export interface Dept { description: string | null; monthlyBudgetKobo: number | null; spentThisMonthKobo: number; id: string; code: string; name: string; active: boolean; pages: string[]; headcount: number; leads: { userId: string; name: string | null }[] }
export interface Staff { userId: string; name: string; role: string }
export interface Req {
  id: string; reference: string; department: string; departmentId: string; type: string; title: string; description: string | null; priority: string;
  status: string; neededBy: string | null; quantity: number | null; specification: string | null; estimatedCostKobo: number | null; sharedService: string | null; requester: string | null; assignee: string | null; createdAt: string; decidedAt: string | null;
}
export interface ReqDetail extends Req { assigneeId: string | null; canAssign: boolean; nextSteps: string[]; events: { id: string; from: string | null; to: string; by: string; note: string | null; at: string }[] }
export interface Expense {
  supplier: string | null;
  id: string; reference: string; title: string; category: string; amountKobo: number; incurredOn: string; description: string | null; department: string; status: string;
  claimant: string | null; claimantId: string; reviewedBy: string | null; reviewNote: string | null; paidBy: string | null; paidAt: string | null; paymentRef: string | null;
  createdAt: string; receipts: { id: string; fileName: string; mimeType: string; size: number }[];
}
export interface Item { minLevel: number; location: string | null; custodian: string | null; id: string; sku: string; name: string; category: string | null; unit: string; onHand: number; reorderLevel: number; active: boolean; department: string | null; low: boolean }
export interface Move { request: string | null; department: string | null; id: string; type: string; quantity: number; balanceAfter: number; reason: string | null; reference: string | null; by: string; at: string }
export interface Deliverable { progress: number; priority: string; definitionOfDone: string | null; id: string; title: string; description: string | null; department: string; assignee: string | null; assigneeId: string; dueOn: string | null; status: string; overdue: boolean }
export interface Notice { id: string; type: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: string }
export interface Report {
  period: string; from: string; to: string;
  departments: { departmentId: string; department: string;
    requests: { submitted: number; approved: number; rejected: number; completed: number; openNow: number; averageDecisionHours: number | null };
    deliverables: { completed: number; openNow: number; overdueNow: number };
    expenses: { claimedCount: number; claimedKobo: number; approvedKobo: number; paidKobo: number } }[];
  stock: { lowStockItemsNow: number; movements: { type: string; count: number; netQuantity: number }[] };
  totals: { requestsSubmitted: number; requestsOpenNow: number; expensesClaimedKobo: number; expensesPaidKobo: number; deliverablesCompleted: number; deliverablesOverdue: number };
}

export const REQUEST_TYPES: [string, string][] = [
  ["EQUIPMENT", "Equipment"], ["CONSUMABLES", "Consumables"], ["MAINTENANCE", "Maintenance"], ["SERVICE", "Service"], ["SOFTWARE", "Software"],
  ["FACILITY", "Facility"], ["PURCHASE", "Purchase"], ["HR", "HR"], ["OTHER", "Other"],
];
export const CATEGORIES = ["TRAVEL", "SUPPLIES", "EQUIPMENT", "MAINTENANCE", "TRAINING", "MEALS", "COMMUNICATION", "OTHER"];
export const myPages = () => get<{ pages: string[] }>("/api/fitdesk/me").then((m) => m.pages);

/** Receipts are private, so they are fetched with the person's sign-in and shown from memory. */
export async function openReceipt(claimId: string, receiptId: string) {
  const res = await fetch(`${await serverBase()}/api/fitdesk/expenses/${claimId}/receipts/${receiptId}`, { headers: { Authorization: `Bearer ${getToken() ?? ""}` }, credentials: "include" });
  if (!res.ok) throw new Error("The receipt could not be opened.");
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
