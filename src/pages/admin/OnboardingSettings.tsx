import { useState } from "react";
import { Plus } from "lucide-react";
import { Loaded, Note, Rows, Text, Title } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAsk } from "@/hooks/useAsk";
import { useAuth } from "@/hooks/useAuth";
import { useAction, useLoad } from "@/hooks/useLoad";
import { patch, post, put, STATES, words, type Agreement, type Category, type DirectoryMeta } from "@/services/ecosystem";

interface Settings {
  agreement: Agreement | null;
  booking: { paymentHoldMinutes: number; maxDaysAhead: number };
  licenceReminders: { daysBefore: number[] };
}

const OnboardingSettings = () => {
  const { user } = useAuth();
  const canChange = user?.role === "ADMIN";
  const settings = useLoad<Settings>("/api/admin/settings");
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Facility rules" subtitle="What applicants agree to, what they must send, and how booking works." />
      {!canChange && <Note>Only a full administrator can change these.</Note>}
      <Tabs defaultValue="agreement">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="agreement">Agreement</TabsTrigger>
          <TabsTrigger value="requirements">Documents and questions</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="booking">Booking and reminders</TabsTrigger>
        </TabsList>
        <TabsContent value="agreement" className="pt-4">
          <Loaded state={settings}>{(s) => <AgreementForm current={s.agreement} canChange={canChange} reload={settings.reload} />}</Loaded>
        </TabsContent>
        <TabsContent value="requirements" className="pt-4">
          <Requirements canChange={canChange} />
        </TabsContent>
        <TabsContent value="categories" className="pt-4">
          <Categories canChange={canChange} />
        </TabsContent>
        <TabsContent value="booking" className="pt-4">
          <Loaded state={settings}>{(s) => <BookingForm settings={s} canChange={canChange} reload={settings.reload} />}</Loaded>
        </TabsContent>
      </Tabs>
    </div>
  );
};

const AgreementForm = ({ current, canChange, reload }: { current: Agreement | null; canChange: boolean; reload: () => Promise<void> }) => {
  const [form, setForm] = useState<Agreement>(current ?? { version: "", providerAgreement: "", serviceLevelAgreement: "" });
  const { busy, run } = useAction();
  return (
    <div className="max-w-3xl space-y-4">
      {!current && <Note>No agreement is published, so nobody can send an application yet. Paste the wording your lawyers approved.</Note>}
      <Text label="Version" hint="Give new wording a new version. Earlier versions stay in the audit log." disabled={!canChange} value={form.version} onChange={(version) => setForm({ ...form, version })} />
      <Text label="Provider agreement" long disabled={!canChange} value={form.providerAgreement} onChange={(providerAgreement) => setForm({ ...form, providerAgreement })} />
      <Text
        label="Service level agreement"
        long
        disabled={!canChange}
        value={form.serviceLevelAgreement}
        onChange={(serviceLevelAgreement) => setForm({ ...form, serviceLevelAgreement })}
      />
      {canChange && (
        <Button
          disabled={busy || !Object.values(form).every((v) => v.trim())}
          onClick={() =>
            run(async () => {
              await put("/api/admin/settings/agreement", form);
              await reload();
            }, "Agreement published")
          }
        >
          Publish
        </Button>
      )}
    </div>
  );
};

interface Requirement {
  id: string;
  subject: string;
  kind: string;
  key: string;
  label: string;
  help: string | null;
  categoryCode: string | null;
  state: string | null;
  required: boolean;
  active: boolean;
}
const SUBJECTS: [string, string][] = [
  ["FACILITY", "Facilities"],
  ["HMO", "HMOs"],
  ["INSURER", "Insurers"],
  ["MERCHANT", "Merchants"],
];
const REQUIREMENT_KINDS: [string, string][] = [
  ["DOCUMENT", "Document"],
  ["LICENCE", "Licence, with number and expiry date"],
  ["FIELD", "Question"],
];
const YES_NO: [string, string][] = [
  ["yes", "Yes"],
  ["no", "No"],
];

const Requirements = ({ canChange }: { canChange: boolean }) => {
  const list = useLoad<{ data: Requirement[] }>("/api/admin/requirements");
  const meta = useLoad<DirectoryMeta>("/api/directory/meta");
  const { ask, dialog } = useAsk();
  const categories: [string, string][] = (meta.data?.categories ?? []).map((c) => [c.code, c.name]);
  const edit = (r?: Requirement) =>
    ask({
      title: r ? "Change requirement" : "Add a requirement",
      description: "A rule for one state or category replaces the general rule with the same key.",
      fields: [
        { key: "subject", label: "Asked of", type: "choice", options: SUBJECTS, value: r?.subject ?? "FACILITY" },
        { key: "kind", label: "Kind", type: "choice", options: REQUIREMENT_KINDS, value: r?.kind ?? "DOCUMENT" },
        { key: "key", label: "Key", hint: "Lower-case letters, numbers and _, for example fire_certificate", value: r?.key },
        { key: "label", label: "Name shown to applicants", value: r?.label },
        { key: "help", label: "Help text", type: "long", optional: true, value: r?.help ?? "" },
        { key: "categoryCode", label: "Only for category", type: "choice", optional: true, blank: "Every category", options: categories, value: r?.categoryCode ?? "" },
        { key: "state", label: "Only for state", type: "choice", optional: true, blank: "Every state", options: STATES.map((s) => [s, s]), value: r?.state ?? "" },
        { key: "required", label: "Must be given", type: "choice", options: YES_NO, value: r?.required === false ? "no" : "yes" },
        { key: "active", label: "In use", type: "choice", options: YES_NO, value: r?.active === false ? "no" : "yes" },
      ],
      confirm: "Save",
      done: "Requirement saved",
      action: async (v) => {
        const body = { ...v, help: v.help || null, categoryCode: v.categoryCode || null, state: v.state || null, required: v.required === "yes", active: v.active === "yes" };
        await (r ? patch(`/api/admin/requirements/${r.id}`, body) : post("/api/admin/requirements", body));
        await list.reload();
      },
    });
  return (
    <Loaded state={list}>
      {({ data }) => (
        <div className="space-y-4">
          <Note>The starting list was drafted from common Nigerian practice. Have your compliance team confirm it before you approve anyone.</Note>
          {canChange && (
            <Button onClick={() => edit()}>
              <Plus className="mr-2 h-4 w-4" />
              Add
            </Button>
          )}
          <Rows head={["Asked for", "Of", "Where", "Required", ""]}>
            {data.map((r) => (
              <tr key={r.id} className={r.active ? "" : "opacity-60"}>
                <td>
                  <span className="font-medium">{r.label}</span>
                  <span className="block text-muted-foreground">
                    {words(r.kind)}
                    {r.active ? "" : ", not in use"}
                  </span>
                </td>
                <td>{SUBJECTS.find(([k]) => k === r.subject)?.[1]}</td>
                <td>{[categories.find(([c]) => c === r.categoryCode)?.[1] ?? r.categoryCode, r.state].filter(Boolean).join(", ") || "Everywhere"}</td>
                <td>{r.required ? "Yes" : "No"}</td>
                <td className="text-right">
                  {canChange && (
                    <Button size="sm" variant="ghost" onClick={() => edit(r)}>
                      Change
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </Rows>
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

const Categories = ({ canChange }: { canChange: boolean }) => {
  const meta = useLoad<DirectoryMeta>("/api/directory/meta");
  const { ask, dialog } = useAsk();
  const edit = (c?: Category) =>
    ask({
      title: c ? `Change ${c.name}` : "Add a category",
      fields: [
        ...(c ? [] : [{ key: "code", label: "Code", hint: "Capital letters, numbers and _. It can't change later." }]),
        { key: "name", label: "Name", value: c?.name },
        {
          key: "group",
          label: "Group",
          type: "choice",
          value: c?.group ?? "HEALTHCARE",
          options: [
            ["HEALTHCARE", "Healthcare"],
            ["WELLNESS", "Wellness"],
          ],
        },
        { key: "types", label: "Types, one per line", type: "long", value: c?.types.join("\n") },
        { key: "active", label: "In use", type: "choice", options: YES_NO, value: "yes" },
      ],
      confirm: "Save",
      done: "Category saved",
      action: async (v) => {
        await put(`/api/admin/categories/${encodeURIComponent(c?.code ?? v.code)}`, {
          name: v.name,
          group: v.group,
          types: v.types.split("\n").map((t) => t.trim()).filter(Boolean),
          active: v.active === "yes",
        });
        await meta.reload();
      },
    });
  return (
    <Loaded state={meta}>
      {({ categories }) => (
        <div className="space-y-4">
          {canChange && (
            <Button onClick={() => edit()}>
              <Plus className="mr-2 h-4 w-4" />
              Add
            </Button>
          )}
          <Rows head={["Category", "Group", "Types", ""]}>
            {categories.map((c) => (
              <tr key={c.code}>
                <td className="font-medium">{c.name}</td>
                <td>{words(c.group)}</td>
                <td>{c.types.join(", ")}</td>
                <td className="text-right">
                  {canChange && (
                    <Button size="sm" variant="ghost" onClick={() => edit(c)}>
                      Change
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </Rows>
          {dialog}
        </div>
      )}
    </Loaded>
  );
};

const BookingForm = ({ settings, canChange, reload }: { settings: Settings; canChange: boolean; reload: () => Promise<void> }) => {
  const [hold, setHold] = useState(String(settings.booking.paymentHoldMinutes));
  const [ahead, setAhead] = useState(String(settings.booking.maxDaysAhead));
  const [days, setDays] = useState(settings.licenceReminders.daysBefore.join(", "));
  const { busy, run } = useAction();
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-lg">Booking and reminders</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Text label="Minutes an unpaid online booking keeps its time" inputMode="numeric" disabled={!canChange} value={hold} onChange={setHold} />
        <Text label="How many days ahead clients can book" inputMode="numeric" disabled={!canChange} value={ahead} onChange={setAhead} />
        <Text label="Days before a licence expires to send reminders" hint="Separate with commas, for example 60, 30, 7" disabled={!canChange} value={days} onChange={setDays} />
        {canChange && (
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await put("/api/admin/settings/booking", { paymentHoldMinutes: Number(hold), maxDaysAhead: Number(ahead) });
                await put("/api/admin/settings/licenceReminders", { daysBefore: days.split(",").map((d) => Number(d.trim())) });
                await reload();
              }, "Saved")
            }
          >
            Save
          </Button>
        )}
      </CardContent>
    </Card>
  );
};

export default OnboardingSettings;
