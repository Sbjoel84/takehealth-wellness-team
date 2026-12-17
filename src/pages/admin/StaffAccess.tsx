import { useState } from "react";
import { UserPlus } from "lucide-react";
import { Organisation } from "@/components/fitdesk/Organisation";
import { Choice, Empty, ErrorNote, Loaded, Text, Title } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { errorText, words } from "@/services/ecosystem";
import { staffApi, type FoundUser, type StaffOptions, type StaffRow } from "@/services/fitdesk";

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

function PageBoxes({ options, value, onChange }: { options: StaffOptions; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="grid max-h-56 grid-cols-1 gap-1 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
      {options.pages.map((p) => (
        <label key={p} className="flex items-center gap-2 text-sm">
          <Checkbox checked={value.includes(p)} onCheckedChange={(on) => onChange(on ? [...value, p] : value.filter((x) => x !== p))} />
          {p}
        </label>
      ))}
    </div>
  );
}

/** Change one person's role, pages, shift and status. */
function EditDialog({ row, options, onClose, onDone }: { row: StaffRow; options: StaffOptions; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [role, setRole] = useState(row.role);
  const [pages, setPages] = useState(row.pages);
  const [shift, setShift] = useState(row.shiftStart ?? "");
  const [active, setActive] = useState(row.active);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState<string | null>(null);

  const save = async (resetPin = false) => {
    setBusy(true);
    try {
      const out = await staffApi.update(row.userId, { role, pages, active, resetPin, ...(shift && { shiftStart: shift }) });
      toast({ title: "Saved" });
      onDone();
      if (out.pin) setPin(out.pin);
      else onClose();
    } catch (err) {
      toast({ title: errorText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  if (pin) return <PinNotice pin={pin} code={row.staffCode} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row.name}</DialogTitle>
          <DialogDescription>{row.email}</DialogDescription>
        </DialogHeader>
        <Choice label="Role" value={role} onChange={(r) => { setRole(r); setPages(options.defaults[r] ?? []); }}
          options={options.roles.map((r) => [r, words(r)] as [string, string])} />
        <div className="space-y-1">
          <div className="text-sm font-medium">Pages they can open</div>
          <p className="text-xs text-muted-foreground">Changing the role loads its default pages. Only a super admin can grant roles and pages, and the server checks every request.</p>
          <PageBoxes options={options} value={pages} onChange={setPages} />
        </div>
        <Text label="Shift starts (24-hour, Lagos time)" value={shift} placeholder="08:00" onChange={setShift} />
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={active} onCheckedChange={(v) => setActive(v === true)} />Account active</label>
        <div className="flex gap-2">
          <Button className="flex-1" disabled={busy} onClick={() => save(false)}>{busy ? "Saving…" : "Save"}</Button>
          <Button variant="outline" disabled={busy} onClick={() => save(true)}>Save and reset PIN</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Create a login, or give an existing account a role. */
function AddDialog({ options, onClose, onDone }: { options: StaffOptions; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "trainer", shiftStart: "" });
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<FoundUser[]>([]);
  const [chosen, setChosen] = useState<FoundUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ pin: string; code: string | null } | null>(null);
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
        setIssued({ pin: out.pin, code: out.staffCode });
      } else if (chosen) {
        const out = await staffApi.update(chosen.id, { role: form.role, pages: options.defaults[form.role] ?? [], ...shift });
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
        <Text label="Shift starts (optional, 24-hour)" value={form.shiftStart} placeholder="08:00" onChange={(shiftStart) => setForm({ ...form, shiftStart })} />
        <Button disabled={busy || (mode === "existing" && !chosen)} onClick={submit}>{busy ? "Saving…" : "Add"}</Button>
      </DialogContent>
    </Dialog>
  );
}

const StaffAccess = () => {
  const list = useLoad<StaffRow[]>("/api/fitdesk/staff/all");
  const opts = useLoad<StaffOptions>("/api/fitdesk/staff/options");
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Staff access" subtitle="Who can sign in to FitDesk, what they can open, and when their shift starts. Every change is logged."
        action={opts.data ? <Button onClick={() => setAdding(true)}><UserPlus className="mr-2 h-4 w-4" />Add staff</Button> : undefined} />
      {opts.error && <ErrorNote onRetry={opts.reload}>{opts.error}</ErrorNote>}
      <Loaded state={list}>
        {(rows) => rows.length === 0 ? <Empty title="Nobody has a FitDesk role yet." /> : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left"><tr><th className="p-3">Name</th><th>Role</th><th>Staff code</th><th>Shift</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.userId} className="border-t">
                    <td className="p-3"><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{r.email}</div></td>
                    <td>{words(r.role)}</td>
                    <td>{r.staffCode ?? "–"}</td>
                    <td>{r.shiftStart ?? "–"}</td>
                    <td><Badge variant="secondary">{r.active ? "Active" : "Off"}</Badge></td>
                    <td className="pr-3 text-right"><Button size="sm" variant="outline" disabled={!opts.data} onClick={() => setEditing(r)}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
      <Organisation />
      {editing && opts.data && <EditDialog row={editing} options={opts.data} onClose={() => setEditing(null)} onDone={list.reload} />}
      {adding && opts.data && <AddDialog options={opts.data} onClose={() => setAdding(false)} onDone={list.reload} />}
    </div>
  );
}

export default StaffAccess;
