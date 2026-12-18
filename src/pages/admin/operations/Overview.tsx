import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, ShieldAlert } from "lucide-react";
import { Loaded } from "@/components/ecosystem/common";
import { PageHead, accent, panel, primary, secondary } from "@/components/fitdesk/ui";
import { useAuth } from "@/hooks/useAuth";
import { useLoad } from "@/hooks/useLoad";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import type { Dept } from "@/services/operations";

interface Figures {
  openRequests: number; pendingApprovals: number; expensesAwaiting: number; deliverablesDue: number; lowStock: number; reportsDue: number;
  requestsByDepartment: Record<string, number>;
  escalations: { kind: "REQUEST" | "DELIVERABLE" | "STOCK"; badge: string; label: string; title: string; detail: string }[];
}

/** Departments that serve members; the rest serve the organisation itself. */
// Everything else, including a department added later, is a service offered to clients.
const SHARED_SERVICES = ["FINANCE", "PROCUREMENT", "FACILITIES", "ADMIN_HR"];

const ESCALATION = {
  REQUEST: ["Review in Approval Centre", "/admin/approvals"],
  DELIVERABLE: ["Open deliverables", "/admin/operations?tab=deliverables&scope=department"],
  STOCK: ["Open inventory", "/admin/operations?tab=inventory&low=true"],
} as const;

export default function Overview() {
  const { isAdmin } = useAuth();
  const { pages, loading } = useStaffAccess();
  const manager = isAdmin || pages.includes("reports.view") || pages.includes("departments.manage");
  const figures = useLoad<Figures>(manager ? "/api/fitdesk/ops/overview" : null);
  const depts = useLoad<Dept[]>("/api/fitdesk/departments");
  const f = figures.data;

  const tiles: [string, number | undefined, string, string, string][] = [
    ["Open Requests", f?.openRequests, "Active tickets", "border-border bg-card", "text-blue-500"],
    ["Pending Approvals", f?.pendingApprovals, "Needs review", "border-amber-500/30 bg-amber-500/5", "text-amber-500"],
    ["Expenses Awaiting", f?.expensesAwaiting, "Finance queue", "border-border bg-card", "text-purple-500"],
    ["Overdue / Due Soon", f?.deliverablesDue, "Deliverables", "border-rose-500/30 bg-rose-500/5", "text-rose-500"],
    ["Low Stock Alerts", f?.lowStock, "Below reorder point", "border-border bg-card", "text-orange-500"],
    ["Reports Due", f?.reportsDue, "Department sign-off", "border-border bg-card", accent],
  ];

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <PageHead title="Domain B — Organization Operations OS" subtitle="Service desk, multi-department requests, expenditure audits, deliverables & supply logistics">
        {!loading && (isAdmin || ["requests.approve", "expenses.review", "reports.view"].some((p) => pages.includes(p))) && <Link to="/admin/approvals" className={secondary}>Approval Centre</Link>}
        <Link to="/admin/operations?tab=deliverables" className={secondary}>Deliverables</Link>
        <Link to="/admin/operations?tab=requests" className={primary}>Open Service Desk</Link>
      </PageHead>

      {manager && (
        <Loaded state={figures}>
          {(data) => (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                {tiles.map(([label, value, note, box, tone]) => (
                  <div key={label} className={`rounded-2xl border p-4 ${box}`}>
                    <span className="text-[11px] font-bold uppercase text-muted-foreground">{label}</span>
                    <p className="mt-1 text-2xl font-black">{value ?? 0}</p>
                    <span className={`text-[10px] font-bold ${tone}`}>{note}</span>
                  </div>
                ))}
              </div>

              <div className={`rounded-3xl border-2 p-6 ${data.escalations.length ? "border-rose-500/30 bg-rose-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}>
                <h3 className="flex items-center gap-2 font-black">
                  {data.escalations.length ? <ShieldAlert className="h-5 w-5 text-rose-500" /> : <CheckCircle2 className={`h-5 w-5 ${accent}`} />}
                  Attention Required (Live Operational Escalations)
                </h3>
                {data.escalations.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-emerald-500/20 bg-card p-6 text-center">
                    <p className="text-sm font-extrabold">All clear — no active escalations</p>
                    <p className="mt-1 text-xs text-muted-foreground">Pending approvals, overdue deliverables, and low stock alerts appear here.</p>
                  </div>
                ) : (
                  <div className="mt-4 grid gap-4 md:grid-cols-3">
                    {data.escalations.map((e) => (
                      <div key={e.kind} className={`${panel} flex flex-col justify-between !rounded-2xl p-4`}>
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-300">{e.badge}</span>
                            <span className="truncate font-mono text-xs text-muted-foreground">{e.label}</span>
                          </div>
                          <h4 className="mt-2 text-xs font-bold">{e.title}</h4>
                          <p className="mt-1 text-[11px] text-muted-foreground">{e.detail}</p>
                        </div>
                        <Link to={ESCALATION[e.kind][1]} className={`mt-3 flex items-center justify-between border-t border-border pt-2 text-xs font-bold ${accent}`}>
                          {ESCALATION[e.kind][0]}<ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </Loaded>
      )}

      <div className={`${panel} space-y-4 p-6`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-extrabold">Department Operations &amp; Shared Services</h3>
            <p className="text-xs text-muted-foreground">Departments with their operational budgets and leads</p>
          </div>
          <Link to="/admin/operations?tab=departments" className={`text-xs font-bold ${accent}`}>View All ({depts.data?.length ?? 0})</Link>
        </div>
        <Loaded state={depts}>
          {(list) => (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {list.map((d) => (
                <div key={d.id} className="flex flex-col rounded-2xl border border-border bg-muted/40 p-4 hover:border-[#82C326]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md border border-border px-2 py-0.5 text-[10px] font-extrabold uppercase">{SHARED_SERVICES.includes(d.code) ? "Shared Service" : "Service Dept"}</span>
                    <span className="text-xs font-bold text-muted-foreground">{d.headcount} Staff</span>
                  </div>
                  <h4 className="mt-2 text-sm font-extrabold">{d.name}</h4>
                  <p className="mt-1 line-clamp-2 flex-1 text-[11px] text-muted-foreground">{d.description ?? "No description yet."}</p>
                  <div className="mt-3 flex justify-between gap-2 border-t border-border pt-2 text-[11px]">
                    <span>Lead: <strong>{d.leads[0]?.name ?? "Unassigned"}</strong></span>
                    {f && <span className={`font-bold ${accent}`}>{f.requestsByDepartment[d.id] ?? 0} Requests</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Loaded>
      </div>
    </div>
  );
}
