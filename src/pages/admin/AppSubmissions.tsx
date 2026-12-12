import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, ApiError } from "@/services/api";
import {
  appSubmissionService,
  type AppSubmission,
  type SubmissionKind,
  type SubmissionPage,
  type SubmissionStatus,
} from "@/services/appSubmissionService";

const KINDS: Record<SubmissionKind, string> = {
  APPOINTMENT_REQUEST: "Visit requests",
  ASSESSMENT: "Health assessments",
  PROFILE: "Profiles",
  READING: "Readings",
  SUMMARY_SHARE: "Visit summaries",
  DELETION_REQUEST: "Deletion requests",
};

const STATUSES: Record<SubmissionStatus, { label: string; className: string }> = {
  NEW: { label: "Needs review", className: "bg-yellow-100 text-yellow-800 hover:bg-yellow-100" },
  REVIEWED: { label: "Reviewed", className: "bg-blue-100 text-blue-800 hover:bg-blue-100" },
  CONFIRMED: { label: "Confirmed", className: "bg-green-100 text-green-800 hover:bg-green-100" },
  DECLINED: { label: "Declined", className: "bg-red-100 text-red-800 hover:bg-red-100" },
};

const READINGS: Record<string, string> = {
  blood_pressure: "Blood pressure",
  heart_rate: "Heart rate",
  temperature: "Temperature",
  weight: "Weight",
  height: "Height",
  spo2: "Blood oxygen",
  body_fat: "Body fat",
  muscle_mass: "Muscle mass",
};

const readingText = (r: { value: number; value2?: number; unit: string }) =>
  `${r.value}${r.value2 != null ? `/${r.value2}` : ""} ${r.unit}`;

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const words = (value: string) => {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** One line that tells an admin what the item says without opening it. */
function headline(s: AppSubmission): string {
  switch (s.kind) {
    case "APPOINTMENT_REQUEST":
      return s.data.cancelled
        ? `Cancelled: ${s.data.reason}`
        : `${s.data.reason}, ${s.data.preferredDate} at ${s.data.preferredTime}`;
    case "ASSESSMENT":
      return `${s.data.answers.concern}, severity ${s.data.answers.severity} of 10`;
    case "READING":
      return `${READINGS[s.data.type] ?? s.data.type}: ${readingText(s.data)}`;
    case "SUMMARY_SHARE":
      return `Summary for a visit to ${s.data.facilityName}`;
    case "PROFILE":
      return "Personal and medical details";
    case "DELETION_REQUEST":
      return "Asked for their account and data to be deleted";
  }
}

function Facts({ rows }: { rows: [string, string | undefined | null][] }) {
  return (
    <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="whitespace-pre-line break-words font-medium">{value || "Not given"}</dd>
        </div>
      ))}
    </dl>
  );
}

function Details({ submission: s }: { submission: AppSubmission }) {
  switch (s.kind) {
    case "APPOINTMENT_REQUEST":
      return (
        <Facts
          rows={[
            ["Reason", s.data.reason],
            ["Preferred time", `${s.data.preferredDate} at ${s.data.preferredTime}`],
            [
              // The app marks requests for TakeHealth's own services with this prefix.
              s.data.facilityId.startsWith("service-")
                ? "TakeHealth service"
                : "Facility chosen in the app (sample listing)",
              s.data.facilityName,
            ],
            ["Note", s.data.note],
          ]}
        />
      );
    case "ASSESSMENT":
      return (
        <Facts
          rows={[
            ["Concern", s.data.answers.concern],
            ["Started", s.data.answers.startedWhen],
            ["Severity", `${s.data.answers.severity} of 10`],
            ["Suggested specialty", s.data.need.specialty],
            ...s.data.questions.map((q): [string, string] => [q.question, q.answer]),
            ["Their notes", s.data.answers.relevantHistory],
          ]}
        />
      );
    case "READING":
      return (
        <Facts
          rows={[
            [READINGS[s.data.type] ?? s.data.type, readingText(s.data)],
            ["Taken", dateTime(s.data.recordedAt)],
            ["How it was recorded", words(s.data.source)],
          ]}
        />
      );
    case "SUMMARY_SHARE":
      return (
        <div className="space-y-4 text-sm">
          {s.data.sections.map((section) => (
            <div key={section.title}>
              <p className="font-medium">{section.title}</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {section.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
          {s.data.notes ? <Facts rows={[["Their notes", s.data.notes]]} /> : null}
        </div>
      );
    case "PROFILE": {
      const { profile: p, medical: m } = s.data;
      const list = (items: (typeof m)["allergies"]) =>
        items
          .map((i) => `${i.label}${i.detail ? ` (${i.detail})` : ""}${i.status === "unknown" ? ", to confirm" : ""}`)
          .join("\n");
      return (
        <Facts
          rows={[
            ["Full name", p.fullName],
            ["Phone", p.phone],
            ["Contact email", p.email],
            ["Date of birth", p.dateOfBirth],
            ["Gender", words(p.gender)],
            ["Area", p.area],
            ["Language", p.preferredLanguage],
            ["Emergency contact", [p.emergencyContactName, p.emergencyContactPhone].filter(Boolean).join(", ")],
            ["Allergies", list(m.allergies)],
            ["Current medicines", list(m.medications)],
            ["Conditions", list(m.conditions)],
            ["Medical history", list(m.history)],
            ["Past procedures", list(m.procedures)],
            ["Family history", list(m.familyHistory)],
            ["Accessibility needs", p.preferences.accessibilityNeeds],
            ["Consultation", words(p.preferences.consultationMethod)],
            ["Best times", p.preferences.appointmentTimes],
            ["Budget", p.preferences.budget],
            ["Insurance", p.preferences.insurance],
            ["Agrees to research use", s.data.consents.allowResearchUse ? "Yes" : "No"],
          ]}
        />
      );
    }
    case "DELETION_REQUEST":
      return (
        <p className="text-sm">
          This person asked in the app for their account to be deleted. Nothing has been deleted yet. Check what you
          must keep by law, remove the rest, then mark this as reviewed.
        </p>
      );
  }
}

/** "2026-12-20" and "2:00 PM" as a datetime-local value. */
function preferredSlot(date: string, time: string): string {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time);
  if (!m) return "";
  const hour = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  return `${date}T${String(hour).padStart(2, "0")}:${m[2]}`;
}

function ReviewDialog({
  submission: s,
  onClose,
  onDone,
}: {
  submission: AppSubmission;
  onClose: () => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const openRequest = s.kind === "APPOINTMENT_REQUEST" && !s.data.cancelled;
  const approved = !!s.user.patient;

  const [notes, setNotes] = useState(s.adminNotes ?? "");
  const [message, setMessage] = useState(s.clientMessage ?? "");
  const [providers, setProviders] = useState<{ id: string; name: string; type: string }[]>([]);
  const [providerId, setProviderId] = useState("");
  const [slot, setSlot] = useState(
    s.kind === "APPOINTMENT_REQUEST" ? preferredSlot(s.data.preferredDate, s.data.preferredTime) : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!openRequest) return;
    apiRequest<{ data: typeof providers }>("/api/health-service-providers?status=ACTIVE&limit=100")
      .then((res) => setProviders(res.data))
      .catch(() => setError("Couldn't load your providers. Close this and try again."));
  }, [openRequest]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      toast({ title: done });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{headline(s)}</DialogTitle>
          <DialogDescription>
            {s.user.name} ({s.user.email}), recorded {dateTime(s.capturedAt)}
          </DialogDescription>
        </DialogHeader>

        {s.urgent && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>Their answers suggest they should be seen soon.</AlertDescription>
          </Alert>
        )}
        {!approved && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              This person isn't an approved client yet.{" "}
              <Link to="/admin/onboarding" className="font-medium underline">
                Review their registration
              </Link>{" "}
              before booking a visit or updating their client record.
            </AlertDescription>
          </Alert>
        )}

        <Details submission={s} />

        <div className="space-y-4 border-t pt-4">
          {openRequest && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="provider">Provider</Label>
                <Select value={providerId} onValueChange={setProviderId}>
                  <SelectTrigger id="provider">
                    <SelectValue placeholder="Choose a provider" />
                  </SelectTrigger>
                  <SelectContent>
                    {providers.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} ({p.type.toLowerCase()})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="slot">Date and time</Label>
                <Input id="slot" type="datetime-local" value={slot} onChange={(e) => setSlot(e.target.value)} />
              </div>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="message">
              {openRequest ? "Message to the client (needed to decline)" : "Message to the client (optional)"}
            </Label>
            <Textarea
              id="message"
              placeholder="They see this in the app"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="notes">Internal notes (optional)</Label>
            <Textarea
              id="notes"
              placeholder="Only admins see this"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {openRequest ? (
            <>
              <Button
                variant="outline"
                disabled={busy || !message.trim()}
                onClick={() =>
                  run(() => appSubmissionService.decline(s.id, { notes, message }), "Request declined")
                }
              >
                Decline
              </Button>
              <Button
                disabled={busy || !approved || !providerId || !slot}
                onClick={() =>
                  run(
                    () =>
                      appSubmissionService.confirm(s.id, {
                        notes,
                        providerId,
                        scheduledAt: new Date(slot).toISOString(),
                      }),
                    "Visit confirmed and added to Appointments",
                  )
                }
              >
                Confirm visit
              </Button>
            </>
          ) : (
            <>
              <Button
                variant={s.kind === "PROFILE" ? "outline" : "default"}
                disabled={busy}
                onClick={() =>
                  run(() => appSubmissionService.review(s.id, { notes, message }), "Marked as reviewed")
                }
              >
                Mark as reviewed
              </Button>
              {s.kind === "PROFILE" && (
                <Button
                  disabled={busy || !approved}
                  onClick={() =>
                    run(() => appSubmissionService.applyProfile(s.id, { notes }), "Client record updated")
                  }
                >
                  Update client record
                </Button>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const AppSubmissions = () => {
  const [result, setResult] = useState<SubmissionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({ page: 1, status: "NEW", kind: "", search: "" });
  const [searchText, setSearchText] = useState("");
  const [selected, setSelected] = useState<AppSubmission | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await appSubmissionService.list(filters));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load the app inbox.");
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    load();
  }, [load]);

  const filter = (changes: Partial<typeof filters>) => setFilters((f) => ({ ...f, page: 1, ...changes }));
  const items = result?.data ?? [];
  const totalPages = result?.meta.totalPages ?? 1;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-bold lg:text-3xl">App inbox</h1>
          <p className="mt-1 text-muted-foreground">Everything clients record in the TakeHealth mobile app.</p>
        </div>
        <Button variant="outline" size="icon" aria-label="Refresh" onClick={load} disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!!result?.urgentWaiting && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            {result.urgentWaiting === 1
              ? "1 urgent health assessment needs review."
              : `${result.urgentWaiting} urgent health assessments need review.`}
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={filters.kind ? "outline" : "default"} onClick={() => filter({ kind: "" })}>
          All
        </Button>
        {(Object.entries(KINDS) as [SubmissionKind, string][]).map(([kind, label]) => (
          <Button
            key={kind}
            size="sm"
            variant={filters.kind === kind ? "default" : "outline"}
            onClick={() => filter({ kind })}
          >
            {label}
            {result?.waiting[kind] ? (
              <Badge variant="secondary" className="ml-2">
                {result.waiting[kind]}
              </Badge>
            ) : null}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader className="gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <CardTitle>{filters.kind ? KINDS[filters.kind as SubmissionKind] : "All items"}</CardTitle>
            <CardDescription>
              {loading && !result ? "Loading…" : `${result?.meta.total ?? 0} found, urgent first`}
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                filter({ search: searchText.trim() });
              }}
            >
              <Input
                aria-label="Search by client name or email"
                placeholder="Client name or email"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>
            <Select
              value={filters.status || "all"}
              onValueChange={(v) => filter({ status: v === "all" ? "" : v })}
            >
              <SelectTrigger className="sm:w-44" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                {Object.entries(STATUSES).map(([value, { label }]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {loading && !result ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">
              {filters.status === "NEW" && !filters.search ? "Nothing is waiting for review." : "Nothing matches."}
            </p>
          ) : (
            <ul className="space-y-3">
              {items.map((s) => (
                <li
                  key={s.id}
                  className={`flex flex-col justify-between gap-3 rounded-lg border p-4 md:flex-row md:items-center ${
                    s.urgent && s.status === "NEW" ? "border-red-300 bg-red-50" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium">{headline(s)}</p>
                    <p className="break-words text-sm text-muted-foreground">
                      {s.user.name} ({s.user.email}), {dateTime(s.capturedAt)}
                    </p>
                  </div>
                  <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
                    {s.urgent && <Badge variant="destructive">Urgent</Badge>}
                    <Badge className={STATUSES[s.status].className}>{STATUSES[s.status].label}</Badge>
                    <Button variant="outline" size="sm" onClick={() => setSelected(s)}>
                      {s.status === "NEW" ? "Review" : "View"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={filters.page <= 1 || loading}
                onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
              >
                Previous
              </Button>
              Page {filters.page} of {totalPages}
              <Button
                variant="outline"
                size="sm"
                disabled={filters.page >= totalPages || loading}
                onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
              >
                Next
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {selected && (
        <ReviewDialog
          key={selected.id}
          submission={selected}
          onClose={() => setSelected(null)}
          onDone={() => {
            setSelected(null);
            load();
          }}
        />
      )}
    </div>
  );
};

export default AppSubmissions;
