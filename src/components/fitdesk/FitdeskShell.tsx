import { Suspense, useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BarChart3, Bell, Boxes, Briefcase, CalendarCheck, ClipboardList, Compass, CreditCard, Dumbbell, FileUp,
  HeartPulse, LayoutDashboard, Layers, LogOut, Menu, MessageSquare, Moon, Plus, QrCode, Receipt, Search,
  Settings, ShieldCheck, Sun, UserCheck, Users, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PageLoader } from "@/components/ui/PageLoader";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { useAuth } from "@/hooks/useAuth";
import { canOpen, useStaffAccess } from "@/hooks/useStaffAccess";
import { leaveFitdesk } from "@/lib/fitdeskMode";

type Item = [label: string, to: string, icon: typeof Users];
const MENU: Item[] = [
  ["Dashboard", "/admin/fitdesk", LayoutDashboard],
  ["QR Check-In Station", "/fitdesk", QrCode],
  ["Clients", "/admin/gym", Users],
  ["Memberships", "/admin/gym?tab=plans", CreditCard],
  ["Attendance", "/admin/attendance", CalendarCheck],
  ["Workouts", "/admin/trainers?tab=programs", Dumbbell],
  ["Coach / Trainers", "/admin/trainers?tab=trainers", UserCheck],
  ["Assessments", "/admin/assessments", HeartPulse],
  ["AFit Imports", "/admin/afit", FileUp],
  ["Billing & Payments", "/admin/gym?status=PENDING", Receipt],
  ["Reports & Analytics", "/admin/operations?tab=departments", BarChart3],
  ["Operations OS", "/admin/approvals", Briefcase],
  ["Service Requests", "/admin/operations?tab=requests", Layers],
  ["Inventory Store", "/admin/operations?tab=inventory", Boxes],
  ["Messages", "/admin/communications", MessageSquare],
  ["Notifications", "/admin/announcements", Bell],
  ["Settings & RBAC", "/admin/staff", Settings],
];
const QUICK: Item[] = [
  ["Check someone in or out", "/admin/attendance", CalendarCheck],
  ["Register or renew a member", "/admin/gym", Users],
  ["Raise a service request", "/admin/operations?tab=requests", ClipboardList],
  ["Claim an expense", "/admin/operations?tab=expenses", Receipt],
];

const pill = "inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold";

/** The FitDesk frame around the staff screens: green menu, search, quick actions. */
export function FitdeskShell() {
  const { user, isAdmin, logout } = useAuth();
  const { pages, me } = useStaffAccess();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [light, setLight] = useState(() => localStorage.getItem("fitdeskTheme") === "light");

  // The look applies to FitDesk only, so it is removed on the way out.
  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle("dark", !light);
    root.add("fitdesk");
    localStorage.setItem("fitdeskTheme", light ? "light" : "dark");
    return () => root.remove("dark", "fitdesk");
  }, [light]);
  useEffect(() => setOpen(false), [pathname, search]);

  const allowed = (to: string) => {
    const path = to.split("?")[0];
    if (path === "/fitdesk") return isAdmin || pages.includes("attendance.kiosk");
    return isAdmin || canOpen(path, pages);
  };
  const here = pathname + search;
  // A link with a tab matches that tab; a plain one matches its page unless a tab link does.
  const active = (to: string) => (to.includes("?") ? here === to : pathname === to && !MENU.some(([, other]) => other === here && other !== to));
  const name = (user as { name?: string } | null)?.name ?? "";
  const role = (user as { role?: string } | null)?.role === "ADMIN" ? "Super Admin" : (me?.role ?? "Staff").replace(/_/g, " ");

  const signOut = () =>
    logout()
      .catch(() => {})
      .finally(() => navigate("/fitdesk"));

  return (
    <div className="min-h-screen bg-background text-foreground">
      {open && <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed left-0 top-0 z-50 flex h-full w-64 flex-col bg-[#0B2A20] text-slate-100 transition-transform lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex items-start justify-between border-b border-white/10 px-4 py-4">
          <div>
            <img src="/logo.svg" alt="TakeHealth" className="h-20 rounded-xl" />
            <p className="mt-1 flex items-center gap-2 text-xs font-semibold text-[#8CE024]"><span className="h-2 w-2 rounded-full bg-[#8CE024]" />FitDesk Operating System</p>
          </div>
          <button className="lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}><X className="h-5 w-5" /></button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto p-2">
          {MENU.filter(([, to]) => allowed(to)).map(([label, to, Icon]) => (
            <Link key={label} to={to} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${active(to) ? "bg-[#15803D] text-white" : "text-slate-300 hover:bg-white/10"}`}>
              <Icon className="h-4 w-4" />{label}
            </Link>
          ))}
        </nav>
        <div className="space-y-2 border-t border-white/10 p-2">
          {allowed("/admin/my-pass") && (
            <Link to="/admin/my-pass" className="flex items-center gap-2 rounded-xl border border-[#82C326]/40 px-3 py-2.5 text-sm font-bold"><QrCode className="h-4 w-4 text-[#8CE024]" />My Staff QR &amp; Clock</Link>
          )}
          {allowed("/fitdesk") && (
            <Link to="/fitdesk" className="flex items-center gap-2 rounded-xl border border-white/15 px-3 py-2.5 text-sm font-bold"><Compass className="h-4 w-4 text-[#8CE024]" />Front QR Gate</Link>
          )}
          {isAdmin && (
            <Link to="/admin" onClick={leaveFitdesk} className="block px-3 py-1 text-xs text-slate-400 hover:text-white">Website admin</Link>
          )}
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 lg:px-6">
          <button className="lg:hidden" aria-label="Open menu" onClick={() => setOpen(true)}><Menu className="h-5 w-5" /></button>
          {allowed("/admin/gym") && (
            <form className="relative min-w-40 flex-1 md:max-w-md" onSubmit={(e) => { e.preventDefault(); navigate(`/admin/gym?search=${encodeURIComponent(query.trim())}`); }}>
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input aria-label="Search members" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search members…" className="h-9 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm" />
            </form>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className={`${pill} hidden xl:inline-flex`}>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" })}</span>
            <button className={pill} onClick={() => setLight(!light)}>{light ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}{light ? "Dark" : "Light"}</button>
            <span className={`${pill} hidden capitalize md:inline-flex`}><ShieldCheck className="h-4 w-4 text-[#82C326]" />{role}</span>
            <Link to="/security" className={pill} aria-label="Security and privacy"><ShieldCheck className="h-4 w-4" /></Link>
            <button className={pill} onClick={signOut}><LogOut className="h-4 w-4" />Logout</button>
            {QUICK.some(([, to]) => allowed(to)) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button size="sm" className="rounded-xl bg-[#15803D] text-white hover:bg-[#086938]"><Plus className="mr-1 h-4 w-4" />Quick Action</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">{QUICK.filter(([, to]) => allowed(to)).map(([label, to]) => <DropdownMenuItem key={label} asChild><Link to={to}>{label}</Link></DropdownMenuItem>)}</DropdownMenuContent>
              </DropdownMenu>
            )}
            <NotificationBell />
            <span title={name} className="flex h-9 w-9 items-center justify-center rounded-full bg-[#15803D] text-sm font-bold text-white">{name.slice(0, 1).toUpperCase()}</span>
          </div>
        </header>
        <main className="min-h-screen">
          <Suspense fallback={<PageLoader />}><Outlet /></Suspense>
        </main>
      </div>
    </div>
  );
}
