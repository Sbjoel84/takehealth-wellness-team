import { useState } from "react";
import { Choice, ErrorNote, Text, Tick } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText, post } from "@/services/ecosystem";

const EMPTY = { firstName: "", lastName: "", phone: "", email: "", gender: "NOT_SPECIFIED", dateOfBirth: "", emergencyContactName: "", emergencyContactPhone: "" };

/** A walk-in at the desk. Registration is followed straight away by choosing their plan. */
export interface Registered {
  id: string; name: string; memberNumber: string; pin: string;
  portal?: { email: string; temporaryPassword: string }; portalNote?: string;
}

export function RegisterMember({ open, onClose, onRegistered }: { open: boolean; onClose: () => void; onRegistered: (m: Registered) => void }) {
  const [f, setF] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [portal, setPortal] = useState(false);
  const [made, setMade] = useState<Registered | null>(null);
  const finish = () => { if (!made) return; setMade(null); onClose(); onRegistered(made); };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const filled = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ""));
      const member = await post<Registered>("/api/fitdesk/members", { ...filled, portalLogin: portal && !!f.email.trim() });
      setF(EMPTY); setPortal(false); setMade(member);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  const field = (k: keyof typeof EMPTY, label: string, type?: string) => <Text label={label} type={type} value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && (made ? finish() : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {made ? (
          <>
            <DialogHeader><DialogTitle>{made.name} is registered</DialogTitle><DialogDescription>Give these to the member now. The PIN and password are shown once and cannot be looked up later.</DialogDescription></DialogHeader>
            <div className="rounded-lg bg-muted p-4 text-center">
              <div className="text-xs text-muted-foreground">Member number {made.memberNumber}</div>
              <div className="mt-1 text-3xl font-semibold tracking-[0.3em]">{made.pin}</div>
            </div>
            {made.portal && (
              <div className="rounded-lg border p-3 text-sm">
                <p className="font-semibold">Client portal sign-in</p>
                <p>{made.portal.email}</p>
                <p>Temporary password: <span className="font-mono">{made.portal.temporaryPassword}</span></p>
                <p className="text-xs text-muted-foreground">Ask them to change it after signing in. Their gate QR pass is in the portal.</p>
              </div>
            )}
            {made.portalNote && <ErrorNote>{made.portalNote}</ErrorNote>}
            <Button onClick={finish}>Done</Button>
          </>
        ) : (<>
        <DialogHeader><DialogTitle>Register a member</DialogTitle><DialogDescription>If the phone or email is already on file, use that record instead of making a second one.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("firstName", "First name")}{field("lastName", "Last name")}{field("phone", "Phone")}{field("email", "Email (optional)")}
          <Choice label="Gender" value={f.gender} onChange={(gender) => setF({ ...f, gender })} options={[["NOT_SPECIFIED", "Not stated"], ["FEMALE", "Female"], ["MALE", "Male"], ["OTHER", "Other"]]} />
          {field("dateOfBirth", "Date of birth", "date")}{field("emergencyContactName", "Emergency contact")}{field("emergencyContactPhone", "Emergency phone")}
        </div>
        <Tick label="Also create a client portal sign-in (needs their email)" checked={portal && !!f.email.trim()} disabled={!f.email.trim()} onChange={setPortal} />
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button onClick={save} disabled={busy || !f.firstName.trim() || !f.lastName.trim() || !f.phone.trim()}>{busy ? "Saving…" : "Register member"}</Button>
        </>)}
      </DialogContent>
    </Dialog>
  );
}
