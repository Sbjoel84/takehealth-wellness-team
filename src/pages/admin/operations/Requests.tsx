import { useState } from "react";
import { Choice, Empty, ErrorNote, Loaded, Pages, Rows, Status, Text } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, errorText, naira, post, query, toKobo, whenText, words, type Meta } from "@/services/ecosystem";
import { REQUEST_TYPES, type Dept, type Req, type ReqDetail, type Staff } from "@/services/operations";

const NEEDS_NOTE = ["REJECTED", "NEEDS_INFO"];
const LABEL: Record<string, string> = { APPROVED: "Approve", REJECTED: "Reject", NEEDS_INFO: "Ask for information", SUBMITTED: "Send answer", IN_REVIEW: "Start review", IN_PROGRESS: "Start work", FULFILLED: "Mark fulfilled", COMPLETED: "Mark complete", CANCELLED: "Cancel request" };

function NewRequest({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const depts = useLoad<Dept[]>("/api/fitdesk/departments");
  const [f, setF] = useState({ departmentId: "", type: "SERVICE", title: "", description: "", priority: "NORMAL", neededBy: "", quantity: "", cost: "", specification: "", sharedService: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (draft = false) => {
    setBusy(true); setError(null);
    try {
      await post("/api/fitdesk/requests", {
        departmentId: f.departmentId, type: f.type, priority: f.priority, title: f.title.trim(), description: f.description.trim() || undefined,
        neededBy: f.neededBy || undefined, quantity: Number(f.quantity) || undefined, estimatedCostKobo: toKobo(f.cost) || undefined,
        specification: f.specification.trim() || undefined, sharedService: f.sharedService || undefined, draft,
      });
      toast({ title: draft ? "Draft saved. Open it from My requests to send it" : "Request sent" }); setF({ ...f, title: "", description: "" }); onDone(); onClose();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New request</DialogTitle><DialogDescription>Purchases, equipment and consumables go to procurement; facility and maintenance requests to facilities; the rest to the department lead.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Choice label="Department" value={f.departmentId} blank="Choose" onChange={(departmentId) => setF({ ...f, departmentId })} options={(depts.data ?? []).filter((d) => d.active).map((d) => [d.id, d.name])} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice label="Type" value={f.type} onChange={(type) => setF({ ...f, type })} options={REQUEST_TYPES} />
            <Choice label="Priority" value={f.priority} onChange={(priority) => setF({ ...f, priority })} options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => [p, words(p)] as [string, string])} />
          </div>
          <Text label="Title" value={f.title} onChange={(title) => setF({ ...f, title })} />
          <Text label="Business reason" long value={f.description} onChange={(description) => setF({ ...f, description })} />
          <Text label="Specification / scope" long value={f.specification} onChange={(specification) => setF({ ...f, specification })} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Text label="Needed by" type="date" value={f.neededBy} onChange={(neededBy) => setF({ ...f, neededBy })} />
            <Text label="Quantity" inputMode="numeric" value={f.quantity} onChange={(quantity) => setF({ ...f, quantity })} />
            <Text label="Estimated cost (₦)" inputMode="decimal" value={f.cost} onChange={(cost) => setF({ ...f, cost })} />
          </div>
          <Choice label="Shared service" blank="Not needed" value={f.sharedService} onChange={(sharedService) => setF({ ...f, sharedService })} options={[["PROCUREMENT", "Procurement"], ["FACILITIES", "Facilities"], ["FINANCE", "Finance"], ["ADMIN_HR", "Administration"]]} />
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => send(true)} disabled={busy || !f.departmentId || !f.title.trim()}>Save as draft</Button>
            <Button className="flex-1" onClick={() => send()} disabled={busy || !f.departmentId || !f.title.trim()}>{busy ? "Sending…" : "Send request"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Detail({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast();
  const d = useLoad<ReqDetail>(id ? `/api/fitdesk/requests/${id}` : null);
  const [note, setNote] = useState("");
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [assignee, setAssignee] = useState("");
  const staff = useLoad<Staff[]>(d.data?.canAssign ? "/api/fitdesk/staff" : null);
  const comment = async () => {
    try { await post(`/api/fitdesk/requests/${id}/comments`, { note: reply.trim() }); setReply(""); d.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const move = async (to: string) => {
    setError(null);
    try { await post(`/api/fitdesk/requests/${id}/transition`, { to, note: note.trim() || undefined, assigneeId: assignee || undefined }); toast({ title: "Updated" }); setNote(""); setAssignee(""); d.reload(); onChanged(); }
    catch (err) { setError(errorText(err)); }
  };
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <Loaded state={d}>
          {(r) => (
            <div className="space-y-4">
              <DialogHeader><DialogTitle>{r.title}</DialogTitle><DialogDescription>{r.reference} · {r.department} · {words(r.type)} · {words(r.priority)} priority</DialogDescription></DialogHeader>
              <div className="flex items-center gap-2"><Status value={r.status} /><span className="text-sm text-muted-foreground">from {r.requester}{r.assignee && ` · assigned to ${r.assignee}`}</span></div>
              {r.description && <p className="whitespace-pre-line text-sm">{r.description}</p>}
              {r.specification && <p className="whitespace-pre-line text-sm text-muted-foreground">{r.specification}</p>}
              <p className="text-xs text-muted-foreground">{[r.neededBy && `Needed by ${dateText(r.neededBy)}`, r.quantity && `Quantity ${r.quantity}`, r.estimatedCostKobo != null && `Estimated ${naira(r.estimatedCostKobo)}`, r.sharedService && words(r.sharedService)].filter(Boolean).join(" · ")}</p>
              <div className="flex items-end gap-2">
                <div className="flex-1"><Text label="Add a note or reply" value={reply} onChange={setReply} /></div>
                <Button size="sm" variant="outline" disabled={!reply.trim()} onClick={comment}>Post</Button>
              </div>
              <ol className="space-y-2 border-l pl-4 text-sm">
                {r.events.map((e) => <li key={e.id}><strong>{words(e.to)}</strong> by {e.by} <span className="text-muted-foreground">{whenText(e.at)}</span>{e.note && <p className="text-muted-foreground">{e.note}</p>}</li>)}
              </ol>
              {r.nextSteps.length > 0 && (
                <div className="space-y-3 border-t pt-4">
                  {r.canAssign && <Choice label="Who does the work" blank={r.assignee ? `Keep ${r.assignee}` : "Nobody yet"} value={assignee} onChange={setAssignee} options={(staff.data ?? []).map((s) => [s.userId, `${s.name} (${words(s.role)})`])} />}
                  <Text label="Note (needed to reject or ask for information)" value={note} onChange={setNote} />
                  {error && <ErrorNote>{error}</ErrorNote>}
                  <div className="flex flex-wrap gap-2">{r.nextSteps.map((s) => <Button key={s} size="sm" variant={["APPROVED", "COMPLETED", "IN_PROGRESS", "FULFILLED"].includes(s) || r.status === "DRAFT" && s === "SUBMITTED" ? "default" : "outline"} onClick={() => move(s)} disabled={NEEDS_NOTE.includes(s) && !note.trim()}>{r.status === "DRAFT" && s === "SUBMITTED" ? "Send request" : LABEL[s] ?? words(s)}</Button>)}</div>
                </div>
              )}
            </div>
          )}
        </Loaded>
      </DialogContent>
    </Dialog>
  );
}

export default function Requests({ initialScope = "mine" }: { initialScope?: string }) {
  const [scope, setScope] = useState(initialScope);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useLoad<{ data: Req[]; meta: Meta }>(`/api/fitdesk/requests${query({ scope, status, page, limit: 20 })}`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap gap-4">
          <Choice label="Show" value={scope} onChange={(v) => { setScope(v); setPage(1); }} options={[["mine", "My requests"], ["inbox", "Waiting for my decision"], ["work", "Assigned to me or approved by me"], ["all", "Everything (managers)"]]} />
          {scope !== "inbox" && <Choice label="Status" value={status} blank="Any" onChange={(v) => { setStatus(v); setPage(1); }} options={["DRAFT", "SUBMITTED", "IN_REVIEW", "NEEDS_INFO", "APPROVED", "IN_PROGRESS", "FULFILLED", "COMPLETED", "REJECTED", "CANCELLED"].map((s) => [s, words(s)] as [string, string])} />}
        </div>
        <Button onClick={() => setCreating(true)}>New request</Button>
      </div>
      <Loaded state={list}>
        {({ data, meta }) => data.length ? (
          <>
            <Rows head={["Request", "Department", "Type", "Status", "From", "Raised", ""]}>
              {data.map((r) => (
                <tr key={r.id}>
                  <td><div className="font-medium">{r.title}</div><div className="text-xs text-muted-foreground">{r.reference}</div></td>
                  <td>{r.department}</td><td>{words(r.type)}{r.priority === "URGENT" && <Badge variant="destructive" className="ml-2">Urgent</Badge>}</td>
                  <td><Status value={r.status} /></td><td>{r.requester}</td><td>{dateText(r.createdAt)}</td>
                  <td className="text-right"><Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>Open</Button></td>
                </tr>
              ))}
            </Rows>
            <Pages meta={meta} onPage={setPage} />
          </>
        ) : <Empty title={scope === "inbox" ? "Nothing is waiting for you" : scope === "work" ? "Nothing for you to carry out" : "No requests"} />}
      </Loaded>
      <NewRequest open={creating} onClose={() => setCreating(false)} onDone={list.reload} />
      <Detail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />
    </div>
  );
}
