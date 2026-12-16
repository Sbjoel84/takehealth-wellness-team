import { lazy, Suspense, useMemo, useState } from "react";
import { LocateFixed, Plus, Trash2 } from "lucide-react";
import { Choice, Loading, Note, Text, Tick } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { DAYS, patch, STATES, type DirectoryMeta, type FacilityRecord, type OpenPeriod } from "@/services/ecosystem";

const MapView = lazy(() => import("@/components/ecosystem/MapView"));
const OWNERSHIP = ["Private", "Partnership", "Public or government", "Faith-based", "Non-profit", "Military or police"];

type Draft = Partial<FacilityRecord>;
interface FormProps {
  base: string;
  facility: FacilityRecord;
  disabled: boolean;
  onSaved: () => Promise<unknown>;
}

/** Edits held until saved. Only what changed is sent. */
function useDraft({ base, facility, onSaved }: FormProps) {
  const [draft, setDraft] = useState<Draft>({});
  const { busy, run } = useAction();
  const save = (changes: Draft = draft, done = "Saved") =>
    run(async () => {
      await patch(base, changes);
      await onSaved();
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !(k in changes))));
    }, done);
  return { value: { ...facility, ...draft }, set: (changes: Draft) => setDraft((d) => ({ ...d, ...changes })), save, busy, changed: Object.keys(draft).length > 0 };
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card>
    <CardHeader className="pb-4">
      <CardTitle className="text-lg">{title}</CardTitle>
    </CardHeader>
    <CardContent className="grid gap-4 sm:grid-cols-2">{children}</CardContent>
  </Card>
);
const Wide = ({ children }: { children: React.ReactNode }) => <div className="space-y-3 sm:col-span-2">{children}</div>;

const SaveBar = ({ busy, changed, onSave }: { busy: boolean; changed: boolean; onSave: () => void }) => (
  <div className="sticky bottom-0 z-10 flex items-center gap-4 border-t bg-background/95 py-3">
    <Button disabled={busy || !changed} onClick={onSave}>
      {busy ? "Saving…" : "Save"}
    </Button>
    {changed && <span className="text-sm text-muted-foreground">You have changes that aren't saved.</span>}
  </div>
);

/** What TakeHealth verifies. Fixed once the application is sent. */
export const DetailsForm = (props: FormProps) => {
  const { facility, disabled } = props;
  const { value: f, set, save, busy, changed } = useDraft(props);
  const meta = useLoad<DirectoryMeta>("/api/directory/meta");
  const { toast } = useToast();
  const category = meta.data?.categories.find((c) => c.code === f.categoryCode);
  const points = useMemo(() => (f.lat != null && f.lng != null ? [{ id: "here", name: f.name, lat: f.lat, lng: f.lng }] : []), [f.lat, f.lng, f.name]);
  const text = (key: keyof FacilityRecord, label: string, more: object = {}) => (
    <Text label={label} value={f[key] as string | null} disabled={disabled} onChange={(v) => set({ [key]: v })} {...more} />
  );
  const questions = facility.checklist.filter((i) => i.kind === "FIELD");
  return (
    <div className="space-y-6">
      {disabled && <Note>TakeHealth checks these details, so they are fixed once sent. Contact the team to correct one.</Note>}
      <Section title="Registration">
        {text("name", "Facility name")}
        {text("registrationNumber", "Business registration number (CAC)")}
        {/* Saved straight away: the questions and documents below depend on them. */}
        <Choice
          label="Category"
          value={f.categoryCode}
          disabled={disabled || busy}
          blank="Choose"
          options={(meta.data?.categories ?? []).map((c) => [c.code, c.name])}
          onChange={(categoryCode) => save({ categoryCode: categoryCode || null, type: null }, "Saved. Your document list may have changed.")}
        />
        <Choice label="Type" value={f.type} disabled={disabled || !category} blank="Choose" options={category?.types ?? []} onChange={(type) => set({ type })} />
      </Section>
      <Section title="Owner and contact person">
        <Choice label="Ownership" value={f.ownershipType} disabled={disabled} blank="Choose" options={OWNERSHIP} onChange={(ownershipType) => set({ ownershipType })} />
        {text("ownerName", "Owner's name")}
        {text("contactName", "Contact person")}
        {text("contactRole", "Contact person's role")}
        {text("contactPhone", "Contact person's phone", { type: "tel" })}
        {text("contactEmail", "Contact person's email", { type: "email" })}
      </Section>
      <Section title="Location">
        <Wide>{text("address", "Street address")}</Wide>
        <Choice
          label="State"
          value={f.state}
          disabled={disabled || busy}
          blank="Choose"
          options={STATES}
          onChange={(state) => save({ state: state || null }, "Saved. Your document list may have changed.")}
        />
        {text("lga", "Local government area")}
        {text("city", "City or town")}
        <Wide>
          <p className="text-sm font-medium">Place on the map</p>
          <p className="text-sm text-muted-foreground">
            {disabled ? "" : "Click the map where your entrance is. "}
            {f.lat != null && f.lng != null ? `Chosen: ${f.lat.toFixed(5)}, ${f.lng.toFixed(5)}` : "Not chosen yet."}
          </p>
          <Suspense fallback={<Loading />}>
            <MapView points={points} onPick={(lat, lng) => !disabled && set({ lat, lng })} className="h-72" />
          </Suspense>
          {!disabled && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                navigator.geolocation?.getCurrentPosition(
                  ({ coords }) => set({ lat: coords.latitude, lng: coords.longitude }),
                  () => toast({ title: "We couldn't get your location", description: "Click the map instead." }),
                )
              }
            >
              <LocateFixed className="mr-2 h-4 w-4" />
              I'm at the facility now
            </Button>
          )}
        </Wide>
      </Section>
      {questions.length > 0 && (
        <Section title="More about your facility">
          {questions.map((q) => (
            <Text
              key={q.key}
              label={q.required ? q.label : `${q.label} (optional)`}
              hint={q.help ?? undefined}
              disabled={disabled}
              value={f.answers[q.key]}
              onChange={(v) => set({ answers: { ...f.answers, [q.key]: v } })}
            />
          ))}
        </Section>
      )}
      <Section title="Insurance accreditation you already have">
        <Wide>
          <p className="text-sm text-muted-foreground">Nothing here is shown to the public until the insurer or TakeHealth has checked it.</p>
          {f.insuranceClaims.map((c, i) => {
            const change = (next: Partial<typeof c>) => set({ insuranceClaims: f.insuranceClaims.map((x, j) => (j === i ? { ...x, ...next } : x)) });
            return (
              <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <Text label="Insurer or HMO" disabled={disabled} value={c.organisation} onChange={(organisation) => change({ organisation })} />
                <Text label="Accreditation number" disabled={disabled} value={c.number} onChange={(number) => change({ number })} />
                {!disabled && (
                  <Button size="icon" variant="outline" aria-label="Remove" onClick={() => set({ insuranceClaims: f.insuranceClaims.filter((_, j) => j !== i) })}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            );
          })}
          {!disabled && (
            <Button size="sm" variant="outline" onClick={() => set({ insuranceClaims: [...f.insuranceClaims, { organisation: "", number: "" }] })}>
              <Plus className="mr-2 h-4 w-4" />
              Add an insurer
            </Button>
          )}
        </Wide>
      </Section>
      {!disabled && <SaveBar busy={busy} changed={changed} onSave={() => save()} />}
    </div>
  );
};

/** What the public sees and how booking works. Can change at any time. */
export const ListingForm = (props: FormProps) => {
  const { disabled } = props;
  const { value: f, set, save, busy, changed } = useDraft(props);
  return (
    <div className="space-y-6">
      <Section title="Public details">
        <Wide>
          <Text label="About your facility" long disabled={disabled} value={f.description} onChange={(description) => set({ description })} />
        </Wide>
        <Text label="Facility phone" type="tel" disabled={disabled} value={f.phone} onChange={(phone) => set({ phone })} />
        <Text label="Facility email" type="email" disabled={disabled} value={f.email} onChange={(email) => set({ email })} />
        <Text label="Website" type="url" placeholder="https://" disabled={disabled} value={f.website} onChange={(website) => set({ website })} />
      </Section>
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-lg">Opening hours</CardTitle>
        </CardHeader>
        <CardContent>
          <HoursEditor hours={f.hours} disabled={disabled} onChange={(hours) => set({ hours })} />
        </CardContent>
      </Card>
      <Section title="Booking">
        <Text
          label="Minutes between start times"
          type="number"
          min={5}
          max={480}
          disabled={disabled}
          value={String(f.slotMinutes)}
          onChange={(v) => set({ slotMinutes: Number(v) })}
        />
        <Text
          label="Clients you can see at once"
          type="number"
          min={1}
          max={200}
          disabled={disabled}
          value={String(f.slotCapacity)}
          onChange={(v) => set({ slotCapacity: Number(v) })}
        />
        <Wide>
          <Tick label="Clients may pay us at the visit" disabled={disabled} checked={f.acceptsDirect} onChange={(acceptsDirect) => set({ acceptsDirect })} />
          <Tick
            label="Clients may pay online through TakeHealth, which takes its commission and settles the rest to our bank account"
            disabled={disabled}
            checked={f.acceptsPlatform}
            onChange={(acceptsPlatform) => set({ acceptsPlatform })}
          />
        </Wide>
      </Section>
      {!disabled && <SaveBar busy={busy} changed={changed} onSave={() => save()} />}
    </div>
  );
};

const HoursEditor = ({ hours, disabled, onChange }: { hours: OpenPeriod[]; disabled: boolean; onChange: (hours: OpenPeriod[]) => void }) => {
  const monday = hours.filter((h) => h.day === 1);
  const time = "h-10 rounded-md border border-input bg-background px-2 text-sm";
  return (
    <div className="space-y-3">
      {[1, 2, 3, 4, 5, 6, 0].map((day) => {
        const periods = hours.map((h, i) => ({ ...h, i })).filter((h) => h.day === day);
        return (
          <div key={day} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="w-24 font-medium">{DAYS[day]}</span>
            {!periods.length && <span className="text-muted-foreground">Closed</span>}
            {periods.map((p) => {
              const change = (next: Partial<OpenPeriod>) => onChange(hours.map((h, i) => (i === p.i ? { ...h, ...next } : h)));
              return (
                <span key={p.i} className="flex items-center gap-2">
                  {p.open === "00:00" && p.close === "24:00" ? (
                    "24 hours"
                  ) : (
                    <>
                      <input type="time" className={time} aria-label={`${DAYS[day]} opens`} disabled={disabled} value={p.open} onChange={(e) => change({ open: e.target.value })} />
                      to
                      <input
                        type="time"
                        className={time}
                        aria-label={`${DAYS[day]} closes`}
                        disabled={disabled}
                        value={p.close === "24:00" ? "23:59" : p.close}
                        onChange={(e) => change({ close: e.target.value })}
                      />
                    </>
                  )}
                  {!disabled && (
                    <Button size="icon" variant="ghost" aria-label={`Remove these hours on ${DAYS[day]}`} onClick={() => onChange(hours.filter((_, i) => i !== p.i))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </span>
              );
            })}
            {!disabled && (
              <>
                <Button size="sm" variant="outline" onClick={() => onChange([...hours, { day, open: periods.length ? "14:00" : "08:00", close: periods.length ? "18:00" : "17:00" }])}>
                  Add hours
                </Button>
                {!periods.length && (
                  <Button size="sm" variant="outline" onClick={() => onChange([...hours, { day, open: "00:00", close: "24:00" }])}>
                    24 hours
                  </Button>
                )}
              </>
            )}
          </div>
        );
      })}
      {!disabled && monday.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => onChange([...hours.filter((h) => h.day === 0 || h.day === 6), ...[1, 2, 3, 4, 5].flatMap((day) => monday.map((h) => ({ ...h, day })))])}
        >
          Copy Monday to every weekday
        </Button>
      )}
    </div>
  );
};
