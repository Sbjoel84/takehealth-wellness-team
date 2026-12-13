import { apiRequest } from "./api";

/** Messages sent through the website's contact form. */
export interface Enquiry {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  service: string | null;
  message: string;
  handledAt: string | null;
  createdAt: string;
}

export const enquiryService = {
  send: (enquiry: { name: string; email: string; phone: string; service: string; message: string }) =>
    apiRequest("/api/enquiries", "POST", enquiry),
  list: (params: { page: number; status: string }) =>
    apiRequest<{ data: Enquiry[]; meta: { total: number; totalPages: number } }>(
      `/api/enquiries?page=${params.page}&status=${params.status}`
    ),
  setHandled: (id: string, handled: boolean) => apiRequest(`/api/enquiries/${id}`, "PATCH", { handled }),
};
