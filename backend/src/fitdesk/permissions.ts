/**
 * FitDesk roles and page permissions. Deny by default: a person gets a page only from
 * their role's defaults or from pages a super admin assigned to them.
 *
 * TakeHealth's own roles map in without a second account system: ADMIN is a super_admin,
 * STAFF_ADMIN an org_admin. Everyone else's FitDesk role comes from a FitdeskAssignment row.
 */
export const ROLES = [
  "super_admin",
  "org_admin",
  "gym_admin",
  "receptionist",
  "trainer",
  "dept_lead",
  "dept_staff",
  "ordinary_staff",
  "finance_reviewer",
  "procurement_reviewer",
  "facilities_reviewer",
  "member",
] as const;
export type FitdeskRole = (typeof ROLES)[number];

export const PAGES = [
  "attendance.kiosk", // run the gate terminal
  "attendance.view", // see attendance records and live occupancy
  "attendance.manage", // correct attendance records
  "members.manage", // member numbers and PINs
  "staff.manage", // staff codes, PINs and shifts
  "membership.view", // see plans, memberships and payments
  "membership.manage", // sell, renew, freeze and take payments
  "assessments.view", // read members' fitness and health assessments
  "assessments.write", // run and complete assessments
  "trainers.manage", // trainer profiles and who trains whom; see every member's workouts
  "trainers.report", // trainer performance
  "workouts.view", // read programs and check-ins of members you may reach
  "workouts.write", // write programs and check-ins for members you may reach
  "afit.manage", // import body-composition files and review them for members you may reach
  "requests.create", // raise requests and follow your own
  "requests.approve", // decide requests in your lane (never your own)
  "expenses.create", // claim expenses
  "expenses.review", // approve and pay expense claims (never your own)
  "inventory.view", // see stock and the ledger
  "inventory.manage", // receive, issue and adjust stock
  "departments.manage", // departments, members, deliverables for any department
  "reports.view", // operations reports and department performance
  "dashboard.view", // the executive overview: revenue, attendance, alerts
  "announcements.publish", // publish official announcements
  "reports.submit", // send a department report for review
  "roles.manage", // assign roles and pages (super admin only)
] as const;
export type Page = (typeof PAGES)[number];

const ALL: Page[] = [...PAGES];
const MANAGEMENT: Page[] = PAGES.filter((p) => p !== "roles.manage");
// Health records are clinical, not organisational: an org admin does not get them by default.
const ORGANISATION: Page[] = MANAGEMENT.filter((p) => !p.startsWith("assessments.") && !p.startsWith("afit."));

export const DEFAULT_PAGES: Record<FitdeskRole, Page[]> = {
  super_admin: ALL,
  org_admin: ORGANISATION,
  gym_admin: MANAGEMENT,
  receptionist: ["requests.create", "expenses.create", "attendance.kiosk", "attendance.view", "members.manage", "membership.view", "membership.manage"],
  trainer: ["reports.submit", "requests.create", "expenses.create", "attendance.view", "membership.view", "assessments.view", "assessments.write", "workouts.view", "workouts.write", "afit.manage"],
  dept_lead: ["reports.submit", "requests.create", "requests.approve", "expenses.create", "inventory.view"],
  dept_staff: ["reports.submit", "requests.create", "expenses.create"],
  ordinary_staff: ["requests.create", "expenses.create"],
  finance_reviewer: ["requests.create", "expenses.create", "expenses.review", "reports.view"],
  procurement_reviewer: ["requests.create", "requests.approve", "expenses.create", "inventory.view", "inventory.manage"],
  facilities_reviewer: ["requests.create", "requests.approve", "expenses.create", "inventory.view"],
  member: [],
};

export const isRole = (value: string): value is FitdeskRole => (ROLES as readonly string[]).includes(value);
export const isPage = (value: string): value is Page => (PAGES as readonly string[]).includes(value);

interface Account {
  /** TakeHealth's own role on the user row. */
  role: string;
  assignment?: { role: string; pages: string[]; active: boolean } | null;
  isMember?: boolean;
}

export interface Access {
  role: FitdeskRole | null;
  pages: Page[];
}

export function resolveAccess({ role, assignment, isMember }: Account): Access {
  if (role === "ADMIN") return { role: "super_admin", pages: ALL };
  if (role === "STAFF_ADMIN" && !assignment?.active) return { role: "org_admin", pages: ORGANISATION };
  if (assignment?.active && isRole(assignment.role)) {
    // Granted pages never go beyond what the role could hold: roles.manage stays with super admins.
    const granted = assignment.pages.filter(isPage).filter((p) => p !== "roles.manage" || assignment.role === "super_admin");
    return { role: assignment.role, pages: [...new Set([...DEFAULT_PAGES[assignment.role], ...granted])] };
  }
  if (isMember) return { role: "member", pages: [] };
  return { role: null, pages: [] };
}

export const can = (access: Access, page: Page) => access.pages.includes(page);
