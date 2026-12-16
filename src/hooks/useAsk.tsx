import { useState, type FormEvent, type ReactNode } from "react";
import { Choice, ErrorNote, Text, Tick } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errorText, toKobo } from "@/services/ecosystem";

export interface AskField {
  key: string;
  label: string;
  /** "money" is typed in naira. "many" answers with the chosen values joined by commas. */
  type?: "text" | "long" | "date" | "number" | "money" | "email" | "choice" | "many";
  options?: [value: string, label: string][];
  blank?: string;
  value?: string;
  hint?: string;
  optional?: boolean;
}
export interface Question {
  title: string;
  description?: ReactNode;
  fields?: AskField[];
  confirm: string;
  danger?: boolean;
  done?: string;
  action: (values: Record<string, string>) => Promise<unknown>;
}

/** Nobody is shown as accredited without saying what proves it. */
export const networkQuestion = (name: string, save: (body: object) => Promise<unknown>): Question => ({
  title: `Confirm ${name} is accredited`,
  fields: [
    { key: "evidence", label: "What shows this? For example a letter or certificate, with its number and date", type: "long" },
    { key: "expiresAt", label: "Accredited until", type: "date", optional: true },
  ],
  confirm: "Confirm",
  done: "Accreditation confirmed",
  action: (v: Record<string, string>) => save({ status: "VERIFIED", evidence: v.evidence, expiresAt: v.expiresAt || null }),
});

/** A dialog that asks for a few answers, or only for a yes, before doing something. */
export function useAsk() {
  const { toast } = useToast();
  const [question, setQuestion] = useState<Question | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = (next: Question) => {
    setValues(Object.fromEntries((next.fields ?? []).map((f) => [f.key, f.value ?? ""])));
    setError(null);
    setQuestion(next);
  };
  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!question) return;
    for (const f of question.fields ?? []) {
      const value = values[f.key].trim();
      if (!value && !f.optional && f.type !== "many") return setError(`Fill in "${f.label}".`);
      if (value && f.type === "money" && toKobo(value) === null) return setError(`"${f.label}" must be an amount in naira.`);
      if (value && f.type === "number" && !Number.isFinite(Number(value))) return setError(`"${f.label}" must be a number.`);
    }
    setBusy(true);
    setError(null);
    try {
      await question.action(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
      if (question.done) toast({ title: question.done });
      setQuestion(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const dialog = (
    <Dialog open={!!question} onOpenChange={(open) => !open && !busy && setQuestion(null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {question && (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <DialogHeader>
              <DialogTitle>{question.title}</DialogTitle>
              <DialogDescription asChild>
                <div>{question.description}</div>
              </DialogDescription>
            </DialogHeader>
            {(question.fields ?? []).map((f) => {
              const label = f.optional ? `${f.label} (optional)` : f.label;
              const value = values[f.key] ?? "";
              if (f.type === "choice") {
                return (
                  <Choice
                    key={f.key}
                    label={label}
                    value={value}
                    onChange={(v) => set(f.key, v)}
                    options={f.options ?? []}
                    blank={f.blank ?? (f.value ? undefined : "Choose")}
                  />
                );
              }
              if (f.type === "many") {
                const chosen = value ? value.split(",") : [];
                return (
                  <fieldset key={f.key} className="space-y-2">
                    <legend className="mb-2 text-sm font-medium">{f.label}</legend>
                    {f.options?.map(([v, text]) => (
                      <Tick
                        key={v}
                        label={text}
                        checked={chosen.includes(v)}
                        onChange={(on) => set(f.key, (on ? [...chosen, v] : chosen.filter((c) => c !== v)).join(","))}
                      />
                    ))}
                  </fieldset>
                );
              }
              return (
                <Text
                  key={f.key}
                  label={f.type === "money" ? `${label}, in naira` : label}
                  long={f.type === "long"}
                  type={f.type === "date" || f.type === "email" ? f.type : "text"}
                  inputMode={f.type === "money" ? "decimal" : f.type === "number" ? "numeric" : undefined}
                  hint={f.hint}
                  value={value}
                  onChange={(v) => set(f.key, v)}
                />
              );
            })}
            {error && <ErrorNote>{error}</ErrorNote>}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setQuestion(null)}>
                Close
              </Button>
              <Button type="submit" variant={question.danger ? "destructive" : "default"} disabled={busy}>
                {busy ? "Working…" : question.confirm}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
  return { ask, dialog };
}
