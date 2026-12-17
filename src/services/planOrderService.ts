import { serverBase } from "@/services/server";
import { apiRequest, ApiError, getToken } from "./api";

/** Plans bought in the mobile app, for an admin to check the payment. */

export type PlanOrderStatus =
  | "AWAITING_PAYMENT"
  | "PAYMENT_SUBMITTED"
  | "ACTIVE"
  | "DECLINED"
  | "CANCELLED";

export interface PlanOrder {
  id: string;
  serviceTitle: string;
  planName: string;
  optionName: string | null;
  priceText: string;
  amount: number;
  status: PlanOrderStatus;
  clientMessage: string | null;
  adminNotes: string | null;
  receiptFileName: string | null;
  receiptUploadedAt: string | null;
  createdAt: string;
  user: { name: string; email: string; patient: { id: string } | null };
}

export interface PlanOrderPage {
  data: PlanOrder[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export const planOrderService = {
  list(params: { page: number; status?: string }) {
    const q = new URLSearchParams({ page: String(params.page), limit: "20" });
    if (params.status) q.set("status", params.status);
    return apiRequest<PlanOrderPage>(`/api/plan-orders?${q}`);
  },
  activate: (id: string, body: { notes: string }) =>
    apiRequest(`/api/plan-orders/${id}/activate`, "POST", body),
  decline: (id: string, body: { notes: string; message: string }) =>
    apiRequest(`/api/plan-orders/${id}/decline`, "POST", body),
  async receipt(id: string): Promise<Blob> {
    const token = getToken();
    const res = await fetch(`${await serverBase()}/api/plan-orders/${id}/receipt`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError("Couldn't open the receipt. Please try again.", res.status);
    return res.blob();
  },
};
