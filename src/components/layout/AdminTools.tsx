import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Moon, Plus, ShieldCheck, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NotificationBell } from "./NotificationBell";
import { useAuth } from "@/hooks/useAuth";
import { canOpen, useStaffAccess } from "@/hooks/useStaffAccess";

const ACTIONS: [path: string, label: string, to: string][] = [
  ["/admin/attendance", "Check someone in or out", "/admin/attendance"],
  ["/admin/gym", "Register or renew a member", "/admin/gym"],
  ["/admin/operations", "Raise a service request", "/admin/operations?tab=requests"],
  ["/admin/operations", "Claim an expense", "/admin/operations?tab=expenses"],
  ["/admin/my-pass", "Show my staff pass", "/admin/my-pass"],
];

const stored = () => {
  try { return localStorage.getItem("adminTheme") === "dark"; } catch { return false; }
};

/** The bar above every admin page: member search, quick actions, theme and notifications. */
export function AdminTools() {
  const { isAdmin } = useAuth();
  const { pages } = useStaffAccess();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [dark, setDark] = useState(stored);

  // The dark theme applies to the admin area only, so it is removed on the way out.
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try { localStorage.setItem("adminTheme", dark ? "dark" : "light"); } catch { /* private mode */ }
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);

  const allowed = ACTIONS.filter(([path]) => isAdmin || canOpen(path, pages));
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 px-6 pt-4 lg:px-8">
      {(isAdmin || canOpen("/admin/gym", pages)) && (
        <form className="mr-auto" onSubmit={(e) => { e.preventDefault(); navigate(`/admin/gym?search=${encodeURIComponent(search.trim())}`); }}>
          <Input aria-label="Search gym members" placeholder="Search gym members…" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
      )}
      {allowed.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Plus className="mr-1 h-4 w-4" />Quick action</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">{allowed.map(([, label, to]) => <DropdownMenuItem key={label} asChild><Link to={to}>{label}</Link></DropdownMenuItem>)}</DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button size="icon" variant="ghost" aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => setDark(!dark)}>
        {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </Button>
      <Button size="icon" variant="ghost" asChild><Link to="/security" aria-label="Security and privacy"><ShieldCheck className="h-4 w-4" /></Link></Button>
      <NotificationBell />
    </div>
  );
}
