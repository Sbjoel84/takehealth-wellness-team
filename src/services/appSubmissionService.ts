import { apiRequest } from "./api";

/** Everything the TakeHealth mobile app collects, for an admin to review. */

interface MedicalItem {
  id: string;
  label: string;
  status: "known" | "unknown";
  detail?: string;
}

export interface AppProfile {
  profile: {
    fullName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    gender: string;
    area: string;
    preferredLanguage: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    preferences: {
      facilityType: string;
      consultationMethod: string;
      accessibilityNeeds: string;
      appointmentTimes: string;
      budget: string;
      insurance: string;
    };
  };
  medical: Record<
    "allergies" | "medications" | "conditions" | "history" | "procedures" | "familyHistory",
    MedicalItem[]
  >;
  consents: { allowServiceMessages: boolean; allowResearchUse: boolean };
}

export interface AppAssessment {
  answers: { concern: string; startedWhen: string; severity: number; relevantHistory: string };
  need: { urgency: "emergency" | "urgent" | "routine"; specialty: string };
  questions: { question: string; answer: string }[];
}

export interface AppReading {
  type: string;
  value: number;
  value2?: number;
  unit: string;
  source: string;
  recordedAt: string;
}

export interface AppVisitRequest {
  facilityId: string;
  facilityName: string;
  reason: string;
  preferredDate: string;
  preferredTime: string;
  note?: string;
  cancelled: boolean;
}

export interface AppSummaryShare {
  facilityName: string;
  sections: { title: string; lines: string[] }[];
  notes: string;
}

interface DataByKind {
  PROFILE: AppProfile;
  ASSESSMENT: AppAssessment;
  READING: AppReading;
  APPOINTMENT_REQUEST: AppVisitRequest;
  SUMMARY_SHARE: AppSummaryShare;
  DELETION_REQUEST: Record<string, never>;
}

export type SubmissionKind = keyof DataByKind;
export type SubmissionStatus = "NEW" | "REVIEWED" | "CONFIRMED" | "DECLINED";

export type AppSubmission = {
  [K in SubmissionKind]: {
    id: string;
    kind: K;
    data: DataByKind[K];
    status: SubmissionStatus;
    urgent: boolean;
    adminNotes: string | null;
    clientMessage: string | null;
    appointmentId: string | null;
    reviewedAt: string | null;
    capturedAt: string;
    user: { id: string; name: string; email: string; patient: { id: string } | null };
  };
}[SubmissionKind];

export interface SubmissionPage {
  data: AppSubmission[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  /** How many NEW items of each kind are waiting. */
  waiting: Partial<Record<SubmissionKind, number>>;
  urgentWaiting: number;
}

const act = (id: string, action: string, body: object) =>
  apiRequest(`/api/app-submissions/${id}/${action}`, "POST", body);

export const appSubmissionService = {
  list(params: { page: number; status?: string; kind?: string; search?: string }) {
    const q = new URLSearchParams({ page: String(params.page), limit: "20" });
    if (params.status) q.set("status", params.status);
    if (params.kind) q.set("kind", params.kind);
    if (params.search) q.set("search", params.search);
    return apiRequest<SubmissionPage>(`/api/app-submissions?${q}`);
  },
  review: (id: string, body: { notes: string; message: string }) => act(id, "review", body),
  applyProfile: (id: string, body: { notes: string }) => act(id, "apply-profile", body),
  confirm: (id: string, body: { notes: string; providerId: string; scheduledAt: string }) =>
    act(id, "confirm", body),
  decline: (id: string, body: { notes: string; message: string }) => act(id, "decline", body),
};

export default appSubmissionService;
