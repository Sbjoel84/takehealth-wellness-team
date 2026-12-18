import { Link } from "react-router-dom";
import { Calendar, FileText, Paperclip } from "lucide-react";
import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { ErrorNote, Loaded, Status } from "@/components/ecosystem/common";
import { BusyHours } from "@/components/fitdesk/BusyHours";
import { openFile } from "@/components/fitdesk/DeptReports";
import { DataTable, Kpi, PageHead, accent, panel, secondary } from "@/components/fitdesk/ui";
import { useAuth } from "@/hooks/useAuth";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dateText, naira, post, words } from "@/services/ecosystem";
import type { Dashboard } from "@/services/fitdesk";
import type { DeptReport } from "@/services/gym";

const COLOURS = ["#6366F1", "#16A34A", "#3B82F6", "#EC4899", "#F59E0B", "#14B8A6"];

/** The last five months, including the ones in which nothing was taken. */
const fiveMonths = (byMonth: Dashboard["revenue"]["byMonth"]) => {
  const now = new Date(Date.now() + 3_600_000); // Lagos
  return Array.from({ length: 5 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (4 - i), 1));
    const key = d.toISOString().slice(0, 7);
    return {
      label: d.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }),
      naira: (byMonth.find((m) => m.month === key)?.totalKobo ?? 0) / 100,
    };
  });
};

function Reports({ rows, reload }: { rows: DeptReport[]; reload: () => unknown }) {
  const action = useAction();
  const review = (id: string, status: string, feedback?: string) =>
    action.run(async () => { await post(`/api/fitdesk/department-reports/${id}/review`, { status, feedback }); await reload(); }, "Saved");
  return (
    <DataTable
      title={<><FileText className={`h-4 w-4 ${accent}`} />Staff &amp; Department Uploaded Reports ({rows.length})</>}
      head={["Department & Period", "Submitted By", "Highlights", "Attachment", "Status", "Review Action"]}
      empty={!rows.length && "No staff or department reports uploaded yet. Coaches and department leads can submit reports from their workspace."}
    >
      {rows.map((r) => (
        <tr key={r.id}>
          <td><p className="font-extrabold">{r.department}</p><p className="text-[11px] text-muted-foreground">{words(r.type)} • {r.periodLabel}</p></td>
          <td className="font-semibold">{r.submitter}<p className="text-[11px] font-normal text-muted-foreground">{dateText(r.createdAt)}</p></td>
          <td className="max-w-xs whitespace-pre-line">{r.highlights}{r.challenges && <p className="text-muted-foreground">Challenges: {r.challenges}</p>}</td>
          <td>{r.fileName ? <button className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-1 font-mono text-[10px] font-bold" onClick={() => action.run(() => openFile(r.id))}><Paperclip className={`h-3 w-3 ${accent}`} />{r.fileName}</button> : "–"}</td>
          <td><Status value={r.status} /></td>
          <td className="whitespace-nowrap text-right">
            {r.status === "SUBMITTED" && !r.mine ? (
              <span className="inline-flex gap-1.5">
                <button disabled={action.busy} className="rounded-lg bg-[#086938] px-2.5 py-1 text-[10px] font-bold text-white" onClick={() => review(r.id, "APPROVED")}>Approve</button>
                <button disabled={action.busy} className="rounded-lg border border-border px-2.5 py-1 text-[10px] font-bold" onClick={() => {
                  const why = window.prompt("What needs to change?")?.trim();
                  if (why) void review(r.id, "RETURNED", why);
                }}>Return</button>
              </span>
            ) : <span className="text-[11px] text-muted-foreground">{r.reviewer ?? "Logged"}</span>}
          </td>
        </tr>
      ))}
    </DataTable>
  );
}

export default function Analytics() {
  const { isAdmin } = useAuth();
  const { pages, loading } = useStaffAccess();
  const figures = isAdmin || pages.includes("dashboard.view");
  const review = isAdmin || pages.includes("reports.view");
  const dashboard = useLoad<Dashboard>(figures ? "/api/fitdesk/dashboard" : null);
  const reports = useLoad<DeptReport[]>(review ? "/api/fitdesk/department-reports?scope=review" : null);
  const d = dashboard.data;
  const total = d ? d.members.active + d.members.expired + d.members.frozen + d.members.pending : 0;
  const waiting = (reports.data ?? []).filter((r) => r.status === "SUBMITTED").length;
  const plans = d?.planDistribution ?? [];
  const running = plans.reduce((t, p) => t + p.members, 0);
  const months = d ? fiveMonths(d.revenue.byMonth) : [];

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <PageHead title="Reports & Organizational Analytics" subtitle="Live executive analytics and uploaded staff/coach reports across Fitness, Spa, Dental Clinic & Shared Services">
        <Link to="/admin/operations?tab=departments" className={secondary}>Department performance</Link>
        <span className={secondary}><Calendar className={`h-3.5 w-3.5 ${accent}`} />{new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Africa/Lagos" })}</span>
      </PageHead>

      {!loading && !figures && !review && <ErrorNote>Reports and figures are shown to management and reviewers.</ErrorNote>}

      {(figures || review) && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {figures && <>
            <Kpi label="Revenue This Year" value={naira(d?.revenue.yearToDateKobo ?? 0)} note={`${naira(d?.revenue.monthToDateKobo ?? 0)} this month`} />
            <Kpi label="New Members" value={d?.growth.newMembersThisMonth ?? 0} note={`${total} total enrolled`} />
            <Kpi label="Active Retention" value={`${d?.growth.activeSharePercent ?? 0}%`} note={`${d?.members.active ?? 0} active of ${total}`} />
          </>}
          {review && <Kpi label="Uploaded Reports" value={reports.data?.length ?? 0} note={`${waiting} awaiting review`} />}
        </div>
      )}

      {figures && d && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Kpi label="Last Month's Revenue" value={naira(d.revenue.lastMonthKobo)} note={`${naira(d.revenue.monthToDateKobo)} so far this month`} />
          <Kpi label="Renewals in 7 Days" value={d.renewals.endingWithin7Days} note="Memberships ending" />
          <Kpi label="Renewals in 5 Days" value={d.renewals.endingWithin5Days} note="Follow up now" />
          <Kpi label="Ending in 24 Hours" value={d.renewals.endingWithin24Hours} note="Ends by this time tomorrow" />
        </div>
      )}

      {(isAdmin || pages.includes("attendance.view")) && <div className={`${panel} p-6`}><BusyHours heatmapOnly /></div>}

      {review && <Loaded state={reports}>{(rows) => <Reports rows={rows} reload={reports.reload} />}</Loaded>}

      {figures && (
        <Loaded state={dashboard}>
          {(x) => (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className={`${panel} p-6`}>
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold">Revenue Trend (Last 5 Months)</h3>
                  <span className={`text-xs font-bold ${accent}`}>{x.growth.periodsStartedThisMonth} billing cycles this month</span>
                </div>
                <div className="mt-4 h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={months} margin={{ left: 16, right: 16, top: 8 }}>
                      <XAxis dataKey="label" interval={0} tickLine={false} axisLine={false} fontSize={11} />
                      <Tooltip formatter={(v: number) => [`₦${v.toLocaleString()}`, "Taken"]} />
                      <Area isAnimationActive={false} dataKey="naira" stroke="#15803D" strokeWidth={3} fill="#15803D" fillOpacity={0.15} dot={{ r: 4, fill: "#8CE024", stroke: "#15803D" }} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className={`${panel} p-6`}>
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold">Active Plan Distribution</h3>
                  <span className="text-xs font-semibold text-muted-foreground">Live subscription share</span>
                </div>
                <div className="relative mt-2 h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie isAnimationActive={false} data={running ? plans : [{ name: "No members yet", members: 1 }]} dataKey="members" nameKey="name" innerRadius={52} outerRadius={72} stroke="none">
                        {running ? plans.map((p, i) => <Cell key={p.name} fill={COLOURS[i % COLOURS.length]} />) : <Cell fill="#E2E8F0" />}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-xl font-black">{running}</span>
                    <span className="text-[10px] font-bold text-muted-foreground">Total Enrolled</span>
                  </div>
                </div>
                {plans.length > 0 && (
                  <ul className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-xs">
                    {plans.map((p, i) => (
                      <li key={p.name} className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: COLOURS[i % COLOURS.length] }} /><span className="truncate">{p.name}</span></span>
                        <strong>{p.members} ({running ? Math.round((p.members / running) * 100) : 0}%)</strong>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Loaded>
      )}
    </div>
  );
}
