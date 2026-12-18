import { useState } from "react";
import { Choice, Empty, ErrorNote, Loaded, Rows, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, dayKey, errorText, naira, patch, post, remove, put, toKobo, words } from "@/services/ecosystem";
import type { Dept, Report, Staff } from "@/services/operations";

const CAN_LEAD = ["dept_lead", "gym_admin", "org_admin", "super_admin"];

function People({ dept, manage, onClose, onChanged }: { dept: Dept | null; manage: boolean; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast();
  const members = useLoad<{ userId: string; name: string | null; isLead: boolean; role: string | null; active: boolean }[]>(dept ? `/api/fitdesk/departments/${dept.id}/members` : null);
  const staff = useLoad<Staff[]>(manage ? "/api/fitdesk/staff" : null);
  const [who, setWho] = useState("");
  const [lead, setLead] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); members.reload(); onChanged(); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <Dialog open={!!dept} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{dept?.name}</DialogTitle><DialogDescription>The lead decides the department's service requests and sets its deliverables.</DialogDescription></DialogHeader>
        <Loaded state={members}>
          {(m) => m.length ? (
            <Rows head={["Person", "Role", ""]}>
              {m.map((p) => (
                <tr key={p.userId}><td>{p.name}{!p.active && <span className="ml-2 text-xs text-muted-foreground">(deactivated)</span>}
                  {p.active && p.isLead && !CAN_LEAD.includes(p.role ?? "") && <span className="block text-xs text-amber-600">Their role cannot approve requests. Give them the Dept Lead role in Settings.</span>}</td><td>{p.isLead ? "Lead" : "Staff"}</td>
                  <td className="space-x-2 text-right">{manage && <><Button size="sm" variant="outline" onClick={() => act(() => put(`/api/fitdesk/departments/${dept!.id}/members/${p.userId}`, { isLead: !p.isLead }))}>{p.isLead ? "Make staff" : "Make lead"}</Button><Button size="sm" variant="ghost" onClick={() => act(() => remove(`/api/fitdesk/departments/${dept!.id}/members/${p.userId}`))}>Remove</Button></>}</td></tr>
              ))}
            </Rows>
          ) : <Empty title="Nobody yet" />}
        </Loaded>
        {manage && (
          <div className="grid items-end gap-3 border-t pt-4 sm:grid-cols-[2fr_1fr_auto]">
            <Choice label="Add a person" value={who} blank="Choose" onChange={setWho} options={(staff.data ?? []).map((s) => [s.userId, `${s.name} (${words(s.role)})`])} />
            <Choice label="As" value={lead ? "lead" : "staff"} onChange={(v) => setLead(v === "lead")} options={[["staff", "Staff"], ["lead", "Lead"]]} />
            <Button disabled={!who} onClick={() => act(() => put(`/api/fitdesk/departments/${dept!.id}/members/${who}`, { isLead: lead }))}>Add</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function DepartmentsReports({ pages }: { pages: string[] }) {
  const manage = pages.includes("departments.manage");
  const depts = useLoad<Dept[]>("/api/fitdesk/departments");
  const [open, setOpen] = useState<Dept | null>(null);
  const [service, setService] = useState("");
  const [period, setPeriod] = useState("daily");
  const [date, setDate] = useState(dayKey());
  const canReport = pages.includes("reports.view") || manage;
  const { toast } = useToast();
  const setBudget = async (d: Dept) => {
    const typed = window.prompt(`Monthly budget for ${d.name}, in naira`, d.monthlyBudgetKobo != null ? String(d.monthlyBudgetKobo / 100) : "");
    if (typed === null) return;
    const value = typed.trim() === "" ? null : toKobo(typed);
    if (typed.trim() !== "" && value === null) return toast({ title: "Enter an amount in naira.", variant: "destructive" });
    try { await patch(`/api/fitdesk/departments/${d.id}`, { monthlyBudgetKobo: value }); depts.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const addService = async () => {
    try { await post("/api/fitdesk/departments", { name: service.trim() }); setService(""); depts.reload(); toast({ title: "Department added" }); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const report = useLoad<Report>(canReport ? `/api/fitdesk/ops/reports?period=${period}&date=${date}` : null);
  return (
    <div className="space-y-8">
      {manage && (
        <div className="flex max-w-md items-end gap-3">
          <div className="flex-1"><Text label="Add another service or department" value={service} onChange={setService} placeholder="e.g. Physiotherapy" /></div>
          <Button onClick={addService} disabled={!service.trim()}>Add</Button>
        </div>
      )}
      <Loaded state={depts}>
        {(rows) => (
          <Rows head={["Department", "Lead", "People", "Spent / budget this month", ""]}>
            {rows.map((d) => (
              <tr key={d.id}><td className="font-medium">{d.name}</td><td>{d.leads.map((l) => l.name).join(", ") || <span className="text-amber-700">No lead yet</span>}</td><td>{d.headcount}</td>
                <td>{naira(d.spentThisMonthKobo)} / {d.monthlyBudgetKobo != null ? naira(d.monthlyBudgetKobo) : "not set"}{manage && <Button size="sm" variant="link" onClick={() => setBudget(d)}>Set</Button>}</td>
                <td className="text-right">{(manage || pages.includes("requests.approve")) && <Button size="sm" variant="outline" onClick={() => setOpen(d)}>{manage ? "Manage people" : "See people"}</Button>}</td></tr>
            ))}
          </Rows>
        )}
      </Loaded>

      {canReport && (
        <section className="space-y-4">
          <h2 className="font-serif text-xl font-bold">Reports and department performance</h2>
          <div className="flex flex-wrap gap-4">
            <Choice label="Report" value={period} onChange={setPeriod} options={[["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]]} />
            <Text label="Around" type="date" max={dayKey()} value={date} onChange={setDate} />
          </div>
          {report.error ? <ErrorNote onRetry={report.reload}>{report.error}</ErrorNote> : null}
          <Loaded state={report}>
            {(r) => (
              <>
                <p className="text-sm text-muted-foreground">{dateText(r.from)} to {dateText(r.to)}. {r.totals.requestsSubmitted} requests raised, {r.totals.requestsOpenNow} open now, {naira(r.totals.expensesClaimedKobo)} claimed and {naira(r.totals.expensesPaidKobo)} paid, {r.totals.deliverablesCompleted} deliverables done and {r.totals.deliverablesOverdue} overdue now.</p>
                <Rows head={["Department", "Requests raised", "Approved / rejected", "Completed", "Open now", "Avg. decision (hrs)", "Deliverables done", "Overdue", "Claimed", "Paid"]}>
                  {r.departments.map((d) => (
                    <tr key={d.departmentId}>
                      <td className="font-medium">{d.department}</td><td>{d.requests.submitted}</td><td>{d.requests.approved} / {d.requests.rejected}</td><td>{d.requests.completed}</td><td>{d.requests.openNow}</td>
                      <td>{d.requests.averageDecisionHours ?? "–"}</td><td>{d.deliverables.completed}</td><td>{d.deliverables.overdueNow}</td><td>{naira(d.expenses.claimedKobo)}</td><td>{naira(d.expenses.paidKobo)}</td>
                    </tr>
                  ))}
                </Rows>
                <p className="text-sm text-muted-foreground">Stock: {r.stock.lowStockItemsNow} item(s) at or below the reorder level now. {r.stock.movements.map((m) => `${words(m.type)} ${m.count}× (net ${m.netQuantity})`).join("; ") || "No stock movements in this period."}</p>
              </>
            )}
          </Loaded>
        </section>
      )}
      <People key={open?.id} dept={open} manage={manage} onClose={() => setOpen(null)} onChanged={depts.reload} />
    </div>
  );
}
