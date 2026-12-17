import { useState } from "react";
import { Choice, ErrorNote, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText, post } from "@/services/ecosystem";

const EMPTY = { firstName: "", lastName: "", phone: "", email: "", gender: "NOT_SPECIFIED", dateOfBirth: "", emergencyContactName: "", emergencyContactPhone: "" };

/** A walk-in at the desk. Registration is followed straight away by choosing their plan. */
export function RegisterMember({ open, onClose, onRegistered }: { open: boolean; onClose: () => void; onRegistered: (m: { id: string; name: string }) => void }) {
  const [f, setF] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const filled = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ""));
      const member = await post<{ id: string; name: string }>("/api/fitdesk/members", filled);
      setF(EMPTY); onClose(); onRegistered(member);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  const field = (k: keyof typeof EMPTY, label: string, type?: string) => <Text label={label} type={type} value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Register a member</DialogTitle><DialogDescription>If the phone or email is already on file, use that record instead of making a second one.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("firstName", "First name")}{field("lastName", "Last name")}{field("phone", "Phone")}{field("email", "Email (optional)")}
          <Choice label="Gender" value={f.gender} onChange={(gender) => setF({ ...f, gender })} options={[["NOT_SPECIFIED", "Not stated"], ["FEMALE", "Female"], ["MALE", "Male"], ["OTHER", "Other"]]} />
          {field("dateOfBirth", "Date of birth", "date")}{field("emergencyContactName", "Emergency contact")}{field("emergencyContactPhone", "Emergency phone")}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button onClick={save} disabled={busy || !f.firstName.trim() || !f.lastName.trim() || !f.phone.trim()}>{busy ? "Saving…" : "Register and choose a plan"}</Button>
      </DialogContent>
    </Dialog>
  );
}
