import { useEffect, useState } from "react";
import { fitdeskApi, type FitdeskMe } from "@/services/fitdesk";
import { useAuth } from "@/hooks/useAuth";

/** The FitDesk pages each admin-area route needs. A route is shown if the person holds any of them. */
export const ROUTE_PAGES: Record<string, string[]> = {
  "/admin/fitdesk": ["dashboard.view"],
  "/admin/gym": ["membership.view", "membership.manage", "members.manage"],
  "/admin/trainers": ["workouts.view", "workouts.write", "trainers.manage", "trainers.report"],
  "/admin/afit": ["afit.manage"],
  "/admin/operations": [
    "requests.create", "requests.approve", "expenses.create", "expenses.review",
    "inventory.view", "inventory.manage", "departments.manage", "reports.view",
  ],
  "/admin/assessments": ["assessments.view", "assessments.write"],
  "/admin/staff": ["roles.manage", "staff.manage"],
  "/admin/attendance": ["attendance.view", "attendance.manage"],
  "/admin/approvals": ["requests.approve", "expenses.review", "reports.view"],
  "/admin/announcements": ["requests.create", "announcements.publish"],
  "/admin/my-pass": [],
};

export const canOpen = (path: string, pages: string[]) => {
  // Every staff member needs their own pass to clock in, whatever their department.
  if (path === "/admin/my-pass") return true;
  // A screen inside another (a member's page) follows its parent.
  const key = Object.keys(ROUTE_PAGES).find((k) => path === k || path.startsWith(`${k}/`));
  const need = key ? ROUTE_PAGES[key] : undefined;
  return !!need && need.some((p) => pages.includes(p));
};

/** First FitDesk screen a staff member may open, or null. */
export const firstAllowed = (pages: string[]) =>
  Object.keys(ROUTE_PAGES).find((p) => canOpen(p, pages)) ?? null;

export interface StaffAccess {
  loading: boolean;
  me: FitdeskMe | null;
  /** Staff means a FitDesk role other than member. */
  isStaff: boolean;
  pages: string[];
}

let cache: { userId: string; promise: Promise<FitdeskMe | null> } | null = null;

export const forgetStaffAccess = () => {
  cache = null;
};

export const useStaffAccess = (): StaffAccess => {
  const { user, isAuthenticated } = useAuth();
  const userId = (user as { id?: string } | null)?.id ?? "";
  const [state, setState] = useState<{ loading: boolean; me: FitdeskMe | null }>({ loading: true, me: null });

  useEffect(() => {
    if (!isAuthenticated || !userId) {
      setState({ loading: false, me: null });
      return;
    }
    if (!cache || cache.userId !== userId) {
      cache = { userId, promise: fitdeskApi.me().catch(() => null) };
    }
    let live = true;
    cache.promise.then((me) => live && setState({ loading: false, me }));
    return () => {
      live = false;
    };
  }, [isAuthenticated, userId]);

  const me = state.me;
  return {
    loading: state.loading,
    me,
    isStaff: !!me?.role && me.role !== "member",
    pages: me?.pages ?? [],
  };
};
