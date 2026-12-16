import { Note, Rows, Status } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAsk } from "@/hooks/useAsk";
import { useAction } from "@/hooks/useLoad";
import { dateText, openDocument, post, whenText, words, type Application, type AuditEntry, type DocumentInfo } from "@/services/ecosystem";

/** The parts of a review that facilities, insurers and merchants share. */

export interface Reviewed extends Application {
  unverified: string[];
  documents: DocumentInfo[];
  history: AuditEntry[];
  adminNotes: string | null;
}

interface Step {
  action: string;
  label: string;
  from: string[];
  ask?: string;
  danger?: boolean;
  optional?: boolean;
}
const STEPS: Step[] = [
  { action: "START_REVIEW", label: "Start review", from: ["SUBMITTED"] },
  { action: "APPROVE", label: "Approve", from: ["SUBMITTED", "UNDER_REVIEW"], ask: "Message to the applicant", optional: true },
  { action: "REQUEST_INFO", label: "Ask for more", from: ["SUBMITTED", "UNDER_REVIEW"], ask: "What do they need to add or correct?" },
  { action: "REJECT", label: "Reject", from: ["SUBMITTED", "UNDER_REVIEW"], ask: "Reason, shown to the applicant", danger: true },
  { action: "SUSPEND", label: "Suspend", from: ["APPROVED"], ask: "Reason, shown to the applicant", danger: true },
  { action: "REACTIVATE", label: "Reactivate", from: ["SUSPENDED"], ask: "Message to the applicant", optional: true },
];

export const Decision = ({ base, app, reload }: { base: string; app: Reviewed; reload: () => Promise<unknown> }) => {
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const open = (s: Step) =>
    s.ask
      ? ask({
          title: `${s.label}: ${app.name}`,
          description:
            s.action === "SUSPEND"
              ? "It disappears from the website and app straight away and can't take new bookings."
              : s.action === "APPROVE"
                ? "It becomes public and is shown as verified by TakeHealth."
                : undefined,
          fields: [
            { key: "message", label: s.ask, type: "long", optional: s.optional },
            { key: "notes", label: "Notes for the TakeHealth team only", type: "long", optional: true, value: app.adminNotes ?? "" },
          ],
          confirm: s.label,
          danger: s.danger,
          done: "Decision saved",
          action: async ({ message, notes }) => {
            await post(`${base}/decision`, { action: s.action, message: message || undefined, notes });
            await reload();
          },
        })
      : run(async () => {
          await post(`${base}/decision`, { action: s.action });
          await reload();
        }, "Review started");
  const steps = STEPS.filter((s) => s.from.includes(app.status));
  const blocked = [...app.missing, ...app.unverified.filter((u) => !app.missing.includes(u))];
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <Status value={app.status} />
          <span className="text-sm text-muted-foreground">{app.reference}</span>
          <span className="text-sm">{app.listed ? "Public" : "Not public"}</span>
          {app.licenceValidUntil && <span className="text-sm">First licence expires {dateText(app.licenceValidUntil)}</span>}
        </div>
        {app.reviewMessage && <p className="text-sm">Last message: {app.reviewMessage}</p>}
        {app.adminNotes && <p className="whitespace-pre-line text-sm text-muted-foreground">Team notes: {app.adminNotes}</p>}
        {blocked.length > 0 && app.status !== "DRAFT" && <Note>Before approval, verify or collect: {blocked.join(", ")}.</Note>}
        <div className="flex flex-wrap gap-2">
          {steps.map((s) => (
            <Button
              key={s.action}
              variant={s.danger ? "destructive" : s.action === "APPROVE" || s.action === "REACTIVATE" ? "default" : "outline"}
              disabled={busy || ((s.action === "APPROVE" || s.action === "REACTIVATE") && blocked.length > 0)}
              onClick={() => open(s)}
            >
              {s.label}
            </Button>
          ))}
        </div>
        {dialog}
      </CardContent>
    </Card>
  );
};

export const DocumentReview = ({ app, reload }: { app: Reviewed; reload: () => Promise<unknown> }) => {
  const { ask, dialog } = useAsk();
  const { busy, run } = useAction();
  const review = (d: DocumentInfo, verify: boolean) =>
    ask({
      title: `${verify ? "Verify" : "Reject"}: ${d.label}`,
      description: verify ? "Check the name, number and dates against the issuer's own register." : "The applicant sees your reason and can upload another file.",
      fields: verify
        ? [
            { key: "expiresAt", label: "Expiry date on the document", type: "date", optional: true, value: d.expiresAt?.slice(0, 10) },
            { key: "note", label: "How you checked it", type: "long", optional: true },
          ]
        : [{ key: "note", label: "What is wrong", type: "long" }],
      confirm: verify ? "Verify" : "Reject",
      danger: !verify,
      done: verify ? "Document verified" : "Document rejected",
      action: async (v) => {
        await post(`/api/admin/documents/${d.id}`, {
          status: verify ? "VERIFIED" : "REJECTED",
          note: v.note || undefined,
          expiresAt: v.expiresAt || undefined,
        });
        await reload();
      },
    });
  const missing = app.checklist.filter((i) => i.kind !== "FIELD" && i.state === "MISSING");
  return (
    <div className="space-y-4">
      {missing.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Not uploaded: {missing.map((m) => `${m.label}${m.required ? "" : " (optional)"}`).join(", ")}
        </p>
      )}
      {app.documents.length > 0 && (
        <Rows head={["Document", "Number and issuer", "Expires", "Status", ""]}>
          {app.documents.map((d) => (
            <tr key={d.id} className={d.status === "REPLACED" ? "opacity-60" : ""}>
              <td>
                <span className="font-medium">{d.label}</span>
                <span className="block text-muted-foreground">
                  {d.fileName}, {dateText(d.createdAt)}
                </span>
                {d.reviewNote && <span className="block">{d.reviewNote}</span>}
              </td>
              <td>{[d.licenceNumber, d.issuer].filter(Boolean).join(", ") || "Not given"}</td>
              <td className="whitespace-nowrap">{d.expiresAt ? dateText(d.expiresAt) : "Not given"}</td>
              <td>
                <Status value={d.status} />
              </td>
              <td>
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => openDocument(`/api/admin/documents/${d.id}`))}>
                    Open
                  </Button>
                  {d.status !== "REPLACED" && d.status !== "VERIFIED" && (
                    <Button size="sm" onClick={() => review(d, true)}>
                      Verify
                    </Button>
                  )}
                  {d.status !== "REPLACED" && d.status !== "REJECTED" && (
                    <Button size="sm" variant="outline" onClick={() => review(d, false)}>
                      Reject
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Rows>
      )}
      {dialog}
    </div>
  );
};

const detailText = (detail: AuditEntry["detail"]) =>
  Object.entries(detail ?? {})
    .filter(([, v]) => v !== null && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
    .join(", ");

export const History = ({ entries }: { entries: AuditEntry[] }) => (
  <Rows head={["When", "Who", "What", "Detail"]}>
    {entries.map((e) => (
      <tr key={e.id}>
        <td className="whitespace-nowrap">{whenText(e.createdAt)}</td>
        <td>{e.actorName ?? "System"}</td>
        <td>{words(e.action)}</td>
        <td className="max-w-md break-words text-muted-foreground">
          <span className="line-clamp-3">{detailText(e.detail)}</span>
        </td>
      </tr>
    ))}
  </Rows>
);
