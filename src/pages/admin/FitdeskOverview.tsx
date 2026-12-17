import { BusyHours } from "@/components/fitdesk/BusyHours";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Empty, Loaded, Rows, Title } from "@/components/ecosystem/common";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLoad } from "@/hooks/useLoad";
import { dateText, naira, timeText, words } from "@/services/ecosystem";
import type { Dashboard } from "@/services/fitdesk";

const GREENS = ["#086938", "#82C326", "#0B2A20", "#15803D", "#8CE024", "#4d8f1d"];
const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

const Tile = ({ label, value, note }: { label: string; value: string | number; note?: string }) => (
  <Card><CardContent className="p-5">
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    <p className="mt-1 text-2xl font-bold">{value}</p>
    {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
  </CardContent></Card>
);

const FitdeskOverview = () => {
  const state = useLoad<Dashboard>("/api/fitdesk/dashboard");
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="FitDesk overview" subtitle="Counted live from gym records. Revenue is money actually received." />
      <Loaded state={state}>
        {(d) => (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Tile label="Active members" value={d.members.active} note={`${d.members.expired} expired · ${d.members.frozen} frozen · ${d.members.pending} unpaid`} />
              <Tile label="In the gym now" value={d.members.checkedInNow} note={`${d.attendance.staffCheckedInNow} staff on shift`} />
              <Tile label="Visitors today" value={d.attendance.visitorsToday} note={d.attendance.ratePercent == null ? "No active members" : `${d.attendance.ratePercent}% of active members`} />
              <Tile label="Revenue this month" value={naira(d.revenue.monthToDateKobo)} note={`Today ${naira(d.revenue.todayKobo)} · Year ${naira(d.revenue.yearToDateKobo)}`} />
            </div>
            <p className="text-sm text-muted-foreground">Last month {naira(d.revenue.lastMonthKobo)}. {d.growth.newMembersThisMonth} new membership(s) and {d.growth.periodsStartedThisMonth} membership period(s) started this month. {d.growth.activeSharePercent ?? "–"}% of current and lapsed members are active.</p>
            <BusyHours />

            <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
              <Card>
                <CardHeader><CardTitle className="text-base">Revenue by month</CardTitle></CardHeader>
                <CardContent className="h-72">
                  {d.revenue.byMonth.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={d.revenue.byMonth.map((r) => ({ month: monthName(r.month), naira: r.totalKobo / 100 }))}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="month" tickLine={false} />
                        <YAxis tickFormatter={(v) => `₦${Number(v).toLocaleString("en-NG", { notation: "compact" })}`} width={64} tickLine={false} axisLine={false} />
                        <Tooltip formatter={(v: number) => [`₦${v.toLocaleString("en-NG")}`, "Received"]} />
                        <Bar dataKey="naira" fill="#086938" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : <Empty title="No payments yet" />}
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="text-base">Plans in use</CardTitle></CardHeader>
                <CardContent className="h-72">
                  {d.planDistribution.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={d.planDistribution} dataKey="members" nameKey="name" innerRadius={48} outerRadius={80} label={({ name, members }) => `${name} (${members})`}>
                          {d.planDistribution.map((_, i) => <Cell key={i} fill={GREENS[i % GREENS.length]} />)}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : <Empty title="No active memberships" />}
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-2">
                <h2 className="font-serif text-lg font-bold">Renewals due</h2>
                <p className="text-sm text-muted-foreground">{d.renewals.endingWithin7Days} end within 7 days, {d.renewals.endingWithin30Days} within 30.</p>
                {d.renewals.soonest.length ? (
                  <Rows head={["Member", "Phone", "Ends", "Days left"]}>
                    {d.renewals.soonest.map((r) => (
                      <tr key={r.patientId}><td className="font-medium">{r.name}</td><td>{r.phone ?? "–"}</td><td>{dateText(r.expiresAt)}</td><td>{r.remainingDays}</td></tr>
                    ))}
                  </Rows>
                ) : <Empty title="Nothing ending this week" />}
              </section>
              <section className="space-y-2">
                <h2 className="font-serif text-lg font-bold">Staff today</h2>
                <p className="text-xs text-muted-foreground">{d.staffAlerts.absenceBasis}</p>
                {d.staffAlerts.late.length + d.staffAlerts.absent.length ? (
                  <Rows head={["Staff", "Alert"]}>
                    {d.staffAlerts.late.map((s) => <tr key={`l${s.userId}`}><td className="font-medium">{s.name}</td><td>Late by {s.lateMinutes} min (in at {timeText(s.at)})</td></tr>)}
                    {d.staffAlerts.absent.map((s) => <tr key={`a${s.userId}`}><td className="font-medium">{s.name}</td><td className="text-red-700">No clock-in; shift began {s.shiftStart}</td></tr>)}
                  </Rows>
                ) : <Empty title="No late or missing staff" />}
              </section>
            </div>

            <section className="space-y-3">
              <h2 className="font-serif text-lg font-bold">Operations</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Tile label="Requests to decide" value={d.operations.pendingApprovals.requests} />
                <Tile label="Expense claims to review" value={d.operations.pendingApprovals.expenseClaims} note={`${d.operations.expenses.awaitingPaymentCount} approved, ${naira(d.operations.expenses.awaitingPaymentKobo)} to pay`} />
                <Tile label="Approved this month" value={naira(d.operations.expenses.approvedThisMonthKobo)} />
                <Tile label="Low-stock items" value={d.operations.lowStockItems} />
              </div>
              <Rows head={["Department (last 30 days)", "Requests raised", "Open now", "Completed", "Avg. decision (hrs)", "Overdue deliverables"]}>
                {d.operations.departmentPerformance.map((x) => (
                  <tr key={x.department}><td className="font-medium">{x.department}</td><td>{x.requestsSubmitted}</td><td>{x.requestsOpen}</td><td>{x.requestsCompleted}</td><td>{x.averageDecisionHours ?? "–"}</td><td>{x.deliverablesOverdue}</td></tr>
                ))}
              </Rows>
            </section>

            <section className="space-y-2">
              <h2 className="font-serif text-lg font-bold">Recent activity</h2>
              {d.recentActivity.length ? (
                <Rows head={["What", "By", "When"]}>
                  {d.recentActivity.map((a) => <tr key={a.id}><td>{words(a.action)}</td><td>{a.by ?? "System"}</td><td>{dateText(a.at)}, {timeText(a.at)}</td></tr>)}
                </Rows>
              ) : <Empty title="Nothing recorded yet" />}
            </section>
          </>
        )}
      </Loaded>
    </div>
  );
};

export default FitdeskOverview;
