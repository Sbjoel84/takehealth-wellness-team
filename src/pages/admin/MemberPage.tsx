import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Empty, Loaded, Rows, Status, Text, Title } from "@/components/ecosystem/common";
import { MonthCalendar } from "@/components/fitdesk/MonthCalendar";
import { Achievements } from "@/components/fitdesk/Achievements";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useAuth } from "@/hooks/useAuth";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { dateText, put } from "@/services/ecosystem";
import type { MemberProfile, Session, Wellness } from "@/services/gym";

type Key = "firstName" | "lastName" | "phone" | "address" | "bloodType" | "emergencyContactName" | "emergencyContactPhone" | "heightCm" | "targetWeightKg" | "goal" | "allergies" | "afitProfileId";
const FIELDS: [Key, string, string?][] = [
  ["firstName", "First name"], ["lastName", "Last name"], ["phone", "Phone"], ["address", "Address"], ["bloodType", "Blood group"], ["emergencyContactName", "Emergency contact"],
  ["emergencyContactPhone", "Emergency phone"], ["heightCm", "Height (cm)", "number"], ["targetWeightKg", "Target weight (kg)", "number"],
  ["goal", "Fitness goal"], ["allergies", "Allergies"], ["afitProfileId", "AFit profile ID"],
];

const COACH: Key[] = ["targetWeightKg", "goal", "afitProfileId"];

function Details({ m, onSaved, only }: { m: MemberProfile; onSaved: () => void; only?: Key[] }) {
  const shown = only ? FIELDS.filter(([k]) => only.includes(k)) : FIELDS;
  const source: Record<string, unknown> = { ...m, ...m.fitness };
  const [form, setForm] = useState(() => Object.fromEntries(FIELDS.map(([k]) => [k, String(source[k] ?? "")])) as Record<Key, string>);
  const { busy, run } = useAction();
  const save = () => run(async () => {
    const body = Object.fromEntries(shown.map(([k, , type]) => [k, form[k].trim() === "" ? null : type ? Number(form[k]) : form[k].trim()]));
    await put(`/api/fitdesk/members/${m.id}/profile`, body);
    onSaved();
  }, "Profile saved");
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {shown.map(([k, label, type]) => <Text key={k} label={label} type={type} value={form[k]} onChange={(v) => setForm({ ...form, [k]: v })} />)}
      </div>
      <Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save changes"}</Button>
    </div>
  );
}

function History({ id }: { id: string }) {
  const sessions = useLoad<Session[]>(`/api/fitdesk/members/${id}/sessions`);
  const wellness = useLoad<Wellness[]>(`/api/fitdesk/members/${id}/wellness`);
  return (
    <div className="space-y-6">
      <Loaded state={sessions}>
        {(rows) => rows.length ? (
          <Rows head={["Date", "Session", "Coach", "Minutes", "Status"]}>
            {rows.map((s) => <tr key={s.id}><td>{dateText(s.day)} {s.startTime}</td><td>{s.title}</td><td>{s.trainer}</td><td>{s.durationMin}</td><td>{s.completed ? "Done" : "Planned"}</td></tr>)}
          </Rows>
        ) : <Empty title="No training sessions yet" />}
      </Loaded>
      <Loaded state={wellness}>
        {(rows) => rows.length ? (
          <Rows head={["Day", "Weight", "Body fat", "Resting HR", "Steps", "Calories"]}>
            {rows.map((w) => <tr key={w.id}><td>{dateText(w.day)}</td><td>{w.weightKg ?? "–"}</td><td>{w.bodyFatPercent ?? "–"}</td><td>{w.restingHr ?? "–"}</td><td>{w.steps ?? "–"}</td><td>{w.calories ?? "–"}</td></tr>)}
          </Rows>
        ) : <Empty title="The member has not logged any daily entries" />}
      </Loaded>
    </div>
  );
}

const MemberPage = () => {
  const { patientId = "" } = useParams();
  const { isAdmin } = useAuth();
  const { pages } = useStaffAccess();
  const training = isAdmin || pages.includes("workouts.view");
  const profile = useLoad<MemberProfile>(`/api/fitdesk/members/${patientId}/profile`);
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Loaded state={profile}>
        {(m) => (
          <>
            <Title title={`${m.firstName} ${m.lastName}`} subtitle={`${m.memberNumber ?? "No member number"} · joined ${dateText(m.createdAt)}`}
              action={<Button asChild variant="outline"><Link to="/admin/gym">All members</Link></Button>} />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Membership</p><Status value={m.membership.status} />{m.membership.expiresAt && <p className="mt-1 text-xs">{dateText(m.membership.expiresAt)}</p>}</CardContent></Card>
              {([["Days left", m.membership.remainingDays], ["Current streak", m.progress.streakDays], ["Days visited this month", m.progress.daysThisMonth]] as const).map(([k, v]) => (
                <Card key={k}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{k}</p><p className="text-2xl font-bold">{v}</p></CardContent></Card>
              ))}
            </div>
            <Tabs defaultValue="details">
              <TabsList className="flex-wrap"><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="attendance">Attendance</TabsTrigger>{training && <TabsTrigger value="training">Training</TabsTrigger>}<TabsTrigger value="badges">Achievements</TabsTrigger></TabsList>
              <TabsContent value="details"><Details key={m.id} m={m} onSaved={profile.reload} only={isAdmin || pages.includes("members.manage") ? undefined : COACH} /></TabsContent>
              <TabsContent value="attendance" className="max-w-md"><MonthCalendar path={`/api/fitdesk/members/${m.id}/calendar`} /></TabsContent>
              {training && <TabsContent value="training"><History id={m.id} /></TabsContent>}
              <TabsContent value="badges"><Achievements list={m.progress.achievements} /></TabsContent>
            </Tabs>
          </>
        )}
      </Loaded>
    </div>
  );
};

export default MemberPage;
