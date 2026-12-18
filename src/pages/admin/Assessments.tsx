import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { clientFrom } from "@/lib/pickedClient";
import { CheckCircle2, Circle } from "lucide-react";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { Choice, Empty, ErrorNote, Loaded, Note, Rows, Text, Tick, Title } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, errorText, post, put, type Meta } from "@/services/ecosystem";
import { SECTION_SPECS, type Field } from "./assessmentFields";

type Values = Record<string, string | boolean>;
interface Detail {
  id: string; status: "DRAFT" | "COMPLETED"; parqFlagged: boolean; sessionDate: string; assessorName: string; bmi: number | null;
  sections: Record<string, Record<string, unknown>>; notice: string;
}
interface Row {
  id: string; status: string; sessionDate: string; assessorName: string; parqFlagged: boolean; weightKg: number | null; bmi: number | null; bodyFatPercent: number | null;
}
interface Form { parqQuestions: string[]; notice: string }

const show = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "boolean" ? v : String(v));
const initial = (sections: Detail["sections"]) =>
  Object.fromEntries(SECTION_SPECS.map((s) => [s.name, Object.fromEntries(Object.entries(sections[s.name] ?? {}).filter(([k]) => k !== "answers" && k !== "signedAt").map(([k, v]) => [k, show(v)]))]));

function toPayload(fields: Field[], values: Values) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.type === "bool") out[f.key] = v === true;
    else if (typeof v === "string" && v.trim()) out[f.key] = f.type === "number" ? Number(v) : v.trim();
  }
  return out;
}

function Editor({ detail, questions, onClose, onChanged }: { detail: Detail; questions: string[]; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast();
  const locked = detail.status === "COMPLETED";
  const [values, setValues] = useState(() => initial(detail.sections));
  const [answers, setAnswers] = useState<boolean[]>(() => (detail.sections.parq?.answers as boolean[] | undefined) ?? Array(questions.length).fill(false));
  const [saved, setSaved] = useState<Set<string>>(() => new Set(Object.keys(detail.sections)));
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const spec = SECTION_SPECS[index];
  const current = values[spec.name] ?? {};
  const set = (key: string, v: string | boolean) => setValues({ ...values, [spec.name]: { ...current, [key]: v } });

  const save = async (): Promise<boolean> => {
    setBusy(true); setError(null);
    try {
      const data = spec.name === "parq" ? { answers, ...(typeof current.details === "string" && current.details.trim() && { details: current.details.trim() }) } : toPayload(spec.fields, current);
      await put(`/api/fitdesk/assessments/${detail.id}/sections/${spec.name}`, { data });
      setSaved(new Set(saved).add(spec.name));
      return true;
    } catch (err) { setError(errorText(err)); return false; } finally { setBusy(false); }
  };
  const complete = async () => {
    if (!(await save())) return;
    setBusy(true);
    try {
      await post(`/api/fitdesk/assessments/${detail.id}/complete`, {});
      toast({ title: "Assessment signed off" });
      onChanged(); onClose();
    } catch (err) {
      const data = (err as { data?: { problems?: string[] } }).data;
      setProblems(data?.problems ?? []); setError(errorText(err));
    } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <nav aria-label="Sections" className="space-y-1">
        {SECTION_SPECS.map((s, i) => (
          <button key={s.name} onClick={() => { setIndex(i); setError(null); }} className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${i === index ? "bg-primary/10 font-semibold" : "hover:bg-muted"}`}>
            {saved.has(s.name) ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />}{s.title}
          </button>
        ))}
      </nav>
      <div className="space-y-4">
        <h2 className="font-serif text-xl font-bold">{spec.title}</h2>
        {spec.hint && <Note>{spec.hint}</Note>}
        {spec.name === "vitals" && <Note>{[
          Number(current.heightCm) && Number(current.weightKg) ? `BMI ${(Number(current.weightKg) / (Number(current.heightCm) / 100) ** 2).toFixed(1)}` : null,
          Number(current.waistCm) && Number(current.hipCm) ? `Waist-to-hip ratio ${(Number(current.waistCm) / Number(current.hipCm)).toFixed(2)}` : null,
        ].filter(Boolean).join(" · ") || "BMI and waist-to-hip ratio are worked out as you type."}</Note>}
        {detail.parqFlagged && spec.name === "parq" && <ErrorNote>A "yes" answer: advise the client to see a doctor before testing, and record it in the risk notes.</ErrorNote>}
        {spec.name === "parq" ? (
          <div className="space-y-3">
            {questions.map((q, i) => (
              <Tick key={i} label={<>{q} <span className="text-muted-foreground">(tick for yes)</span></>} checked={answers[i] ?? false} disabled={locked}
                onChange={(c) => setAnswers(answers.map((a, j) => (j === i ? c : a)))} />
            ))}
            <Text label="Details of any yes answer" long disabled={locked} value={String(current.details ?? "")} onChange={(v) => set("details", v)} />
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {spec.fields.map((f) => f.type === "bool" ? (
              <div key={f.key} className="sm:col-span-2"><Tick label={f.label} checked={current[f.key] === true} disabled={locked} onChange={(c) => set(f.key, c)} /></div>
            ) : f.type === "select" ? (
              <Choice key={f.key} label={f.label} blank="Not recorded" options={f.options} disabled={locked} value={String(current[f.key] ?? "")} onChange={(v) => set(f.key, v)} />
            ) : (
              <div key={f.key} className={f.type === "long" ? "sm:col-span-2" : ""}>
                <Text label={f.type === "number" && f.unit ? `${f.label} (${f.unit})` : f.label} long={f.type === "long"} type={f.type === "date" ? "date" : f.type === "number" ? "number" : undefined}
                  step={f.type === "number" ? (f.step ?? "any") : undefined} inputMode={f.type === "number" ? "decimal" : undefined} disabled={locked}
                  hint={"hint" in f ? f.hint : undefined} value={String(current[f.key] ?? "")} onChange={(v) => set(f.key, v)} />
              </div>
            ))}
          </div>
        )}
        {error && <ErrorNote>{error}{problems.length > 1 && <ul className="mt-1 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}</ErrorNote>}
        <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
          <Button variant="outline" onClick={onClose}>Close</Button>
          {!locked ? (
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={async () => { if (await save()) toast({ title: "Section saved" }); }}>Save section</Button>
              {index < SECTION_SPECS.length - 1
                ? <Button disabled={busy} onClick={async () => { if (await save()) setIndex(index + 1); }}>Save and next</Button>
                : <Button disabled={busy} onClick={complete}>Sign off assessment</Button>}
            </div>
          ) : <Badge variant="secondary">Signed off; read only</Badge>}
        </div>
      </div>
    </div>
  );
}

function Open({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const detail = useLoad<Detail>(`/api/fitdesk/assessments/${id}`);
  const form = useLoad<Form>("/api/fitdesk/assessment-form");
  return (
    <Loaded state={detail}>
      {(d) => <Loaded state={form}>{(f) => <><Note>{d.notice}</Note><div className="mt-4"><Editor detail={d} questions={f.parqQuestions} onClose={onClose} onChanged={onChanged} /></div></>}</Loaded>}
    </Loaded>
  );
}

const Assessments = () => {
  const { toast } = useToast();
  const [params] = useSearchParams();
  const [member, setMember] = useState<PickedClient | null>(() => clientFrom(params));
  const [openId, setOpenId] = useState<string | null>(null);
  const history = useLoad<{ data: Row[]; meta: Meta }>(member ? `/api/fitdesk/members/${member.id}/assessments?limit=50` : null);
  useEffect(() => setOpenId(null), [member]);

  const start = async () => {
    if (!member) return;
    try { const a = await post<{ id: string }>(`/api/fitdesk/members/${member.id}/assessments`); history.reload(); setOpenId(a.id); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Fitness assessments" subtitle="Health information. Opening a record is logged against your name." />
      <div className="max-w-md"><ClientPicker value={member} onChange={setMember} /></div>
      {member && !openId && (
        <>
          <div className="flex items-center justify-between"><h2 className="font-serif text-lg font-bold">{member.name}</h2><Button onClick={start}>New assessment</Button></div>
          <Loaded state={history}>
            {({ data }) => data.length ? (
              <Rows head={["Date", "Status", "Assessor", "Weight", "BMI", "Body fat", ""]}>
                {data.map((a) => (
                  <tr key={a.id}>
                    <td>{dateText(a.sessionDate)}</td>
                    <td><Badge variant="secondary">{a.status === "DRAFT" ? "Draft" : "Signed off"}</Badge>{a.parqFlagged && <Badge variant="destructive" className="ml-2">PAR-Q yes</Badge>}</td>
                    <td>{a.assessorName}</td><td>{a.weightKg != null ? `${a.weightKg} kg` : "–"}</td><td>{a.bmi ?? "–"}</td><td>{a.bodyFatPercent != null ? `${a.bodyFatPercent}%` : "–"}</td>
                    <td className="text-right"><Button size="sm" variant="outline" onClick={() => setOpenId(a.id)}>{a.status === "DRAFT" ? "Continue" : "View"}</Button></td>
                  </tr>
                ))}
              </Rows>
            ) : <Empty title="No assessments yet">Start the first one with the button above.</Empty>}
          </Loaded>
        </>
      )}
      {openId && <Open id={openId} onClose={() => setOpenId(null)} onChanged={history.reload} />}
    </div>
  );
};

export default Assessments;
