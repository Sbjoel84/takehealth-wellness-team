import { apiRequest } from "./api";
import type { Appointment, DashboardOverview, PaginatedResponse, Patient } from "@/lib/api-client";

/** How much is waiting for staff in each part of the admin area. */
export interface WaitingCounts {
  registrations: number;
  appSubmissions: number;
  planOrders: number;
  messages: number;
  enquiries: number;
  documents: number;
}

export const dashboardService = {
  getCounts: () => apiRequest<WaitingCounts>("/api/dashboard/counts"),

  async getOverview(params?: { from?: string; to?: string }) {
    const q = new URLSearchParams();
    if (params?.from) q.set("from", params.from);
    if (params?.to)   q.set("to",   params.to);
    const qs = q.toString();
    return apiRequest<DashboardOverview>(`/api/dashboard/overview${qs ? `?${qs}` : ""}`);
  },

  async getRecentPatients(limit = 5) {
    return apiRequest<PaginatedResponse<Patient>>(`/api/patients?page=1&limit=${limit}`);
  },

  async getRecentAppointments(limit = 5) {
    return apiRequest<PaginatedResponse<Appointment>>(`/api/appointments?page=1&limit=${limit}`);
  },
};

export default dashboardService;
