import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Empty, ErrorNote, Loaded, Note, Status, Text, Tick } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAsk } from "@/hooks/useAsk";
import { useAction, useLoad } from "@/hooks/useLoad";
import {
  dateText,
  dayKey,
  errorText,
  FILE_TYPES,
  MAX_FILE,
  openDocument,
  post,
  put,
  toBase64,
  type Agreement,
  type Application,
  type ChecklistItem,
} from "@/services/ecosystem";

/** Parts of an application that facilities, insurers and merchants share. `base` is its API path. */

const STATUS_TEXT: Record<string, string> = {
  DRAFT: "Your work is saved. Come back and finish it whenever you like.",
  SUBMITTED: "We have your application and will start checking it soon. Nothing to do for now.",
  UNDER_REVIEW: "The TakeHealth team is checking your details and documents.",
  INFO_REQUESTED: "We need something more from you. Make the changes below, then send it again.",
  REJECTED: "We couldn't approve this application. You can correct it and send it again.",
  SUSPENDED: "You are hidden from the public for now. Contact TakeHealth to put this right.",
};

export const StatusCard = ({ app }: { app: Application }) => (
  <Card>
    <CardContent className="space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Status value={app.status} />
        <span className="text-sm text-muted-foreground">Application {app.reference}</span>
      </div>
      <p className="text-sm">
        {app.status === "APPROVED"
          ? app.listed
            ? `Approved and public.${app.licenceValidUntil ? ` Your first licence to expire runs out on ${dateText(app.licenceValidUntil)}.` : ""}`
            : "Approved, but hidden because a licence has expired. Upload the renewed licence under Documents."
          : STATUS_TEXT[app.status]}
      </p>
      {app.reviewMessage && <Note>Message from TakeHealth: {app.reviewMessage}</Note>}
    </CardContent>
  </Card>
);

export const Documents = ({
  base,
  app,
  canChange,
  onChange,
}: {
  base: string;
  app: Application;
  canChange: boolean;
  onChange: () => Promise<unknown>;
}) => {
  const [item, setItem] = useState<ChecklistItem | null>(null);
  const { busy, run } = useAction();
  const locked = ["SUBMITTED", "UNDER_REVIEW"].includes(app.status);
  const items = app.checklist.filter((i) => i.kind !== "FIELD");
  if (!items.length) return <Empty title="No documents needed">Choose your category and state first. The list depends on them.</Empty>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Only you, the staff you allow and the TakeHealth team can open these files. PDF, JPG, PNG or WEBP, up to 5 MB each.
      </p>
      {locked && <Note>Documents can't change while your application is being checked.</Note>}
      {items.map((i) => (
        <Card key={i.key}>
          <CardContent className="flex flex-wrap items-start justify-between gap-4 p-5">
            <div className="min-w-0 space-y-1">
              <p className="font-medium">
                {i.label}
                {!i.required && <span className="font-normal text-muted-foreground"> (optional)</span>}
              </p>
              {i.help && <p className="text-sm text-muted-foreground">{i.help}</p>}
              {i.document && (
                <p className="text-sm text-muted-foreground">
                  {i.document.fileName}
                  {i.document.licenceNumber && `, no. ${i.document.licenceNumber}`}
                  {i.document.expiresAt && `, expires ${dateText(i.document.expiresAt)}`}
                </p>
              )}
              {i.document?.reviewNote && <p className="text-sm text-destructive">{i.document.reviewNote}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Status value={i.state} />
              {i.document && canChange && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => openDocument(`${base}/documents/${i.document!.id}`))}>
                  Open
                </Button>
              )}
              {canChange && !locked && (
                <Button size="sm" onClick={() => setItem(i)}>
                  <FileUp className="mr-2 h-4 w-4" />
                  {i.document ? "Replace" : "Upload"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
      {item && <UploadDialog base={base} item={item} onClose={() => setItem(null)} onDone={onChange} />}
    </div>
  );
};

const UploadDialog = ({
  base,
  item,
  onClose,
  onDone,
}: {
  base: string;
  item: ChecklistItem;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) => {
  const licence = item.kind === "LICENCE";
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState({ licenceNumber: item.document?.licenceNumber ?? "", issuer: item.document?.issuer ?? "", expiresAt: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async () => {
    if (!file) return setError("Choose a file.");
    if (file.size > MAX_FILE) return setError("That file is bigger than 5 MB.");
    if (!FILE_TYPES.includes(file.type) || !file.type) return setError("Choose a PDF, JPG, PNG or WEBP file.");
    setBusy(true);
    setError(null);
    try {
      await post(`${base}/documents`, {
        requirementKey: item.key,
        fileName: file.name,
        mimeType: file.type,
        data: await toBase64(file),
        ...Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim())),
      });
      await onDone();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item.label}</DialogTitle>
          <DialogDescription>{item.help ?? "Make sure every word can be read."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <input ref={input} type="file" accept={FILE_TYPES} className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <Button variant="outline" className="w-full truncate" onClick={() => input.current?.click()}>
            <FileUp className="mr-2 h-4 w-4 shrink-0" />
            {file?.name ?? "Choose a file"}
          </Button>
          <Text label={licence ? "Licence number" : "Document number (optional)"} value={form.licenceNumber} onChange={(licenceNumber) => setForm({ ...form, licenceNumber })} />
          <Text label="Issued by (optional)" value={form.issuer} onChange={(issuer) => setForm({ ...form, issuer })} />
          <Text
            label={licence ? "Expiry date" : "Expiry date (optional)"}
            type="date"
            min={dayKey()}
            value={form.expiresAt}
            onChange={(expiresAt) => setForm({ ...form, expiresAt })}
          />
          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
        <DialogFooter>
          <Button onClick={upload} disabled={busy}>
            {busy ? "Uploading…" : "Upload"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** What is still missing, then the agreement and the send button. */
export const Submit = ({ base, app, onChange }: { base: string; app: Application; onChange: () => Promise<unknown> }) => {
  const agreement = useLoad<{ agreement: Agreement | null }>("/api/directory/agreement");
  const [accepted, setAccepted] = useState(false);
  const { busy, run } = useAction();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Send your application</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {app.missing.length > 0 && (
          <div className="text-sm">
            <p className="font-medium">Still needed:</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {app.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        <Loaded state={agreement}>
          {({ agreement: a }) =>
            !a ? (
              <Note>TakeHealth hasn't published its provider agreement yet, so applications can't be sent. Your work is saved.</Note>
            ) : (
              <>
                {(
                  [
                    ["Provider agreement", a.providerAgreement],
                    ["Service level agreement", a.serviceLevelAgreement],
                  ] as const
                ).map(([title, text]) => (
                  <details key={title} className="rounded-lg border p-4">
                    <summary className="cursor-pointer text-sm font-medium">
                      {title}, version {a.version}
                    </summary>
                    <p className="mt-3 max-h-80 overflow-y-auto whitespace-pre-line text-sm">{text}</p>
                  </details>
                ))}
                <Tick
                  checked={accepted}
                  onChange={setAccepted}
                  label="I have read and accept both agreements, I may act for this organisation, and what I have written is true."
                />
                <Button
                  disabled={!accepted || busy || app.missing.length > 0}
                  onClick={() =>
                    run(async () => {
                      await post(`${base}/submit`, { agreementVersion: a.version, accepted: true });
                      await onChange();
                    }, "Application sent")
                  }
                >
                  {busy ? "Sending…" : "Send application"}
                </Button>
              </>
            )
          }
        </Loaded>
      </CardContent>
    </Card>
  );
};

export const Bank = ({ base, app, onChange }: { base: string; app: Application; onChange: () => Promise<unknown> }) => {
  const { ask, dialog } = useAsk();
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <p className="font-medium">Where we pay you</p>
          <p className="text-sm text-muted-foreground">
            {app.bankAccountNumber ? `${app.bankName}, ${app.bankAccountName}, ${app.bankAccountNumber}` : "No bank account yet"}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() =>
            ask({
              title: "Bank account for settlements",
              fields: [
                { key: "bankName", label: "Bank", value: app.bankName ?? "" },
                { key: "bankAccountName", label: "Account name", value: app.bankAccountName ?? "" },
                { key: "bankAccountNumber", label: "Account number, 10 digits" },
              ],
              confirm: "Save",
              done: "Bank account saved",
              action: async (v) => {
                await put(`${base}/bank`, v);
                await onChange();
              },
            })
          }
        >
          {app.bankAccountNumber ? "Change" : "Add"}
        </Button>
        {dialog}
      </CardContent>
    </Card>
  );
};
