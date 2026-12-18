import { useState } from "react";
import { Choice, Empty, ErrorNote, Loaded, Rows, Text } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, errorText, post, words } from "@/services/ecosystem";
import type { Deliverable, Dept, Staff } from "@/services/operations";

const NEXT: Record<string, [string, string][]> = {
  TODO: [["IN_PROGRESS", "Start"], ["BLOCKED", "Blocked"]],
  IN_PROGRESS: [["DONE", "Done"], ["BLOCKED", "Blocked"]],
  BLOCKED: [["IN_PROGRESS", "Resume"]],
  DONE: [],
};

function NewDeliverable({ onDone }: { onDone: () => void }) {
  const { toast } = useToast();
  const depts = useLoad<Dept[]>("/api/fitdesk/departments");
  const staff = useLoad<Staff[]>("/api/fitdesk/staff");
  const [f, setF] = useState({ departmentId: "", assigneeId: "", title: "", dueOn: "", priority: "MEDIUM", definitionOfDone: "" });
  const members = useLoad<{ userId: string; name: string | null }[]>(f.departmentId ? `/api/fitdesk/departments/${f.departmentId}/members` : null);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    try {
      await post("/api/fitdesk/deliverables", { departmentId: f.departmentId, assigneeId: f.assigneeId, title: f.title.trim(), ...(f.dueOn && { dueOn: f.dueOn }), priority: f.priority, definitionOfDone: f.definitionOfDone.trim() || undefined });
      setF({ ...f, title: "", dueOn: "" }); setError(null); toast({ title: "Deliverable set" }); onDone();
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <div className="grid items-end gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_1fr_2fr_1fr_auto]">
      <Choice label="Department" value={f.departmentId} blank="Choose" onChange={(departmentId) => setF({ ...f, departmentId, assigneeId: "" })} options={(depts.data ?? []).map((d) => [d.id, d.name])} />
      <Choice label="Assign to" value={f.assigneeId} blank="Choose" onChange={(assigneeId) => setF({ ...f, assigneeId })} options={(members.data ?? []).map((m) => [m.userId, m.name ?? (staff.data?.find((s) => s.userId === m.userId)?.name ?? "Unknown")])} />
      <Text label="Deliverable" value={f.title} onChange={(title) => setF({ ...f, title })} />
      <Text label="Due" type="date" value={f.dueOn} onChange={(dueOn) => setF({ ...f, dueOn })} />
      <Choice label="Priority" value={f.priority} onChange={(priority) => setF({ ...f, priority })} options={["LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => [p, words(p)] as [string, string])} />
      <div className="sm:col-span-4"><Text label="Definition of done" value={f.definitionOfDone} onChange={(definitionOfDone) => setF({ ...f, definitionOfDone })} /></div>
      <Button onClick={send} disabled={!f.departmentId || !f.assigneeId || !f.title.trim()}>Set</Button>
      {error && <div className="sm:col-span-5"><ErrorNote>{error}</ErrorNote></div>}
    </div>
  );
}

export default function Deliverables({ pages, initialScope = "mine" }: { pages: string[]; initialScope?: string }) {
  const { toast } = useToast();
  const [scope, setScope] = useState(initialScope);
  const list = useLoad<Deliverable[]>(`/api/fitdesk/deliverables?scope=${scope}`);
  const lead = pages.includes("departments.manage") || pages.includes("requests.approve");
  const move = async (id: string, status: string) => {
    try { await post(`/api/fitdesk/deliverables/${id}/status`, { status }); list.reload(); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const progress = async (id: string, value: number) => {
    try { await post(`/api/fitdesk/deliverables/${id}/progress`, { progress: value }); list.reload(); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <div className="space-y-4">
      {lead && <NewDeliverable onDone={list.reload} />}
      {lead && <Choice label="Show" value={scope} onChange={setScope} options={[["mine", "Assigned to me"], ["department", "My departments"]]} />}
      <Loaded state={list}>
        {(rows) => rows.length ? (
          <Rows head={["Deliverable", "Department", "Assigned to", "Due", "Status", ""]}>
            {rows.map((d) => (
              <tr key={d.id}>
                <td><div className="font-medium">{d.title}</div>{d.definitionOfDone && <div className="text-xs text-muted-foreground">Done when: {d.definitionOfDone}</div>}<div className="text-xs text-muted-foreground">{words(d.priority)} priority · {d.progress}%</div>
                  {d.status !== "DONE" && <input type="range" min={0} max={95} step={5} defaultValue={d.progress} aria-label={`Progress of ${d.title}`} className="w-40" onPointerUp={(e) => progress(d.id, Number(e.currentTarget.value))} onKeyUp={(e) => progress(d.id, Number(e.currentTarget.value))} />}</td><td>{d.department}</td><td>{d.assignee}</td>
                <td>{d.dueOn ? dateText(d.dueOn) : "–"}{d.overdue && <Badge variant="destructive" className="ml-2">Overdue</Badge>}</td><td>{words(d.status)}</td>
                <td className="space-x-2 whitespace-nowrap text-right">{(NEXT[d.status] ?? []).map(([to, label]) => <Button key={to} size="sm" variant="outline" onClick={() => move(d.id, to)}>{label}</Button>)}</td>
              </tr>
            ))}
          </Rows>
        ) : <Empty title="No deliverables" />}
      </Loaded>
    </div>
  );
}
