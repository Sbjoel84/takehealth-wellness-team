import { serverBase } from "@/services/server";
import { ApiError, apiRequest, getToken } from "./api";

/** Facilities, bookings, plans, payments, insurance and products. Amounts are in kobo. */

export const get = <T>(path: string) => apiRequest<T>(path);
export const post = <T = unknown>(path: string, body: object = {}) => apiRequest<T>(path, "POST", body);
export const patch = <T = unknown>(path: string, body: object) => apiRequest<T>(path, "PATCH", body);
export const put = <T = unknown>(path: string, body: object) => apiRequest<T>(path, "PUT", body);
export const remove = (path: string) => apiRequest(path, "DELETE");

export const query = (values: Record<string, string | number | boolean | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== "" && value != null && value !== false) q.set(key, String(value));
  }
  const text = q.toString();
  return text ? `?${text}` : "";
};

export const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : "That didn't work. Please try again.";

/* ---------------- shapes ---------------- */

export interface Meta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
export interface OpenPeriod {
  day: number;
  open: string;
  close: string;
}
export interface Category {
  code: string;
  name: string;
  group: string;
  types: string[];
  active: boolean;
}
export interface DirectoryMeta {
  categories: Category[];
  states: string[];
}
export interface PublicService {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  priceKobo: number | null;
  durationMinutes: number | null;
}
export interface PublicFacility {
  id: string;
  name: string;
  category: { code: string; name: string; group: string } | null;
  type: string | null;
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  lga: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
  hours: OpenPeriod[];
  openNow: boolean;
  services: PublicService[];
  insurers: { id: string; name: string }[];
  distanceKm?: number | null;
  featured?: boolean;
}
export interface FacilityProfile extends PublicFacility {
  branches: { id: string; name: string; address: string | null; city: string | null; state: string | null }[];
  payment: { direct: boolean; platform: boolean };
}
export interface DocumentInfo {
  id: string;
  requirementKey: string;
  label: string;
  fileName: string;
  licenceNumber: string | null;
  issuer: string | null;
  expiresAt: string | null;
  status: "PENDING" | "VERIFIED" | "REJECTED" | "REPLACED";
  reviewNote: string | null;
  createdAt: string;
}
export interface ChecklistItem {
  key: string;
  kind: "DOCUMENT" | "LICENCE" | "FIELD";
  label: string;
  help: string | null;
  required: boolean;
  state: "MISSING" | "ANSWERED" | "PENDING" | "VERIFIED" | "REJECTED" | "EXPIRED";
  document: DocumentInfo | null;
}
export interface Application {
  id: string;
  reference: string;
  name: string;
  status: string;
  listed: boolean;
  editable: boolean;
  reviewMessage: string | null;
  checklist: ChecklistItem[];
  missing: string[];
  agreementVersion: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  licenceValidUntil: string | null;
}
export interface FacilityRecord extends Application {
  parentId: string | null;
  registrationNumber: string | null;
  categoryCode: string | null;
  type: string | null;
  ownershipType: string | null;
  ownerName: string | null;
  contactName: string | null;
  contactRole: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  lga: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
  hours: OpenPeriod[];
  answers: Record<string, string>;
  insuranceClaims: { organisation: string; number: string }[];
  acceptsDirect: boolean;
  acceptsPlatform: boolean;
  slotMinutes: number;
  slotCapacity: number;
}
export interface Branch {
  id: string;
  name: string;
  status: string;
  city: string | null;
  state: string | null;
}
export type Permission = "PROFILE" | "DOCUMENTS" | "SERVICES" | "BOOKINGS" | "FINANCE" | "STAFF";
export interface MyFacility extends FacilityRecord {
  me: { isOwner: boolean; permissions: Permission[] };
  branches: Branch[];
}
export interface Organisation extends Application {
  kind: "INSURER" | "HMO" | "MERCHANT";
  registrationNumber: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  website: string | null;
  address: string | null;
  state: string | null;
  description: string | null;
}
export interface AuditEntry {
  id: string;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string;
  detail: Record<string, unknown> | null;
  createdAt: string;
}
export interface Agreement {
  version: string;
  providerAgreement: string;
  serviceLevelAgreement: string;
}

export type Cycle = "MONTHLY" | "QUARTERLY" | "ANNUAL";
export interface Entitlement {
  key: string;
  label: string;
  limit: number | null;
}
export interface Plan {
  id: string;
  code: string;
  audience: "CLIENT" | "FACILITY";
  name: string;
  description: string | null;
  rank: number;
  entitlements: Entitlement[];
  prices: { cycle: Cycle; amountKobo: number }[];
}
export interface Subscription {
  id: string;
  status: string;
  cycle: Cycle;
  plan: Plan;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  graceEndsAt: string;
  nextPlan: { id: string; name: string } | null;
  nextCycle: Cycle | null;
  cancelAtPeriodEnd: boolean;
}
export interface Quote {
  kind: "NEW" | "RENEWAL" | "UPGRADE" | "CHANGE_AT_RENEWAL" | "KEEP";
  planName: string;
  cycle: Cycle;
  priceKobo: number;
  creditKobo: number;
  discountKobo: number;
  totalKobo: number;
  startsAt: string;
  endsAt: string;
}
export interface Payment {
  reference: string;
  purpose: string;
  method: "PLATFORM" | "DIRECT" | "FREE";
  description: string;
  seller: { name: string; address?: string | null } | null;
  amountKobo: number;
  discountKobo: number;
  refundedKobo: number;
  status: string;
  checkoutUrl: string | null;
  byTransfer: boolean;
  /** Where to send the money, until a bank transfer is confirmed. */
  transfer: {
    bankName: string;
    accountName: string;
    accountNumber: string;
    proofSentAt: string | null;
    declinedBecause: string | null;
  } | null;
  receiptNumber: string | null;
  paidAt: string | null;
  createdAt: string;
}
export interface Booking {
  id: string;
  reference: string;
  scheduledAt: string;
  status: string;
  notes: string | null;
  cancelReason: string | null;
  paymentMethod: "DIRECT" | "PLATFORM" | null;
  paymentStatus: string | null;
  priceKobo: number | null;
  /** A receipt has been sent and TakeHealth is checking it. */
  checkingPayment?: boolean;
  facility: { id: string; name: string; address: string | null; city: string | null; phone: string | null } | null;
  facilityService: { id: string; name: string } | null;
}
export interface Insurer {
  id: string;
  name: string;
  kind: string;
  plans: { id: string; name: string; description: string | null; coverage: string[] }[];
}
export interface Product {
  id: string;
  name: string;
  category: "MEDICAL_EQUIPMENT" | "WELLNESS";
  description: string | null;
  priceKobo: number;
  stock: number;
  status?: string;
  reviewNote?: string | null;
  partner?: { id: string; name: string };
}
export interface Order {
  id: string;
  reference: string;
  totalKobo: number;
  status: string;
  deliveryName: string;
  deliveryPhone: string;
  deliveryAddress: string;
  createdAt: string;
  checkingPayment?: boolean;
  items: { id: string; name: string; unitPriceKobo: number; quantity: number }[];
  partner?: { id: string; name: string };
}
export interface Settlement {
  id?: string;
  reference: string;
  amountKobo: number;
  status: string;
  bankReference: string | null;
  paidAt: string | null;
  createdAt: string;
}

/* ---------------- showing values ---------------- */

export const naira = (kobo: number | null | undefined) =>
  kobo == null
    ? "Price on request"
    : `₦${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: kobo % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Naira typed by a person, as kobo. Null when it isn't an amount. */
export const toKobo = (value: string): number | null => {
  const amount = Number(value.replace(/[₦,\s]/g, ""));
  return value.trim() && Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
};

// Visits happen in Nigeria, so times are shown in Lagos time wherever the reader is.
const LAGOS = { timeZone: "Africa/Lagos" };
export const dateText = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium", ...LAGOS });
export const timeText = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeStyle: "short", ...LAGOS });
export const whenText = (iso: string) => `${dateText(iso)}, ${timeText(iso)}`;
/** Today in Lagos, as YYYY-MM-DD, `add` days on. */
export const dayKey = (add = 0) => new Date(Date.now() + 3_600_000 + add * 86_400_000).toISOString().slice(0, 10);

export const words = (value: string) => {
  const text = value.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const CYCLES: Record<Cycle, string> = { MONTHLY: "Monthly", QUARTERLY: "Quarterly", ANNUAL: "Yearly" };
export const PER: Record<Cycle, string> = { MONTHLY: "a month", QUARTERLY: "a quarter", ANNUAL: "a year" };
export const STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi",
  "Edo", "Ekiti", "Enugu", "FCT", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara",
  "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara",
];

/* ---------------- files ---------------- */

export const FILE_TYPES = "application/pdf,image/jpeg,image/png,image/webp";
export const MAX_FILE = 5 * 1024 * 1024;

export const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });

/** Opens a private document in a new tab. The session goes in a header, never in the address. */
export async function openDocument(path: string) {
  // Opened first, while the click still counts, or the browser blocks it.
  const tab = window.open("", "_blank");
  try {
    const token = getToken();
    const res = await fetch(`${await serverBase()}${path}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError("The document couldn't be opened.", res.status);
    const url = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

const BACK = "payment-return-to";
/** Where the person was before paying. */
export const returnPath = () => sessionStorage.getItem(BACK) ?? "/portal/care";

/** Shows the bank details or the payment page. False when there was nothing to pay. */
export function goToPayment(payment: Payment | null): boolean {
  if (payment?.transfer) {
    window.location.assign(`/portal/payments/${encodeURIComponent(payment.reference)}`);
    return true;
  }
  if (payment?.status !== "PENDING" || !payment.checkoutUrl) return false;
  sessionStorage.setItem(BACK, window.location.pathname + window.location.search);
  window.location.assign(payment.checkoutUrl);
  return true;
}
