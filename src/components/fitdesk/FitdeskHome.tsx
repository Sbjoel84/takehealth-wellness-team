import { Link } from "react-router-dom";
import { AlertTriangle, Bell, CalendarClock, Clock, CreditCard, Crown, Dumbbell, QrCode, SlidersHorizontal, UserPlus, Users } from "lucide-react";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAuth } from "@/hooks/useAuth";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { errorText, naira, post } from "@/services/ecosystem";
import type { Dashboard } from "@/services/fitdesk";

const card = "rounded-2xl border border-border bg-card p-5";
const button = "inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold";

interface Traffic { today: { checkIns: number[]; checkOuts: number[] } }

const Alert = ({ title, value, note, tone, icon: Icon, to }: { title: string; value: number; note: string; tone: string; icon: typeof Users; to: string }) => (
  <Link to={to} className={`block rounded-2xl border p-4 ${tone}`}>
    <div className="flex items-center justify-between text-xs font-bold uppercase">{title}<Icon className="h-4 w-4" /></div>
    <p className="mt-2 text-2xl font-bold">{value}</p>
    <p className="mt-1 truncate text-xs text-muted-foreground">{note}</p>
  </Link>
);

/** The top of the FitDesk dashboard. Every figure comes from the gym's own records. */
export function FitdeskHome({ d, onChanged }: { d: Dashboard; onChanged: () => unknown }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const traffic = useLoad<Traffic>("/api/fitdesk/attendance/traffic");

  const first = ((user as { name?: string } | null)?.name ?? "").split(" ")[0];
  const hour = Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Lagos" }));
  const greeting = hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening";
  const low = d.renewals.soonest.filter((r) => r.remainingDays <= 5);
  const notIn = Math.max(0, d.members.active - d.attendance.visitorsToday);
  const rate = d.attendance.ratePercent ?? 0;
  const floor = d.floor;
  const hours = (traffic.data?.today.checkIns ?? [])
    .map((n, i) => ({ hour: `${i}:00`, in: n, out: traffic.data!.today.checkOuts[i] ?? 0 }))
    .filter((h) => h.in || h.out);

  const audit = async () => {
    try {
      const r = await post<{ late: string[]; absent: string[]; membersNotInYet: number }>("/api/fitdesk/attendance/audit");
      toast({ title: "Absence check done", description: `${r.absent.length} staff absent, ${r.late.length} late, ${r.membersNotInYet} members not in yet.` });
      await onChanged();
    } catch (err) {
      toast({ title: "Could not run the check", description: errorText(err), variant: "destructive" });
    }
  };

  const tiles: [string, string | number, string, typeof Users][] = [
    ["Active Members", d.members.active, `${d.members.expired} expired · ${d.members.frozen} frozen`, Users],
    ["Currently Working Out", d.members.checkedInNow, "Open gym sessions", Dumbbell],
    ["Monthly Revenue", naira(d.revenue.monthToDateKobo), `Today ${naira(d.revenue.todayKobo)}`, CreditCard],
    ["Check-ins Today", floor?.checkInsToday ?? d.attendance.visitorsToday, `${floor?.checkOutsToday ?? 0} checked out`, QrCode],
    ["Expiring Soon", d.renewals.endingWithin7Days, "Within 7 days", CalendarClock],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-bold">{greeting}{first ? `, ${first}` : ""}</h1>
          <p className="text-muted-foreground">Live overview of TakeHealth FitDesk operations.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/staff" className={`${button} border-border bg-card`}><SlidersHorizontal className="h-4 w-4" />Assign Roles &amp; Pages</Link>
          <button onClick={audit} className={`${button} border-amber-500/50 text-amber-600 dark:text-amber-300`}><Bell className="h-4 w-4" />Run Daily Absence Audit</button>
          <Link to="/fitdesk/station" className={`${button} border-transparent bg-[#15803D] text-white`}><QrCode className="h-4 w-4" />Scan Station</Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Alert to="/admin/attendance" title="Clients not yet in today" value={notIn} note="Open attendance" tone="border-rose-500/40 bg-rose-500/5" icon={AlertTriangle} />
        <Alert to="/admin/attendance?view=report" title="Staff late today" value={d.staffAlerts.late.length} note={d.staffAlerts.late.map((s) => s.name).join(", ") || "No late arrivals"} tone="border-amber-500/40 bg-amber-500/5" icon={Clock} />
        <Alert to="/admin/attendance?view=report" title="Staff absent today" value={d.staffAlerts.absent.length} note={d.staffAlerts.absent.map((s) => s.name).join(", ") || "Nobody missing"} tone="border-rose-500/40 bg-rose-500/5" icon={Users} />
        <Alert to="/admin/gym?status=EXPIRING" title="Renewals in 5 days or less" value={low.length} note={low.map((r) => r.name).join(", ") || "No urgent renewals"} tone="border-orange-500/40 bg-orange-500/5" icon={Bell} />
      </div>

      <section className="rounded-2xl bg-gradient-to-r from-[#0B2A20] to-[#086938] p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-[#82C326] p-2 text-[#0B2A20]"><Crown className="h-5 w-5" /></span>
            <div>
              <h2 className="font-bold">TakeHealth Executive Operations Center</h2>
              <p className="text-xs text-emerald-100">Staffing, revenue, attendance and department queues.</p>
            </div>
          </div>
          <Link to="/admin/gym" className={`${button} border-transparent bg-[#82C326] text-[#0B2A20]`}><UserPlus className="h-4 w-4" />Enroll Client</Link>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Team Accounts", `${floor?.staff ?? 0} Staff`, `${floor?.coaches ?? 0} coaches`],
            ["Revenue MTD", naira(d.revenue.monthToDateKobo), `${d.growth.periodsStartedThisMonth} membership periods started`],
            ["Today's Gate Punches", `${floor?.checkInsToday ?? 0} Check-Ins`, `${floor?.checkOutsToday ?? 0} completed · ${d.members.checkedInNow} on floor`],
            ["Open Tickets", `${floor?.openRequests ?? 0} Active`, `${floor?.reportsAwaiting ?? 0} reports awaiting review`],
          ].map(([title, value, note]) => (
            <div key={title} className="rounded-xl border border-white/10 bg-black/20 p-4">
              <p className="text-xs font-bold text-[#8CE024]">{title}</p>
              <p className="mt-2 text-xl font-bold">{value}</p>
              <p className="mt-1 text-xs text-emerald-100/80">{note}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 rounded-xl bg-black/20 px-4 py-2 text-xs">
          Department queues · Finance pending {naira(d.operations.expenses.awaitingPaymentKobo)} · Low stock {d.operations.lowStockItems} item(s) · Requests to decide {d.operations.pendingApprovals.requests}
        </p>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {tiles.map(([title, value, note, Icon]) => (
          <div key={title} className={card}>
            <span className="inline-flex rounded-xl bg-muted p-2 text-[#82C326]"><Icon className="h-5 w-5" /></span>
            <p className="mt-3 text-sm font-semibold text-muted-foreground">{title}</p>
            <p className="mt-1 text-2xl font-bold">{value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{note}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className={card}>
          <div className="flex justify-between text-sm font-bold">Attendance Overview (Today)<span className="text-[#82C326]">{rate}%</span></div>
          <div className="h-48">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={[{ v: rate }, { v: 100 - rate }]} dataKey="v" innerRadius={55} outerRadius={75} startAngle={90} endAngle={-270} stroke="none">
                  <Cell fill="#82C326" /><Cell fill="hsl(var(--muted))" />
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className={card}>
          <p className="text-sm font-bold">Check-ins vs Check-outs</p>
          <div className="h-48">
            {hours.length ? (
              <ResponsiveContainer>
                <BarChart data={hours}>
                  <XAxis dataKey="hour" tickLine={false} fontSize={11} />
                  <YAxis allowDecimals={false} width={28} fontSize={11} />
                  <Tooltip />
                  <Bar dataKey="in" name="In" fill="#82C326" />
                  <Bar dataKey="out" name="Out" fill="#3b82f6" />
                </BarChart>
              </ResponsiveContainer>
            ) : <p className="pt-16 text-center text-sm text-muted-foreground">No check-ins yet today</p>}
          </div>
        </div>
        <div className={card}>
          <div className="flex justify-between text-sm font-bold">Upcoming Renewals<Link to="/admin/gym?status=EXPIRING" className="text-[#82C326]">View all ({d.renewals.endingWithin7Days})</Link></div>
          <ul className="mt-3 space-y-2 text-sm">
            {d.renewals.soonest.slice(0, 6).map((r) => (
              <li key={r.patientId} className="flex justify-between gap-2"><span className="truncate">{r.name}</span><span className="text-muted-foreground">{r.remainingDays} day(s)</span></li>
            ))}
            {!d.renewals.soonest.length && <li className="text-muted-foreground">Nothing ending this week</li>}
          </ul>
        </div>
      </div>
    </div>
  );
}
