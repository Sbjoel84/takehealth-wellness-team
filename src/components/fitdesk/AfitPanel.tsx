import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Choice, Empty, ErrorNote, Loaded, Note, Rows, Text } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, errorText, post, whenText, words } from "@/services/ecosystem";
import { AFIT_SOURCES, type AfitCapability, type AfitLog, type AfitRecord, type AfitResult, type AfitSource } from "@/services/fitdesk";

const MAX_BYTES = 8_000_000;
const STATUS_STYLE: Record<string, string> = { VERIFIED: "bg-emerald-100 text-emerald-800", PARTIAL: "bg-amber-100 text-amber-800", UNSUPPORTED: "bg-slate-200 text-slate-700" };
const dash = (v: number | null, unit = "") => (v == null ? "–" : `${v}${unit}`);

/** Import body-composition files and settle whose readings they are. `base` is /api/fitdesk/me/afit or /api/fitdesk/members/:id/afit. */
export function AfitPanel({ base, reviewBase = "/api/fitdesk/afit" }: { base: string; reviewBase?: string }) {
  const { toast } = useToast();
  const caps = useLoad<{ capabilities: AfitCapability[] }>("/api/fitdesk/afit/capabilities");
  const records = useLoad<{ data: AfitRecord[] }>(`${base}/records`);
  const log = useLoad<{ data: AfitLog[] }>(`${base}/imports`);
  const [source, setSource] = useState<AfitSource>("AFIT_CSV");
  const [weightUnit, setWeightUnit] = useState("");
  const [dateFormat, setDateFormat] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [result, setResult] = useState<AfitResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (f: File | undefined) => {
    setResult(null); setError(null);
    if (!f) return setFile(null);
    if (f.size > MAX_BYTES) { setFile(null); return setError("That file is larger than 8 MB. Export a shorter date range."); }
    setFile({ name: f.name, content: await f.text() });
  };
  const send = async (profileName?: string) => {
    if (!file) return setError("Choose a file first.");
    setBusy(true); setError(null);
    try {
      const r = await post<AfitResult>(`${base}/import`, {
        source, fileName: file.name, content: file.content,
        ...(weightUnit && { weightUnit }), ...(dateFormat && { dateFormat }), ...(sourceName.trim() && { sourceName: sourceName.trim() }), ...(profileName && { profileName }),
      });
      setResult(r); records.reload(); log.reload();
      if (r.outcome === "IMPORTED") { toast({ title: `${r.imported} reading(s) imported` }); }
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  const review = async (id: string, decision: "CONFIRMED" | "REJECTED", kind: "records" | "imports" = "records") => {
    try { await post(`${reviewBase}/${kind}/${id}/review`, { decision }); records.reload(); log.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };

  const waiting = records.data?.data.filter((r) => r.status === "PENDING_REVIEW") ?? [];
  return (
    <div className="space-y-6">
      <Loaded state={caps}>
        {({ capabilities }) => (
          <details className="rounded-lg border p-4 text-sm">
            <summary className="cursor-pointer font-medium">What works and what does not</summary>
            <ul className="mt-3 space-y-2">
              {capabilities.map((c) => (
                <li key={c.id}><Badge variant="secondary" className={STATUS_STYLE[c.status]}>{words(c.status)}</Badge> <strong>{c.name}.</strong> <span className="text-muted-foreground">{c.note}</span></li>
              ))}
            </ul>
          </details>
        )}
      </Loaded>

      <div className="space-y-4 rounded-lg border p-4">
        <h3 className="font-semibold">Import a file</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice label="File type" value={source} onChange={(v) => setSource(v as AfitSource)} options={AFIT_SOURCES} />
          <div className="space-y-2">
            <label htmlFor="afit-file" className="text-sm font-medium">File</label>
            <input id="afit-file" ref={input} type="file" accept=".csv,.xml,.json,text/*" onChange={(e) => void pick(e.target.files?.[0])} className="block w-full text-sm" />
          </div>
          {source === "AFIT_CSV" && <>
            <Choice label="Weights in" value={weightUnit} blank="The file says" onChange={setWeightUnit} options={[["kg", "Kilograms"], ["lb", "Pounds"], ["st", "Stones"]]} />
            <Choice label="Dates written as" value={dateFormat} blank="Year-month-day" onChange={setDateFormat} options={[["DMY", "Day/Month/Year"], ["MDY", "Month/Day/Year"]]} />
          </>}
          {source === "APPLE_HEALTH" && <Text label="Only readings from this app (optional)" value={sourceName} onChange={setSourceName} placeholder="AFit" />}
        </div>
        <Note>Only body measurements are read. Nothing that is missing from the file is filled in.</Note>
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button onClick={() => send()} disabled={busy || !file}><Upload className="mr-2 h-4 w-4" />{busy ? "Importing…" : "Import"}</Button>

        {result && (
          <div className="space-y-2 rounded-md bg-muted/50 p-4 text-sm">
            <p className="font-medium">
              {result.outcome === "DUPLICATE_FILE" ? "This exact file was already imported. Nothing changed."
                : result.outcome === "NOTHING_USABLE" ? "Nothing could be imported."
                : `Imported ${result.imported} reading(s). ${result.duplicates} already there, ${result.rejected} problem(s)${result.pending ? `, ${result.pending} waiting for confirmation` : ""}.`}
            </p>
            {result.otherProfiles > 0 && result.profiles.length === 0 && <p className="text-muted-foreground">{result.otherProfiles} reading(s) belonged to other profiles and were not stored.</p>}
            {result.problems.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{result.problems.map((p, i) => <li key={i}>{p.row ? `Row ${p.row}: ` : ""}{p.reason}</li>)}</ul>}
            {result.outcome === "NOTHING_USABLE" && result.profiles.length > 1 && (
              <div className="space-y-2"><p>Whose readings are these? Choose the scale profile that belongs to this person:</p>
                <div className="flex flex-wrap gap-2">{result.profiles.map((p) => <Button key={p} size="sm" variant="outline" onClick={() => send(p)}>{p}</Button>)}</div></div>
            )}
          </div>
        )}
      </div>

      {waiting.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-serif text-lg font-bold">Waiting for confirmation</h3>
          <Note>Confirm only readings that were taken by this person. A scale in a shared home may hold several people.</Note>
          <Rows head={["When", "Profile in the file", "Weight", "Body fat", ""]}>
            {waiting.map((r) => (
              <tr key={r.id}>
                <td>{whenText(r.measuredAt)}</td><td>{r.sourceProfile ?? "No profile"}</td><td>{dash(r.weightKg, " kg")}</td><td>{dash(r.bodyFatPercent, "%")}</td>
                <td className="space-x-2 whitespace-nowrap text-right"><Button size="sm" onClick={() => review(r.id, "CONFIRMED")}>This is theirs</Button><Button size="sm" variant="outline" onClick={() => review(r.id, "REJECTED")}>Not theirs</Button></td>
              </tr>
            ))}
          </Rows>
        </section>
      )}

      <section className="space-y-2">
        <h3 className="font-serif text-lg font-bold">Imported readings</h3>
        <Loaded state={records}>
          {({ data }) => data.filter((r) => r.status !== "PENDING_REVIEW").length ? (
            <Rows head={["When", "Status", "Weight", "Body fat", "Fat mass", "Lean", "Muscle", "Skeletal muscle", "Water", "Bone", "Visceral", "BMR", "BMI"]}>
              {data.filter((r) => r.status !== "PENDING_REVIEW").map((r) => (
                <tr key={r.id} className={r.status === "REJECTED" ? "opacity-50" : ""}>
                  <td>{whenText(r.measuredAt)}</td><td>{words(r.status)}</td><td>{dash(r.weightKg, " kg")}</td><td>{dash(r.bodyFatPercent, "%")}</td><td>{dash(r.fatMassKg, " kg")}</td><td>{dash(r.leanBodyMassKg, " kg")}</td><td>{dash(r.muscleMassKg, " kg")}</td>
                  <td>{[r.skeletalMuscleMassKg != null && `${r.skeletalMuscleMassKg} kg`, r.skeletalMusclePercent != null && `${r.skeletalMusclePercent}%`].filter(Boolean).join(" · ") || "–"}</td>
                  <td>{[r.bodyWaterPercent != null && `${r.bodyWaterPercent}%`, r.bodyWaterKg != null && `${r.bodyWaterKg} kg`].filter(Boolean).join(" · ") || "–"}</td><td>{dash(r.boneMassKg, " kg")}</td><td>{dash(r.visceralFat)}</td><td>{dash(r.bmrKcal)}</td><td>{dash(r.bmi)}</td>
                </tr>
              ))}
            </Rows>
          ) : <Empty title="Nothing imported yet" />}
        </Loaded>
      </section>

      <section className="space-y-2">
        <h3 className="font-serif text-lg font-bold">Import history</h3>
        <p className="text-xs text-muted-foreground">A permanent record. Entries cannot be edited or removed.</p>
        <Loaded state={log}>
          {({ data }) => data.length ? (
            <Rows head={["Date", "File", "Result", "Read", "Imported", "Repeats", "Problems"]}>
              {data.map((l) => (
                <tr key={l.id}><td>{dateText(l.createdAt)}</td><td className="break-all">{l.fileName}</td><td>{words(l.outcome)}</td><td>{l.rowsRead}</td><td>{l.imported}</td><td>{l.duplicates}</td><td>{l.rejected}</td></tr>
              ))}
            </Rows>
          ) : <Empty title="No imports yet" />}
        </Loaded>
      </section>
    </div>
  );
}
