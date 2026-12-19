import { useState } from "react";
import { Award, KeyRound, Megaphone, ShieldCheck, UserPlus, Users } from "lucide-react";
import { History } from "@/components/admin/Review";
import { Organisation } from "@/components/fitdesk/Organisation";
import { PageHead, accent, panel, primary, secondary } from "@/components/fitdesk/ui";
import { Choice, Empty, ErrorNote, Loaded, Pages, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { useLoad } from "@/hooks/useLoad";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { useToast } from "@/hooks/use-toast";
import { errorText, post, put, query, remove, words, type AuditEntry, type Meta } from "@/services/ecosystem";
import { roleName, staffApi, type FoundUser, type StaffOptions, type StaffRow } from "@/services/fitdesk";
import type { Announcement } from "@/services/gym";
import type { Dept } from "@/services/operations";
import { Circulars } from "./Announcements";
import { PasswordInput } from "@/components/ui/password-input";

/** A PIN is shown once and never stored in readable form, so the screen says so. */
function PinNotice({ pin, code, onClose }: { pin: string; code: string | null; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Give them this PIN now</DialogTitle>
          <DialogDescription>It is shown once and cannot be looked up later. If it is lost, reset it.</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg bg-muted p-4 text-center">
          <div className="text-xs text-muted-foreground">Staff code {code ?? ""}</div>
          <div className="mt-1 text-3xl font-semibold tracking-[0.3em]">{pin}</div>
        </div>
        <Button onClick={onClose}>Done</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Give an account that already exists a role (or make a simple new login). */
function AddDialog({ options, person, onClose, onDone }: { options: StaffOptions; person?: FoundUser | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"new" | "existing">(person ? "existing" : "new");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "trainer", shiftStart: "" });
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<FoundUser[]>(person ? [person] : []);
  const [chosen, setChosen] = useState<FoundUser | null>(person ?? null);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ pin: string; code: string | null } | null>(null);
  const departments = useLoad<Dept[]>("/api/fitdesk/departments");
  const [departmentId, setDepartmentId] = useState("");
  const join = async (userId: string) => {
    try { await put(`/api/fitdesk/departments/${departmentId}/members/${userId}`, { isLead: form.role === "dept_lead" }); }
    catch (err) { toast({ title: "Saved, but they were not added to the department", description: errorText(err), variant: "destructive" }); }
  };
  const roles = options.roles.filter((r) => r !== "super_admin" && r !== "member").map((r) => [r, words(r)] as [string, string]);

  const look = async () => {
    try { setFound(await staffApi.find(search)); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const submit = async () => {
    setBusy(true);
    try {
      const shift = form.shiftStart ? { shiftStart: form.shiftStart } : {};
      if (mode === "new") {
        const out = await staffApi.create({ name: form.name, email: form.email, password: form.password, role: form.role, ...shift });
        await join(out.userId);
        setIssued({ pin: out.pin, code: out.staffCode });
      } else if (chosen) {
        const out = await staffApi.update(chosen.id, { role: form.role, ...shift });
        await join(chosen.id);
        if (out.pin) setIssued({ pin: out.pin, code: out.staffCode });
        else onClose();
      }
      onDone();
    } catch (err) {
      toast({ title: errorText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  if (issued) return <PinNotice pin={issued.pin} code={issued.code} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add staff</DialogTitle></DialogHeader>
        <div className="flex gap-2">
          <Button size="sm" variant={mode === "new" ? "default" : "outline"} onClick={() => setMode("new")}>New login</Button>
          <Button size="sm" variant={mode === "existing" ? "default" : "outline"} onClick={() => setMode("existing")}>Existing account</Button>
        </div>
        {mode === "new" ? (
          <>
            <Text label="Full name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
            <Text label="Email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
            <Text label="Temporary password (12 or more characters)" type="password" value={form.password} onChange={(password) => setForm({ ...form, password })} />
          </>
        ) : (
          <div className="space-y-2">
            <div className="flex items-end gap-2">
              <div className="flex-1"><Text label="Find by name or email" value={search} onChange={setSearch} /></div>
              <Button variant="outline" onClick={look} disabled={search.trim().length < 2}>Search</Button>
            </div>
            {found.map((u) => (
              <button key={u.id} type="button" onClick={() => setChosen(u)}
                className={`w-full rounded-md border p-2 text-left text-sm ${chosen?.id === u.id ? "border-primary bg-primary/5" : ""}`}>
                <div className="font-medium">{u.name}</div>
                <div className="text-xs text-muted-foreground">{u.email}{u.role ? ` · already ${words(u.role)}` : ""}</div>
              </button>
            ))}
          </div>
        )}
        <Choice label="Role" value={form.role} onChange={(role) => setForm({ ...form, role })} options={roles} />
        <Choice label="Department (decides which pages they can open)" value={departmentId} onChange={setDepartmentId}
          options={[["", "Choose a department"], ...(departments.data ?? []).filter((d) => d.active).map((d) => [d.id, d.name] as [string, string])]} />
        <Text label="Shift starts (optional, 24-hour)" value={form.shiftStart} placeholder="08:00" onChange={(shiftStart) => setForm({ ...form, shiftStart })} />
        <Button disabled={busy || !departmentId || (mode === "existing" && !chosen)} onClick={submit}>{busy ? "Saving…" : "Add"}</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Each permission the server knows, grouped and put into everyday words. */
const GROUPS: [string, [string, string, string][]][] = [
  ["Core", [["dashboard.view", "Executive Dashboard", "Main command centre and live figures"]]],
  ["Fitness & Clients", [
    ["attendance.kiosk", "QR Clock-In Station", "Client and staff QR/PIN kiosk"], ["attendance.view", "Attendance Calendar", "Daily attendance and hours"],
    ["attendance.manage", "Attendance Corrections", "Change records, holidays, absence checks"], ["members.manage", "Clients Directory", "Register members, issue numbers and PINs"],
    ["membership.view", "Membership Plans", "See plans, memberships and payments"], ["membership.manage", "Sell & Renew", "Take payments, freeze and renew"],
    ["workouts.view", "Workout Programs", "Read programs and check-ins"], ["workouts.write", "Session Logging", "Write programs and log sessions"],
    ["trainers.manage", "Coach / Trainer Hub", "Coach profiles and who trains whom"], ["trainers.report", "Trainer Performance", "Performance figures"],
    ["assessments.view", "Read Assessments", "Members' health and fitness assessments"], ["assessments.write", "Run Assessments", "Carry out and complete them"],
    ["afit.manage", "AFit Imports", "Body-composition files"],
  ]],
  ["Operations", [
    ["requests.create", "Service Requests", "Raise and follow requests"], ["requests.approve", "Approve Requests", "Decide others' requests"],
    ["expenses.create", "Claim Expenses", "Submit claims"], ["expenses.review", "Review Expenses", "Approve and pay claims"],
    ["inventory.view", "Inventory", "See stock"], ["inventory.manage", "Manage Inventory", "Receive, issue and adjust"],
    ["departments.manage", "Departments", "Members, budgets and deliverables"], ["reports.view", "Reports & Analytics", "Department performance and review"],
    ["reports.submit", "Send Reports", "Submit a department report"],
  ]],
  ["Administration", [
    ["staff.manage", "Staff & Shifts", "Codes, PINs and shift times"], ["roles.manage", "Roles & Access", "Assign roles and pages (Super Admin only)"],
    ["announcements.publish", "Official Circulars", "Publish announcements"],
  ]],
];

const field = "mt-1 w-full rounded-xl border border-border bg-muted px-3 py-2 text-xs font-semibold";
const Field = ({ label, value, onChange, type = "text", placeholder, wide = "", long = false }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; wide?: string; long?: boolean;
}) => (
  <label className={`block text-xs font-bold ${wide}`}>{label}
    {long
      ? <textarea rows={2} className={field} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      : type === "password"
        ? <PasswordInput className={`${field} h-auto`} value={value} placeholder={placeholder} autoComplete="new-password" onChange={(e) => onChange(e.target.value)} />
        : <input type={type} className={field} value={value} placeholder={placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)} />}
  </label>
);

const BLANK = { name: "", email: "", password: "", role: "trainer", departmentId: "", shiftStart: "08:00", title: "", experienceYears: "", studioLocation: "", availableHours: "", specializations: "", certifications: "", philosophy: "", bio: "" };
const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

/** A new coach or staff member: their login, role, department, shift and, for a coach, the profile clients see. */
function RegisterForm({ options, onCancel, onDone }: { options: StaffOptions; onCancel: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const departments = useLoad<Dept[]>("/api/fitdesk/departments");
  const [f, setF] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ pin: string; code: string | null } | null>(null);
  const set = (key: keyof typeof BLANK) => (value: string) => setF((x) => ({ ...x, [key]: value }));
  const coach = f.role === "trainer";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const made = await staffApi.create({ name: f.name.trim(), email: f.email.trim(), password: f.password, role: f.role, ...(f.shiftStart && { shiftStart: f.shiftStart }) });
      // The account now exists. A problem after this point is reported, and fixed by editing, not by registering again.
      try {
        if (f.departmentId) await put(`/api/fitdesk/departments/${f.departmentId}/members/${made.userId}`, { isLead: f.role === "dept_lead" });
        if (coach) await put(`/api/fitdesk/trainers/${made.userId}/profile`, {
          title: f.title.trim(), studioLocation: f.studioLocation.trim(), availableHours: f.availableHours.trim(), philosophy: f.philosophy.trim(), bio: f.bio.trim(),
          specializations: list(f.specializations), certifications: list(f.certifications).map((name) => ({ name })),
          ...(f.experienceYears.trim() && { experienceYears: Number(f.experienceYears) }),
        });
      } catch (err) {
        toast({ title: "Account created, but some details were not saved", description: errorText(err), variant: "destructive" });
      }
      setF(BLANK); onDone(); setIssued({ pin: made.pin, code: made.staffCode });
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className={`${panel} space-y-4 border-[#82C326]/40 p-6`}>
      <div className="border-b border-border pb-3">
        <h4 className="text-sm font-black">Register New Coach or Staff Account (Auto-generates Staff Code & 4-Digit PIN)</h4>
        <p className="text-[11px] text-muted-foreground">For a Coach / Personal Trainer, include their profile so clients see it.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Full Name *" value={f.name} onChange={set("name")} placeholder="e.g. Coach Daniel Ade" />
        <Field label="Email Address (Login) *" type="email" value={f.email} onChange={set("email")} placeholder="daniel@takehealth.ng" />
        <Field label="Temporary password * (12+ characters)" type="password" value={f.password} onChange={set("password")} />
        <label className="block text-xs font-bold">Assign Role *
          <select className={field} value={f.role} onChange={(e) => set("role")(e.target.value)}>
            {options.roles.filter((r) => r !== "super_admin" && r !== "member").map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
          </select>
        </label>
        <label className="block text-xs font-bold">Department * (decides their pages)
          <select className={field} value={f.departmentId} onChange={(e) => set("departmentId")(e.target.value)}>
            <option value="">Choose a department</option>
            {(departments.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <Field label="Shift Resumption Time (Late Check)" type="time" value={f.shiftStart} onChange={set("shiftStart")} />
      </div>
      {coach && (
        <div className="space-y-3 rounded-2xl border border-[#82C326]/30 p-4">
          <p className={`flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider ${accent}`}><Award className="h-3.5 w-3.5" />Coach Bio Profile (displayed to assigned clients)</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field wide="sm:col-span-2" label="Professional Title" value={f.title} onChange={set("title")} placeholder="Senior Personal Trainer" />
            <Field label="Years Experience" type="number" value={f.experienceYears} onChange={set("experienceYears")} />
            <Field label="Studio Location" value={f.studioLocation} onChange={set("studioLocation")} />
            <Field wide="sm:col-span-2" label="Available Hours" value={f.availableHours} onChange={set("availableHours")} placeholder="Mon – Sat, 07:00 – 16:00" />
            <Field wide="sm:col-span-2" label="Specialties (comma separated)" value={f.specializations} onChange={set("specializations")} placeholder="Strength, Fat loss, Mobility" />
            <Field wide="sm:col-span-2" label="Certifications (comma separated)" value={f.certifications} onChange={set("certifications")} />
            <Field wide="sm:col-span-2" label="Coaching Philosophy" value={f.philosophy} onChange={set("philosophy")} />
            <Field wide="sm:col-span-2 lg:col-span-4" long label="Coach Biography" value={f.bio} onChange={set("bio")} />
          </div>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex justify-end gap-2">
        <button type="button" className={secondary} onClick={onCancel}>Cancel</button>
        <button type="submit" className={primary} disabled={busy || f.name.trim().length < 2 || !f.email.trim() || f.password.length < 12 || !f.departmentId}>{busy ? "Saving…" : coach ? "Register & Assign Coach" : "Register Staff"}</button>
      </div>
      {issued && <PinNotice pin={issued.pin} code={issued.code} onClose={() => setIssued(null)} />}
    </form>
  );
}

const PAGE_NAMES = new Map(GROUPS.flatMap(([, items]) => items.map(([key, title]) => [key, title] as [string, string])));

/** The pages everyone in a department may open. */
function DepartmentPages({ options }: { options: StaffOptions }) {
  const { toast } = useToast();
  const departments = useLoad<Dept[]>("/api/fitdesk/departments");
  const [picked, setPicked] = useState("");
  const [draft, setDraft] = useState<{ id: string; pages: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = (departments.data ?? []).filter((d) => d.active);
  const dept = list.find((d) => d.id === picked) ?? list[0];
  const pages = dept ? (draft?.id === dept.id ? draft.pages : dept.pages) : [];

  const save = async () => {
    setBusy(true);
    try {
      await put(`/api/fitdesk/departments/${dept.id}/pages`, { pages });
      toast({ title: `Saved ${dept.name}` });
      await departments.reload();
      setDraft(null);
    } catch (err) { toast({ title: errorText(err), variant: "destructive" }); } finally { setBusy(false); }
  };

  return (
    <Loaded state={departments}>
      {() => !dept ? <Empty title="No departments yet" /> : (
        <div className={`${panel} space-y-4 p-6`}>
          <p className="text-xs text-muted-foreground">Staff open only the pages ticked for their department, plus their own clock-in pass. Super admins open everything.</p>
          <div className="flex flex-wrap gap-2">
            {list.map((d) => (
              <button key={d.id} type="button" aria-pressed={d.id === dept.id} onClick={() => setPicked(d.id)}
                className={`rounded-xl border px-3 py-2 text-xs font-bold ${d.id === dept.id ? "border-[#82C326] bg-emerald-500/10" : "border-border"}`}>
                {d.name} <span className="text-muted-foreground">({d.pages.length})</span>
              </button>
            ))}
          </div>
          {GROUPS.map(([group, items]) => (
            <div key={group}>
              <p className={`text-[11px] font-black uppercase ${accent}`}>{group}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {items.filter(([key]) => key !== "roles.manage" && options.pages.includes(key)).map(([key, title, note]) => (
                  <label key={key} className={`flex items-center justify-between gap-2 rounded-xl border p-3 ${pages.includes(key) ? "border-[#82C326]/60 bg-emerald-500/5" : "border-border"}`}>
                    <span><span className="block text-xs font-bold">{title}</span><span className="text-[10px] text-muted-foreground">{note}</span></span>
                    <input type="checkbox" className="h-4 w-4 accent-[#82C326]" checked={pages.includes(key)}
                      onChange={(e) => setDraft({ id: dept.id, pages: e.target.checked ? [...pages, key] : pages.filter((x) => x !== key) })} />
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div className="flex justify-end border-t border-border pt-4">
            <button type="button" className={primary} disabled={busy} onClick={save}>{busy ? "Saving…" : `Save pages for ${dept.name}`}</button>
          </div>
        </div>
      )}
    </Loaded>
  );
}

/** One person's role, departments, shift and whether the account is on. */
function AccessPanel({ row, options, canRoles, onSaved }: { row: StaffRow; options: StaffOptions; canRoles: boolean; onSaved: () => void }) {
  const { toast } = useToast();
  const departments = useLoad<Dept[]>("/api/fitdesk/departments");
  const [role, setRole] = useState(row.role);
  const [shift, setShift] = useState(row.shiftStart ?? "");
  const [active, setActive] = useState(row.active);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState<string | null>(null);

  const save = async (resetPin = false) => {
    setBusy(true);
    try {
      const out = await staffApi.update(row.userId, { resetPin, ...(shift && { shiftStart: shift }), ...(canRoles && { role, active }) });
      toast({ title: "Saved", ...(out.releasedClients && { description: `${out.releasedClients} member(s) no longer have a trainer. Assign them a new one under Coach / Trainers.` }) });
      if (out.pin) setPin(out.pin);
      onSaved();
    } catch (err) { toast({ title: errorText(err), variant: "destructive" }); } finally { setBusy(false); }
  };

  const setMember = async (departmentId: string, join: boolean) => {
    setBusy(true);
    const path = `/api/fitdesk/departments/${departmentId}/members/${row.userId}`;
    try {
      await (join ? put(path, { isLead: role === "dept_lead" }) : remove(path));
      onSaved();
    } catch (err) { toast({ title: errorText(err), variant: "destructive" }); } finally { setBusy(false); }
  };

  return (
    <div className={`${panel} space-y-5 p-6`}>
      <div className="border-b border-border pb-4">
        <h4 className="font-black">{row.name}</h4>
        <p className="text-xs text-muted-foreground">{row.email} • Staff code {row.staffCode ?? "–"}</p>
      </div>
      <label className="block text-xs font-extrabold uppercase text-muted-foreground">Assigned Role
        <select disabled={!canRoles} className={`${field} text-sm normal-case text-foreground`} value={role} onChange={(e) => setRole(e.target.value)}>
          {options.roles.filter((r) => r !== "member").map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
        </select>
      </label>
      <div>
        <p className="text-xs font-extrabold uppercase text-muted-foreground">Departments</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {(departments.data ?? []).filter((d) => d.active).map((d) => (
            <label key={d.id} className="flex items-center gap-2 rounded-xl border border-border p-3 text-xs font-bold">
              <input type="checkbox" className="h-4 w-4 accent-[#82C326]" disabled={!canRoles || busy} checked={row.departments.some((x) => x.id === d.id)} onChange={(e) => setMember(d.id, e.target.checked)} />
              {d.name}
            </label>
          ))}
        </div>
      </div>
      <div>
        <p className="text-xs font-extrabold uppercase text-muted-foreground">Pages they can open ({row.pages.length})</p>
        <p className="mt-1 text-xs">{row.role === "super_admin" ? "Everything" : row.pages.map((x) => PAGE_NAMES.get(x) ?? x).join(", ") || "None. Add them to a department that has pages."}</p>
      </div>
      <div className="flex flex-wrap items-end gap-4 border-t border-border pt-4">
        <Field label="Shift starts" type="time" value={shift} onChange={setShift} />
        <label className="flex items-center gap-2 pb-2 text-xs font-bold"><input type="checkbox" disabled={!canRoles} checked={active} onChange={(e) => setActive(e.target.checked)} />Account active</label>
        <div className="ml-auto flex gap-2">
          <button className={secondary} disabled={busy} onClick={() => save(true)}><KeyRound className="h-3.5 w-3.5" />Save & reset PIN</button>
          <button className={primary} disabled={busy} onClick={() => save(false)}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
      {pin && <PinNotice pin={pin} code={row.staffCode} onClose={() => setPin(null)} />}
    </div>
  );
}

function AccessTab() {
  const { isAdmin } = useAuth();
  const { pages } = useStaffAccess();
  const canRoles = isAdmin || pages.includes("roles.manage");
  const staff = useLoad<StaffRow[]>("/api/fitdesk/staff/all");
  const opts = useLoad<StaffOptions>("/api/fitdesk/staff/options");
  const [registering, setRegistering] = useState(false);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<FoundUser | null>(null);
  const requests = useLoad<FoundUser[]>(canRoles ? "/api/fitdesk/staff/requests" : null);
  const [picked, setPicked] = useState("");
  const rows = staff.data ?? [];
  const { toast } = useToast();
  const link = `${window.location.origin}/fitdesk/register`;
  const copy = () => navigator.clipboard.writeText(link).then(
    () => toast({ title: "Link copied", description: "Share it with your staff." }),
    () => toast({ title: "Copy this link", description: link }),
  );
  const decline = async (u: FoundUser) => {
    if (!window.confirm(`Decline ${u.name} (${u.email})? Their sign-up is removed.`)) return;
    try { await staffApi.decline(u.id); void requests.reload(); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const row = rows.find((r) => r.userId === picked) ?? rows[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-2xl border border-[#82C326]/30 bg-emerald-500/5 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-[#086938] p-2.5 text-[#82C326]"><ShieldCheck className="h-5 w-5" /></span>
          <div>
            <h3 className="text-sm font-black">Super Admin Role &amp; Page Access Matrix</h3>
            <p className="text-xs text-muted-foreground">Register coaches and staff, and assign their roles and departments. A department decides which pages its staff can open. Every change is logged.</p>
          </div>
        </div>
        {canRoles && (
          <div className="flex flex-wrap gap-2">
            <button className={secondary} onClick={copy}>Copy staff sign-up link</button>
            <button className={secondary} onClick={() => setAdding(true)}>Add existing account</button>
            <button className={primary} onClick={() => setRegistering(!registering)}><UserPlus className="h-4 w-4" />{registering ? "Hide Registration Form" : "Register Coach / Staff"}</button>
          </div>
        )}
      </div>
      {opts.error && <ErrorNote onRetry={opts.reload}>{opts.error}</ErrorNote>}
      {registering && opts.data && <RegisterForm options={opts.data} onCancel={() => setRegistering(false)} onDone={staff.reload} />}
      {!!requests.data?.length && (
        <div className={`${panel} space-y-2 border-amber-500/50 p-4`}>
          <p className="text-xs font-black uppercase">Waiting for access ({requests.data.length})</p>
          <p className="text-[11px] text-muted-foreground">These people signed up as staff and cannot sign in yet. Anyone with the link can do that, so confirm it is really them before approving.</p>
          {requests.data.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span><strong>{u.name}</strong> · {u.email}</span>
              <span className="flex gap-2">
                <button type="button" className={secondary} onClick={() => decline(u)}>Decline</button>
                <button type="button" className={primary} onClick={() => setAsking(u)}>Approve</button>
              </span>
            </div>
          ))}
        </div>
      )}
      <Loaded state={staff}>
        {() => rows.length === 0 ? <Empty title="Nobody has a FitDesk role yet." /> : (
          <div className="grid items-start gap-6 lg:grid-cols-12">
            <div className={`${panel} max-h-[640px] space-y-2 overflow-y-auto p-4 lg:col-span-5`}>
              <p className="px-2 text-[11px] font-black uppercase tracking-wider text-muted-foreground">Registered Platform Users ({rows.length})</p>
              {rows.map((r) => (
                <button key={r.userId} type="button" onClick={() => setPicked(r.userId)}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left ${row?.userId === r.userId ? "border-[#82C326] bg-emerald-500/10" : "border-border"}`}>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-extrabold">{r.name} <span className="rounded bg-muted px-1.5 font-mono text-[9px]">{r.staffCode}</span></span>
                    <span className="block truncate text-[11px] text-muted-foreground">{r.email}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-[10px] font-black uppercase ${accent}`}>{roleName(r.role)}</span>
                    <span className="text-[10px] text-muted-foreground">{r.active ? r.role === "super_admin" ? "All Pages" : `${r.pages.length} pages` : "Switched off"}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="lg:col-span-7">
              {row && opts.data && <AccessPanel key={`${row.userId}|${row.role}|${row.active}|${row.shiftStart}`} row={row} options={opts.data} canRoles={canRoles} onSaved={staff.reload} />}
            </div>
          </div>
        )}
      </Loaded>
      {(adding || asking) && opts.data && (
        <AddDialog options={opts.data} person={asking} onClose={() => { setAdding(false); setAsking(null); }} onDone={() => { void staff.reload(); void requests.reload(); }} />
      )}
    </div>
  );
}

function AuditTab({ onCount }: { onCount: (n: number) => void }) {
  const [page, setPage] = useState(1);
  const log = useLoad<{ data: AuditEntry[]; meta: Meta }>(`/api/admin/audit${query({ page, limit: 50 })}`);
  if (log.data) queueMicrotask(() => onCount(log.data!.meta.total));
  return (
    <Loaded state={log}>
      {({ data, meta }) => data.length ? <><History entries={data} /><Pages meta={meta} onPage={setPage} /></> : <Empty title="Nothing recorded" />}
    </Loaded>
  );
}

type Tab = "access" | "departments" | "circulars" | "organisation" | "policy" | "audit";

const StaffAccess = () => {
  const { isAdmin } = useAuth();
  const canRoles = useStaffAccess().pages.includes("roles.manage") || isAdmin;
  const options = useLoad<StaffOptions>(canRoles ? "/api/fitdesk/staff/options" : null);
  const [tab, setTab] = useState<Tab>("access");
  const [entries, setEntries] = useState<number | null>(null);
  const circulars = useLoad<Announcement[]>("/api/fitdesk/announcements");
  const tabs: [Tab, React.ReactNode][] = [
    ["access", <><Users className="h-3.5 w-3.5" />Register Staff/Coach &amp; Access Control</>],
    ...(canRoles ? [["departments", "Department Pages"] as [Tab, string]] : []),
    ["circulars", <><Megaphone className="h-3.5 w-3.5" />Official Circulars ({circulars.data?.length ?? 0})</>],
    ["organisation", "Organization & Locations"],
    ["policy", "Clinical Boundary & Policies"],
    // The full log belongs to the website's administrators.
    ...(isAdmin ? [["audit", entries == null ? "Live Audit Log" : `Live Audit Log (${entries})`] as [Tab, string]] : []),
  ];

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <PageHead title="Platform Settings, Coach & Staff Registration, & RBAC" subtitle="Register coaches and staff, assign roles and page permissions, broadcast official circulars, and review audit logs" />
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map(([key, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold ${tab === key ? "border-[#15803D] bg-[#15803D] text-white" : "border-border bg-card"}`}>{label}</button>
        ))}
      </div>
      {tab === "access" && <AccessTab />}
      {tab === "departments" && options.data && <DepartmentPages options={options.data} />}
      {tab === "circulars" && <Circulars />}
      {tab === "organisation" && <Organisation show="details" />}
      {tab === "policy" && <Organisation show="policy" />}
      {tab === "audit" && <AuditTab onCount={setEntries} />}
    </div>
  );
};

export default StaffAccess;
