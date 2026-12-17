import { useState } from "react";
import { Choice, Empty, Loaded, Status, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction, useLoad } from "@/hooks/useLoad";
import { getToken } from "@/services/api";
import { dateText, post, words } from "@/services/ecosystem";
import type { DeptReport } from "@/services/gym";
import { fileToBase64, type Dept } from "@/services/operations";
import { serverBase } from "@/services/server";

export async function openFile(id: string) {
  const res = await fetch(`${await serverBase()}/api/fitdesk/department-reports/${id}/file`, { headers: { Authorization: `Bearer ${getToken() ?? ""}` }, credentials: "include" });
  if (!res.ok) throw new Error("The file could not be opened.");
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function SendReport({ onSent }: { onSent: () => void }) {
  const depts = useLoad<Dept[]>("/api/fitdesk/departments");
  const [f, setF] = useState({ departmentId: "", type: "DAILY", periodLabel: "", highlights: "", challenges: "" });
  const [file, setFile] = useState<File | null>(null);
  const { busy, run } = useAction();
  return (
    <Card className="max-w-2xl"><CardContent className="space-y-4 p-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Choice label="Department" blank="Choose" value={f.departmentId} onChange={(departmentId) => setF({ ...f, departmentId })} options={(depts.data ?? []).filter((d) => d.active).map((d) => [d.id, d.name])} />
        <Choice label="Frequency" value={f.type} onChange={(type) => setF({ ...f, type })} options={[["DAILY", "Daily"], ["WEEKLY", "Weekly"], ["MONTHLY", "Monthly"]]} />
        <Text label="Period" value={f.periodLabel} placeholder="Week of 14 December" onChange={(periodLabel) => setF({ ...f, periodLabel })} />
      </div>
      <Text label="Highlights and client progress" long value={f.highlights} onChange={(highlights) => setF({ ...f, highlights })} />
      <Text label="Challenges or equipment needs" long value={f.challenges} onChange={(challenges) => setF({ ...f, challenges })} />
      <div className="space-y-1">
        <Label htmlFor="report-file">Attachment (PDF or image, up to 5 MB)</Label>
        <Input id="report-file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </div>
      <Button disabled={busy || !f.departmentId || !f.periodLabel.trim() || !f.highlights.trim()} onClick={() => run(async () => {
        const attachment = file ? { fileName: file.name, mimeType: file.type, data: await fileToBase64(file) } : undefined;
        await post("/api/fitdesk/department-reports", { ...f, challenges: f.challenges.trim() || undefined, attachment });
        setF({ ...f, periodLabel: "", highlights: "", challenges: "" }); setFile(null); onSent();
      }, "Report sent for review")}>Send report</Button>
    </CardContent></Card>
  );
}

function Report({ r, review, onDone }: { r: DeptReport; review: boolean; onDone: () => void }) {
  const [feedback, setFeedback] = useState("");
  const { busy, run } = useAction();
  const decide = (status: string) => run(async () => { await post(`/api/fitdesk/department-reports/${r.id}/review`, { status, feedback: feedback.trim() || undefined }); onDone(); }, "Saved");
  return (
    <Card><CardContent className="space-y-2 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><strong>{r.department}: {words(r.type)}, {r.periodLabel}</strong><Status value={r.status} /><span className="text-muted-foreground">{r.submitter}, {dateText(r.createdAt)}</span></div>
      <p className="whitespace-pre-line">{r.highlights}</p>
      {r.challenges && <p className="whitespace-pre-line text-muted-foreground">Challenges: {r.challenges}</p>}
      {r.feedback && <p>Feedback from {r.reviewer}: {r.feedback}</p>}
      {r.fileName && <Button size="sm" variant="link" className="px-0" onClick={() => run(() => openFile(r.id))}>{r.fileName}</Button>}
      {review && !r.mine && r.status === "SUBMITTED" && (
        <div className="flex flex-wrap items-end gap-2">
          <Text label="Feedback (needed to return)" value={feedback} onChange={setFeedback} />
          <Button size="sm" disabled={busy} onClick={() => decide("APPROVED")}>Approve</Button>
          <Button size="sm" variant="outline" disabled={busy || !feedback.trim()} onClick={() => decide("RETURNED")}>Return</Button>
        </div>
      )}
    </CardContent></Card>
  );
}

/** `review` lists everyone's reports for deciding; otherwise my own, with the form to send one. */
export function DeptReports({ review = false, canSend = false }: { review?: boolean; canSend?: boolean }) {
  const list = useLoad<DeptReport[]>(`/api/fitdesk/department-reports?scope=${review ? "review" : "mine"}`);
  return (
    <div className="space-y-4">
      {canSend && <SendReport onSent={list.reload} />}
      <Loaded state={list}>
        {(rows) => rows.length ? <div className="space-y-3">{rows.map((r) => <Report key={r.id} r={r} review={review} onDone={list.reload} />)}</div> : <Empty title="No department reports" />}
      </Loaded>
    </div>
  );
}
