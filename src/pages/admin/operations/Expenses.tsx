import { useState } from "react";
import { Choice, ErrorNote, Loaded, Pages, Status, Text } from "@/components/ecosystem/common";
import { DataTable, Kpi, PageHead, Pills, accent, primary } from "@/components/fitdesk/ui";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, dayKey, errorText, naira, post, query, toKobo, words, type Meta } from "@/services/ecosystem";
import { CATEGORIES, fileToBase64, openReceipt, type Dept, type Expense } from "@/services/operations";

const MAX = 5 * 1024 * 1024;

function NewClaim({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const depts = useLoad<Dept[]>("/api/fitdesk/departments");
  const [f, setF] = useState({ departmentId: "", title: "", category: "SUPPLIES", amount: "", incurredOn: dayKey(), description: "", supplier: "" });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const amountKobo = toKobo(f.amount);
    if (!amountKobo) return setError("Enter the amount in naira.");
    if (file && file.size > MAX) return setError("The receipt must be 5 MB or smaller.");
    setBusy(true); setError(null);
    try {
      await post("/api/fitdesk/expenses", {
        departmentId: f.departmentId, title: f.title.trim(), category: f.category, amountKobo, incurredOn: f.incurredOn, description: f.description.trim() || undefined, supplier: f.supplier.trim() || undefined,
        ...(file && { receipt: { fileName: file.name, mimeType: file.type, data: await fileToBase64(file) } }),
      });
      toast({ title: "Claim sent" }); setF({ ...f, title: "", amount: "", description: "" }); setFile(null); onDone(); onClose();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Claim an expense</DialogTitle><DialogDescription>A claim needs a receipt (JPG, PNG, WEBP or PDF) before it can be approved.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Choice label="Department" value={f.departmentId} blank="Choose" onChange={(departmentId) => setF({ ...f, departmentId })} options={(depts.data ?? []).filter((d) => d.active).map((d) => [d.id, d.name])} />
          <Text label="What was it for?" value={f.title} onChange={(title) => setF({ ...f, title })} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Choice label="Category" value={f.category} onChange={(category) => setF({ ...f, category })} options={CATEGORIES.map((c) => [c, words(c)] as [string, string])} />
            <Text label="Amount (₦)" inputMode="decimal" value={f.amount} onChange={(amount) => setF({ ...f, amount })} />
            <Text label="Date" type="date" max={dayKey()} value={f.incurredOn} onChange={(incurredOn) => setF({ ...f, incurredOn })} />
          </div>
          <Text label="Supplier or vendor" value={f.supplier} onChange={(supplier) => setF({ ...f, supplier })} />
          <Text label="Notes" long value={f.description} onChange={(description) => setF({ ...f, description })} />
          <div className="space-y-2"><label htmlFor="receipt" className="text-sm font-medium">Receipt</label><input id="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" /></div>
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button className="w-full" onClick={send} disabled={busy || !f.departmentId || !f.title.trim()}>{busy ? "Sending…" : "Send claim"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Expenses({ pages, initialScope = "mine" }: { pages: string[]; initialScope?: string }) {
  const { toast } = useToast();
  const reviewer = pages.includes("expenses.review") || pages.includes("departments.manage");
  const [scope, setScope] = useState(initialScope);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [asking, setAsking] = useState<{ id: string; decision: "REJECTED" } | null>(null);
  const [note, setNote] = useState("");
  const list = useLoad<{ data: Expense[]; meta: Meta }>(`/api/fitdesk/expenses${query({ scope, page, limit: 20 })}`);
  const totals = useLoad<{ scope: string; settledKobo: number; pendingKobo: number; revenueKobo: number | null }>("/api/fitdesk/expenses/summary");
  const reload = () => { void list.reload(); void totals.reload(); };
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast({ title: done }); reload(); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <div className="space-y-6">
      <PageHead title="Expenses & Financial Disbursals" subtitle="Departmental spending governance, receipt audit trails, and settlement processing">
        <button className={primary} onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Submit Expense Claim</button>
      </PageHead>

      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label="Total Settled / Approved" value={naira(totals.data?.settledKobo ?? 0)} note={totals.data?.scope === "mine" ? "Your claims" : "Live operational spend"} />
        <Kpi label="Pending Review" value={naira(totals.data?.pendingKobo ?? 0)} valueClass="text-amber-500" note={<span className="text-amber-500">Awaiting finance sign-off</span>} />
        <Kpi label="Recorded Membership Revenue" valueClass={accent}
          value={totals.data?.revenueKobo == null ? "–" : naira(totals.data.revenueKobo)}
          note={!totals.data || totals.data.revenueKobo == null ? "Shown to management" : totals.data.revenueKobo ? `Operating margin: ${Math.round(((totals.data.revenueKobo - totals.data.settledKobo) / totals.data.revenueKobo) * 100)}%` : "Awaiting billing cycles"} />
      </div>

      {reviewer && <Pills value={scope} onChange={(v) => { setScope(v); setPage(1); }} options={[["mine", "My claims"], ["review", "Waiting for review or payment"], ["all", "All claims"]]} />}

      <Loaded state={list}>
        {({ data, meta }) => (
          <>
            <DataTable head={["Expense ID", "Department", "Purpose & Supplier", "Amount", "Category", "Status", "Actions"]}
              empty={!data.length && 'No expense claims recorded yet. Click "Submit Expense Claim" to log departmental spend.'}>
              {data.map((e) => (
                <tr key={e.id}>
                  <td className="font-mono">{e.reference}</td>
                  <td>{e.department}</td>
                  <td>
                    <div className="font-bold">{e.title}</div>
                    <div className="text-[11px] text-muted-foreground">{[e.supplier, dateText(e.incurredOn), e.claimant].filter(Boolean).join(" · ")}</div>
                    {e.reviewNote && <div className="text-[11px] text-muted-foreground">Note: {e.reviewNote}</div>}
                  </td>
                  <td className="font-bold">{naira(e.amountKobo)}</td>
                  <td>{words(e.category)}</td>
                  <td><Status value={e.status} /></td>
                  <td className="space-x-2 whitespace-nowrap text-right">
                    {e.receipts.length ? e.receipts.map((r, i) => <button key={r.id} className="text-primary underline" onClick={() => openReceipt(e.id, r.id).catch((err) => toast({ title: err.message, variant: "destructive" }))}>Receipt {e.receipts.length > 1 ? i + 1 : ""}</button>) : <span className="text-amber-600">No receipt</span>}
                    {scope !== "mine" && e.status === "SUBMITTED" && <><Button size="sm" onClick={() => run(() => post(`/api/fitdesk/expenses/${e.id}/review`, { decision: "APPROVED" }), "Approved")}>Approve</Button><Button size="sm" variant="outline" onClick={() => setAsking({ id: e.id, decision: "REJECTED" })}>Reject</Button></>}
                    {scope !== "mine" && e.status === "APPROVED" && <Button size="sm" onClick={() => run(() => post(`/api/fitdesk/expenses/${e.id}/pay`, {}), "Marked as paid")}>Mark paid</Button>}
                    {scope === "mine" && e.status === "SUBMITTED" && <Button size="sm" variant="outline" onClick={() => run(() => post(`/api/fitdesk/expenses/${e.id}/cancel`, {}), "Withdrawn")}>Withdraw</Button>}
                  </td>
                </tr>
              ))}
            </DataTable>
            <Pages meta={meta} onPage={setPage} />
          </>
        )}
      </Loaded>
      <NewClaim open={creating} onClose={() => setCreating(false)} onDone={reload} />
      <Dialog open={!!asking} onOpenChange={(o) => !o && setAsking(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Reject this claim</DialogTitle><DialogDescription>Say why, so the claimant knows what to fix.</DialogDescription></DialogHeader>
          <Text label="Reason" value={note} onChange={setNote} />
          <Button disabled={!note.trim()} onClick={() => { const id = asking!.id; setAsking(null); void run(() => post(`/api/fitdesk/expenses/${id}/review`, { decision: "REJECTED", note: note.trim() }), "Rejected").then(() => setNote("")); }}>Reject claim</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
