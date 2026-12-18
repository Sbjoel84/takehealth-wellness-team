import { get, post, put, remove, words } from "./ecosystem";

export interface FitdeskMe {
  role: string | null;
  pages: string[];
  staffCode: string | null;
  memberNumber: string | null;
}
export interface GateCode {
  token: string;
  expiresAt: string;
  path: string;
}
export interface PunchResult {
  success: true;
  action: "CLOCK_IN" | "CLOCK_OUT";
  kind: "MEMBER" | "STAFF";
  name: string;
  at: string;
  durationMinutes?: number;
  lateMinutes?: number;
  daysRemaining?: number;
}

export const fitdeskApi = {
  me: () => get<FitdeskMe>("/api/fitdesk/me"),
  gate: () => get<GateCode>("/api/fitdesk/gate"),
  punch: (value: string) => post<PunchResult>("/api/fitdesk/kiosk/punch", { value }),
  scanGate: (token: string) => post<PunchResult>("/api/fitdesk/gate/scan", { token }),
  pass: () => get<{ token: string; expiresAt: string }>("/api/fitdesk/me/pass"),
};

export const LOW_DAYS = 5;
export const describePunch = (r: PunchResult) =>
  r.action === "CLOCK_IN"
    ? `${r.name} clocked in${r.lateMinutes ? ` (${r.lateMinutes} min late)` : ""}.${r.daysRemaining != null && r.daysRemaining <= LOW_DAYS ? ` Only ${r.daysRemaining} day${r.daysRemaining === 1 ? "" : "s"} left: please renew.` : ""}`
    : `${r.name} clocked out${r.durationMinutes != null ? ` after ${r.durationMinutes} min` : ""}.`;

/* ---------------- gym membership. Amounts are in kobo ---------------- */

export type MembershipState = "NONE" | "PENDING" | "ACTIVE" | "EXPIRED" | "FROZEN" | "CANCELLED";
export interface GymPlan {
  features?: string[];
  enrolled?: number;
  id: string;
  name: string;
  description: string | null;
  priceKobo: number;
  durationDays: number;
  active: boolean;
}
export interface MembershipRow {
  id: string;
  patientId: string;
  name: string;
  memberNumber: string | null;
  phone: string | null;
  plan: string | null;
  cycleDays?: number | null;
  trainer?: string | null;
  inside?: boolean;
  streakDays?: number;
  monthRatePercent?: number;
  unpaidKobo: number;
  status: MembershipState;
  startsAt: string | null;
  expiresAt: string | null;
  remainingDays: number;
}
export interface Cycle {
  startWeightKg: number | null;
  endWeightKg: number | null;
  id: string;
  planName: string;
  durationDays: number;
  priceKobo: number;
  discountKobo: number;
  dueKobo: number;
  paidKobo: number;
  status: "AWAITING_PAYMENT" | "PAID" | "CANCELLED";
  startsAt: string | null;
  endsAt: string | null;
  payments: { id: string; amountKobo: number; method: string; reference: string | null; createdAt: string }[];
}
export interface MembershipDetail {
  status: MembershipState;
  startsAt: string | null;
  expiresAt: string | null;
  remainingDays: number;
  cycles: Cycle[];
}

export const PAY_METHODS: [string, string][] = [["CASH", "Cash"], ["TRANSFER", "Bank transfer"], ["POS", "POS"], ["ONLINE", "Online"]];
export const newKey = () => crypto.randomUUID();

export const membershipApi = {
  sell: (patientId: string, body: object) => post<MembershipDetail>(`/api/fitdesk/members/${patientId}/membership/cycles`, body),
  pay: (cycleId: string, body: object) => post<MembershipDetail>(`/api/fitdesk/membership-cycles/${cycleId}/payments`, body),
  freeze: (patientId: string) => post<MembershipDetail>(`/api/fitdesk/members/${patientId}/membership/freeze`),
  reactivate: (patientId: string) => post<MembershipDetail>(`/api/fitdesk/members/${patientId}/membership/reactivate`),
  detail: (patientId: string) => get<MembershipDetail>(`/api/fitdesk/members/${patientId}/membership`),
  mine: () => get<MembershipDetail>("/api/fitdesk/me/membership"),
};

/* ---------------- member portal and dashboard ---------------- */

export interface MemberOverview {
  profile: { name: string; email: string | null; phone: string | null; memberNumber: string | null; memberSince: string };
  trainer: { name: string; specialty: string | null } | null;
  membership: {
    status: MembershipState; plan: string | null; startsAt: string | null; expiresAt: string | null;
    remainingDays: number; periodDays: number | null;
  };
  visits: { thisMonth: number; minutesThisMonth: number; insideNow: boolean };
}
export interface Visit {
  id: string;
  checkInAt: string;
  checkOutAt: string | null;
  autoClosed: boolean;
  durationMinutes: number | null;
}
export interface Dashboard {
  asOf: string;
  floor?: { staff: number; coaches: number; checkInsToday: number; checkOutsToday: number; openRequests: number; reportsAwaiting: number };
  operations: {
    pendingApprovals: { requests: number; expenseClaims: number };
    expenses: { awaitingPaymentCount: number; awaitingPaymentKobo: number; approvedThisMonthKobo: number };
    lowStockItems: number;
    departmentPerformance: { department: string; requestsSubmitted: number; requestsOpen: number; requestsCompleted: number; averageDecisionHours: number | null; deliverablesOverdue: number }[];
  };
  members: { active: number; expired: number; frozen: number; pending: number; checkedInNow: number };
  attendance: { visitorsToday: number; ratePercent: number | null; staffCheckedInNow: number };
  growth: { newMembersThisMonth: number; periodsStartedThisMonth: number; activeSharePercent: number | null };
  revenue: { lastMonthKobo: number; todayKobo: number; monthToDateKobo: number; yearToDateKobo: number; byMonth: { month: string; totalKobo: number }[] };
  planDistribution: { name: string; members: number }[];
  renewals: {
    endingWithin24Hours: number; endingWithin5Days: number; endingWithin7Days: number; endingWithin30Days: number;
    soonest: { patientId: string; name: string; phone: string | null; expiresAt: string; remainingDays: number }[];
  };
  staffAlerts: {
    late: { userId: string; name: string; lateMinutes: number; at: string }[];
    absent: { userId: string; name: string; shiftStart: string }[];
    absenceBasis: string;
  };
  recentActivity: { id: string; action: string; by: string | null; at: string }[];
}

export interface MyAssessment {
  id: string; date: string; assessorName: string; weightKg: number | null; heightCm: number | null; bmi: number | null; restingHr: number | null;
  waistCm: number | null; bodyFatPercent: number | null; muscleMassKg: number | null; visceralFat: number | null;
  summary: string | null; recommendations: string | null; medicalAdvice: string | null;
}

/* ---------------- trainers and workouts ---------------- */

export interface Certification { name: string; issuer?: string; year?: number }
export interface Trainer { userId: string; name: string; active: boolean; clients: number; bio: string | null; specializations: string[]; certifications: Certification[]; title: string | null; experienceYears: number | null; philosophy: string | null; studioLocation: string | null; availableHours: string | null; languages: string[] }
export interface Exercise { id: string; name: string; muscleGroup: string | null; equipment: string | null; instructions: string | null; active: boolean }
export interface ProgramItem {
  id: string; exerciseId: string; exercise: string; muscleGroup: string | null; dayOfWeek: number; sets: number; reps: string;
  restSeconds: number | null; weightKg: number | null; notes: string | null;
}
export interface Program { id: string; name: string; goal: string | null; status: "ACTIVE" | "COMPLETED" | "ARCHIVED"; startsOn: string; endsOn: string | null; notes: string | null; items: ProgramItem[] }
export interface Checkin { id: string; checkedOn: string; weightKg: number | null; bodyFatPercent: number | null; muscleMassKg: number | null; restingHr: number | null; steps: number | null; notes: string | null }
export interface MyClient { patientId: string; name: string; memberNumber: string | null; phone: string | null; since: string; remainingDays: number; visitDays: number; completionPercent: number | null }
export interface TrainerReport {
  from: string; to: string; days: number;
  trainers: { userId: string; name: string; clients: number; activePrograms: number; scheduledSessions: number; completedSessions: number; completionPercent: number | null; clientVisits: number; checkins: number; assessmentsCompleted: number }[];
}
export interface MyWorkouts {
  today: string; weekday: number;
  programs: (Omit<Program, "items"> & { items: (ProgramItem & { date: string; done: boolean; setsDone: number | null; canTick: boolean })[] })[];
}
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/* ---------------- AFit and phone health files ---------------- */

export type AfitSource = "AFIT_CSV" | "APPLE_HEALTH" | "HEALTH_CONNECT";
export interface AfitCapability { id: string; name: string; status: "VERIFIED" | "PARTIAL" | "UNSUPPORTED"; note: string }
export interface AfitRecord {
  id: string; importId: string; source: AfitSource; measuredAt: string; status: "PENDING_REVIEW" | "CONFIRMED" | "REJECTED";
  sourceProfile: string | null; profileMatch: string; weightKg: number | null; bodyFatPercent: number | null; muscleMassKg: number | null;
  leanBodyMassKg: number | null; bodyWaterPercent: number | null; fatMassKg: number | null; skeletalMuscleMassKg: number | null; skeletalMusclePercent: number | null; bodyWaterKg: number | null; boneMassKg: number | null; visceralFat: number | null; bmrKcal: number | null; bmi: number | null;
}
export interface AfitLog {
  id: string; source: AfitSource; fileName: string; outcome: string; rowsRead: number; imported: number; duplicates: number; rejected: number;
  otherProfiles: number; pending: number; problems: { row: number; reason: string }[]; uploadedByMember: boolean; createdAt: string;
}
export interface AfitResult {
  outcome: "IMPORTED" | "DUPLICATE_FILE" | "NOTHING_USABLE"; importId: string; imported: number; duplicates: number; pending: number; rejected: number;
  otherProfiles: number; problems: { row: number; reason: string }[]; profiles: string[];
}
export const AFIT_SOURCES: [AfitSource, string][] = [["AFIT_CSV", "AFit CSV file"], ["APPLE_HEALTH", "Apple Health export (export.xml)"], ["HEALTH_CONNECT", "Health Connect JSON file"]];

/* ---------------- staff access ---------------- */

export interface StaffRow {
  userId: string; name: string; email: string; role: string; pages: string[];
  active: boolean; shiftStart: string | null; staffCode: string | null; hasPin: boolean;
  departments: { id: string; name: string }[];
}
export interface StaffOptions { roles: string[]; pages: string[]; defaults: Record<string, string[]> }
export interface FoundUser { id: string; name: string; email: string; role: string | null }
export interface StaffUpdate { role?: string; shiftStart?: string; active?: boolean; resetPin?: boolean }
export interface StaffSaved { releasedClients?: number; role: string; staffCode: string | null; pin?: string }

const ROLE_NAMES: Record<string, string> = {
  super_admin: "Super Admin", org_admin: "Organisation Admin", gym_admin: "Gym Manager", receptionist: "Receptionist", trainer: "Coach / Personal Trainer",
  dept_lead: "Department Lead", dept_staff: "Department Staff", ordinary_staff: "Staff", finance_reviewer: "Finance Reviewer",
  procurement_reviewer: "Procurement Reviewer", facilities_reviewer: "Facilities Reviewer", member: "Member",
};
export const roleName = (r: string) => ROLE_NAMES[r] ?? words(r);

export const staffApi = {
  all: () => get<StaffRow[]>("/api/fitdesk/staff/all"),
  options: () => get<StaffOptions>("/api/fitdesk/staff/options"),
  find: (search: string) => get<FoundUser[]>(`/api/fitdesk/users?search=${encodeURIComponent(search)}`),
  update: (userId: string, body: StaffUpdate) => put<StaffSaved>(`/api/fitdesk/staff/${userId}`, body),
  register: (body: { name: string; email: string; password: string }) => post<{ requested: boolean }>("/api/fitdesk/staff/register", body),
  decline: (userId: string) => remove(`/api/fitdesk/staff/requests/${userId}`),
  create: (body: { name: string; email: string; password: string; role: string; shiftStart?: string }) =>
    post<{ userId: string; role: string; staffCode: string; pin: string }>("/api/fitdesk/staff/accounts", body),
  memberCredentials: (patientId: string, resetPin: boolean) =>
    put<{ memberNumber: string; pin?: string }>(`/api/fitdesk/members/${patientId}/credentials`, { resetPin }),
};
