import { Link, useSearchParams } from "react-router-dom";
import { FileUp, QrCode, Scale, UserPlus } from "lucide-react";
import { SendReport } from "@/components/fitdesk/DeptReports";
import { RegisterMember } from "@/components/fitdesk/RegisterMember";
import { Kpi, PageHead, accent, panel, primary, secondary } from "@/components/fitdesk/ui";
import { useAuth } from "@/hooks/useAuth";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { today, type Board, type DeptReport, type Session } from "@/services/gym";
import { useState } from "react";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { Choice, Empty, ErrorNote, Loaded, Rows, Text } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sessions } from "@/components/fitdesk/Sessions";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { dateText, dayKey, errorText, patch, post, put, remove } from "@/services/ecosystem";
import { WEEKDAYS, staffApi, type Checkin, type Exercise, type MyClient, type Program, type Trainer, type TrainerReport } from "@/services/fitdesk";

const certText = (c: Trainer["certifications"]) => c.map((x) => [x.name, x.issuer, x.year].filter(Boolean).join(", ")).join("\n");
const parseCerts = (text: string) =>
  text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, issuer, year] = l.split(",").map((p) => p.trim());
    return { name, ...(issuer && { issuer }), ...(year && Number.isInteger(Number(year)) && { year: Number(year) }) };
  });

function ProfileDialog({ trainer, onClose, onSaved }: { trainer: Trainer | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [bio, setBio] = useState(trainer?.bio ?? "");
  const [spec, setSpec] = useState(trainer?.specializations.join(", ") ?? "");
  const [certs, setCerts] = useState(trainer ? certText(trainer.certifications) : "");
  const [coach, setCoach] = useState(() => ({
    title: trainer?.title ?? "", experienceYears: String(trainer?.experienceYears ?? ""), philosophy: trainer?.philosophy ?? "",
    studioLocation: trainer?.studioLocation ?? "", availableHours: trainer?.availableHours ?? "", languages: trainer?.languages.join(", ") ?? "",
  }));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await put(`/api/fitdesk/trainers/${trainer!.userId}/profile`, { bio: bio.trim(), specializations: spec.split(",").map((s) => s.trim()).filter(Boolean), certifications: parseCerts(certs), title: coach.title.trim(), philosophy: coach.philosophy.trim(), studioLocation: coach.studioLocation.trim(),
        availableHours: coach.availableHours.trim(), languages: coach.languages.split(",").map((s) => s.trim()).filter(Boolean),
        ...(coach.experienceYears.trim() && { experienceYears: Number(coach.experienceYears) }) });
      toast({ title: "Profile saved" }); onSaved(); onClose();
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <Dialog open={!!trainer} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{trainer?.name}</DialogTitle><DialogDescription>Shown to the trainer's clients in their portal.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Text label="Professional title" value={coach.title} onChange={(title) => setCoach({ ...coach, title })} />
            <Text label="Years of experience" inputMode="numeric" value={coach.experienceYears} onChange={(experienceYears) => setCoach({ ...coach, experienceYears })} />
            <Text label="Studio location" value={coach.studioLocation} onChange={(studioLocation) => setCoach({ ...coach, studioLocation })} />
            <Text label="Available hours" value={coach.availableHours} onChange={(availableHours) => setCoach({ ...coach, availableHours })} />
          </div>
          <Text label="Languages (separate with commas)" value={coach.languages} onChange={(languages) => setCoach({ ...coach, languages })} />
          <Text label="Coaching philosophy" long value={coach.philosophy} onChange={(philosophy) => setCoach({ ...coach, philosophy })} />
          <Text label="Biography" long value={bio} onChange={setBio} />
          <Text label="Specializations" value={spec} onChange={setSpec} hint="Separate with commas, e.g. Strength, Weight loss" />
          <Text label="Certifications" long value={certs} onChange={setCerts} hint="One per line: name, issuer, year" />
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button className="w-full" onClick={save}>Save profile</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TrainersTab() {
  const { toast } = useToast();
  const trainers = useLoad<Trainer[]>("/api/fitdesk/trainers");
  const report = useLoad<TrainerReport>("/api/fitdesk/trainers/report?days=30");
  const [editing, setEditing] = useState<Trainer | null>(null);
  const [member, setMember] = useState<PickedClient | null>(null);
  const [trainerId, setTrainerId] = useState("");
  const assign = async () => {
    if (!member || !trainerId) return;
    try { await post(`/api/fitdesk/members/${member.id}/trainer`, { trainerUserId: trainerId }); toast({ title: `${member.name} assigned` }); setMember(null); trainers.reload(); report.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <div className="space-y-6">
      <Loaded state={trainers}>
        {(list) => list.length ? (
          <Rows head={["Trainer", "Specializations", "Clients", ""]}>
            {list.map((t) => (
              <tr key={t.userId}>
                <td><div className="font-medium">{t.name}</div><div className="text-xs text-muted-foreground">{t.certifications.length} certification(s)</div></td>
                <td>{t.specializations.join(", ") || "–"}</td><td>{t.clients}</td>
                <td className="text-right"><Button size="sm" variant="outline" onClick={() => setEditing(t)}>Edit profile</Button></td>
              </tr>
            ))}
          </Rows>
        ) : <Empty title="No trainers yet">Give someone the trainer role with the staff access settings first.</Empty>}
      </Loaded>
      <div className="max-w-xl space-y-3 rounded-lg border p-4">
        <h3 className="font-semibold">Assign a trainer to a member</h3>
        <ClientPicker value={member} onChange={setMember} />
        <Choice label="Trainer" value={trainerId} blank="Choose a trainer" onChange={setTrainerId} options={(trainers.data ?? []).map((t) => [t.userId, t.name])} />
        <Button onClick={assign} disabled={!member || !trainerId}>Assign</Button>
      </div>
      {report.data && (
        <section className="space-y-2">
          <h3 className="font-serif text-lg font-bold">Performance, last {report.data.days} days</h3>
          <Rows head={["Trainer", "Clients", "Programs", "Sessions done", "Completion", "Client visits", "Check-ins", "Assessments"]}>
            {report.data.trainers.map((r) => (
              <tr key={r.userId}>
                <td className="font-medium">{r.name}</td><td>{r.clients}</td><td>{r.activePrograms}</td><td>{r.completedSessions} of {r.scheduledSessions}</td>
                <td>{r.completionPercent == null ? "–" : `${r.completionPercent}%`}</td><td>{r.clientVisits}</td><td>{r.checkins}</td><td>{r.assessmentsCompleted}</td>
              </tr>
            ))}
          </Rows>
        </section>
      )}
      {editing && <ProfileDialog key={editing.userId} trainer={editing} onClose={() => setEditing(null)} onSaved={trainers.reload} />}
    </div>
  );
}

interface Draft { exerciseId: string; dayOfWeek: string; sets: string; reps: string; restSeconds: string }
const blankRow = (): Draft => ({ exerciseId: "", dayOfWeek: "1", sets: "3", reps: "10", restSeconds: "60" });

function NewProgram({ patientId, exercises, onDone }: { patientId: string; exercises: Exercise[]; onDone: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [startsOn, setStartsOn] = useState(dayKey());
  const [rows, setRows] = useState<Draft[]>([blankRow()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setRow = (i: number, patchRow: Partial<Draft>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patchRow } : r)));
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await post(`/api/fitdesk/members/${patientId}/programs`, {
        name: name.trim(), goal: goal.trim() || undefined, startsOn,
        items: rows.map((r) => ({ exerciseId: r.exerciseId, dayOfWeek: Number(r.dayOfWeek), sets: Number(r.sets), reps: r.reps.trim(), ...(r.restSeconds.trim() && { restSeconds: Number(r.restSeconds) }) })),
      });
      toast({ title: "Program saved" }); setName(""); setGoal(""); setRows([blankRow()]); onDone();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4 rounded-lg border p-4">
      <h3 className="font-semibold">New program</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <Text label="Name" value={name} onChange={setName} /><Text label="Goal" value={goal} onChange={setGoal} /><Text label="Starts on" type="date" value={startsOn} onChange={setStartsOn} />
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid items-end gap-3 sm:grid-cols-[2fr_1.2fr_0.6fr_0.8fr_0.8fr_auto]">
          <Choice label="Exercise" value={r.exerciseId} blank="Choose" onChange={(v) => setRow(i, { exerciseId: v })} options={exercises.filter((e) => e.active).map((e) => [e.id, e.name])} />
          <Choice label="Day" value={r.dayOfWeek} onChange={(v) => setRow(i, { dayOfWeek: v })} options={WEEKDAYS.map((d, k) => [String(k + 1), d])} />
          <Text label="Sets" inputMode="numeric" value={r.sets} onChange={(v) => setRow(i, { sets: v })} />
          <Text label="Reps" value={r.reps} onChange={(v) => setRow(i, { reps: v })} hint="10 or 8-12" />
          <Text label="Rest (sec)" inputMode="numeric" value={r.restSeconds} onChange={(v) => setRow(i, { restSeconds: v })} />
          <Button variant="outline" size="sm" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex gap-2"><Button variant="outline" onClick={() => setRows([...rows, blankRow()])}>Add exercise</Button><Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save program"}</Button></div>
    </div>
  );
}

function ProgramsTab() {
  const { toast } = useToast();
  const mine = useLoad<MyClient[]>("/api/fitdesk/trainers/me/clients");
  const exercises = useLoad<Exercise[]>("/api/fitdesk/exercises");
  const [member, setMember] = useState<PickedClient | null>(null);
  const programs = useLoad<Program[]>(member ? `/api/fitdesk/members/${member.id}/programs` : null);
  const checkins = useLoad<Checkin[]>(member ? `/api/fitdesk/members/${member.id}/checkins` : null);
  const [ci, setCi] = useState({ weightKg: "", bodyFatPercent: "", muscleMassKg: "", restingHr: "", steps: "", notes: "" });
  const [ciError, setCiError] = useState<string | null>(null);

  const setStatus = async (p: Program, status: string) => {
    try { await patch(`/api/fitdesk/programs/${p.id}`, { status }); programs.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const dropItem = async (p: Program, itemId: string) => {
    try { await remove(`/api/fitdesk/programs/${p.id}/items/${itemId}`); programs.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  const addCheckin = async () => {
    if (!member) return;
    try {
      await post(`/api/fitdesk/members/${member.id}/checkins`, {
        ...(ci.weightKg && { weightKg: Number(ci.weightKg) }), ...(ci.bodyFatPercent && { bodyFatPercent: Number(ci.bodyFatPercent) }), ...(ci.muscleMassKg && { muscleMassKg: Number(ci.muscleMassKg) }),
        ...(ci.restingHr && { restingHr: Number(ci.restingHr) }), ...(ci.steps && { steps: Number(ci.steps) }), ...(ci.notes.trim() && { notes: ci.notes.trim() }),
      });
      setCi({ weightKg: "", bodyFatPercent: "", muscleMassKg: "", restingHr: "", steps: "", notes: "" }); setCiError(null); checkins.reload(); toast({ title: "Check-in saved" });
    } catch (err) { setCiError(errorText(err)); }
  };

  return (
    <div className="space-y-6">
      <div className="max-w-md space-y-3">
        <ClientPicker value={member} onChange={setMember} />
        {mine.data && mine.data.length > 0 && !member && (
          <div className="flex flex-wrap gap-2">
            <span className="w-full text-xs text-muted-foreground">My clients</span>
            {mine.data.map((c) => <Button key={c.patientId} size="sm" variant="outline" onClick={() => setMember({ id: c.patientId, name: c.name })}>{c.name}</Button>)}
          </div>
        )}
      </div>
      {member && (
        <>
          <Loaded state={exercises}>{(ex) => <NewProgram patientId={member.id} exercises={ex} onDone={programs.reload} />}</Loaded>
          <Loaded state={programs}>
            {(list) => list.length ? (
              <div className="space-y-4">
                {list.map((p) => (
                  <div key={p.id} className="space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div><span className="font-semibold">{p.name}</span> <Badge variant="secondary">{p.status.toLowerCase()}</Badge>
                        <p className="text-xs text-muted-foreground">{p.goal ?? "No goal set"} · from {dateText(p.startsOn)}</p></div>
                      {p.status === "ACTIVE" && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setStatus(p, "COMPLETED")}>Mark complete</Button><Button size="sm" variant="outline" onClick={() => setStatus(p, "ARCHIVED")}>Archive</Button></div>}
                    </div>
                    <Rows head={["Day", "Exercise", "Sets × reps", "Rest", ""]}>
                      {p.items.map((i) => (
                        <tr key={i.id}><td>{WEEKDAYS[i.dayOfWeek - 1]}</td><td>{i.exercise}</td><td>{i.sets} × {i.reps}</td><td>{i.restSeconds != null ? `${i.restSeconds}s` : "–"}</td>
                          <td className="text-right">{p.status === "ACTIVE" && <Button size="sm" variant="ghost" onClick={() => dropItem(p, i.id)}>Remove</Button>}</td></tr>
                      ))}
                    </Rows>
                  </div>
                ))}
              </div>
            ) : <Empty title="No programs yet">Write the first one above.</Empty>}
          </Loaded>
          <section className="space-y-3">
            <h3 className="font-serif text-lg font-bold">Progress check-ins</h3>
            <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_2fr_auto]">
              <Text label="Weight (kg)" inputMode="decimal" value={ci.weightKg} onChange={(weightKg) => setCi({ ...ci, weightKg })} />
              <Text label="Body fat (%)" inputMode="decimal" value={ci.bodyFatPercent} onChange={(bodyFatPercent) => setCi({ ...ci, bodyFatPercent })} />
              <Text label="Muscle mass (kg)" inputMode="decimal" value={ci.muscleMassKg} onChange={(muscleMassKg) => setCi({ ...ci, muscleMassKg })} />
              <Text label="Resting HR (bpm)" inputMode="numeric" value={ci.restingHr} onChange={(restingHr) => setCi({ ...ci, restingHr })} />
              <Text label="Average steps" inputMode="numeric" value={ci.steps} onChange={(steps) => setCi({ ...ci, steps })} />
              <Text label="Notes" value={ci.notes} onChange={(notes) => setCi({ ...ci, notes })} />
              <Button onClick={addCheckin}>Add</Button>
            </div>
            {ciError && <ErrorNote>{ciError}</ErrorNote>}
            <Loaded state={checkins}>
              {(list) => list.length ? (
                <Rows head={["Date", "Weight", "Body fat", "Muscle", "Resting HR", "Steps", "Notes"]}>
                  {list.map((c) => <tr key={c.id}><td>{dateText(c.checkedOn)}</td><td>{c.weightKg != null ? `${c.weightKg} kg` : "–"}</td><td>{c.bodyFatPercent != null ? `${c.bodyFatPercent}%` : "–"}</td><td>{c.muscleMassKg ?? "–"}</td><td>{c.restingHr ?? "–"}</td><td>{c.steps ?? "–"}</td><td>{c.notes ?? ""}</td></tr>)}
                </Rows>
              ) : <Empty title="No check-ins yet" />}
            </Loaded>
          </section>
        </>
      )}
    </div>
  );
}

function ExercisesTab() {
  const { toast } = useToast();
  const list = useLoad<Exercise[]>("/api/fitdesk/exercises");
  const [form, setForm] = useState({ name: "", muscleGroup: "", equipment: "", instructions: "" });
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    try {
      await post("/api/fitdesk/exercises", { name: form.name.trim(), muscleGroup: form.muscleGroup.trim() || undefined, equipment: form.equipment.trim() || undefined, instructions: form.instructions.trim() || undefined });
      setForm({ name: "", muscleGroup: "", equipment: "", instructions: "" }); setError(null); list.reload();
    } catch (err) { setError(errorText(err)); }
  };
  const toggle = async (e: Exercise) => {
    try { await patch(`/api/fitdesk/exercises/${e.id}`, { active: !e.active }); list.reload(); } catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <div className="space-y-6">
      <div className="grid items-end gap-4 rounded-lg border p-4 sm:grid-cols-4">
        <Text label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
        <Text label="Muscle group" value={form.muscleGroup} onChange={(muscleGroup) => setForm({ ...form, muscleGroup })} />
        <Text label="Equipment" value={form.equipment} onChange={(equipment) => setForm({ ...form, equipment })} />
        <Button onClick={add}>Add exercise</Button>
        <div className="sm:col-span-4"><Text label="How to do it" long value={form.instructions} onChange={(instructions) => setForm({ ...form, instructions })} /></div>
        {error && <div className="sm:col-span-4"><ErrorNote>{error}</ErrorNote></div>}
      </div>
      <Loaded state={list}>
        {(rows) => rows.length ? (
          <Rows head={["Exercise", "Muscle group", "Equipment", "Status", ""]}>
            {rows.map((e) => (
              <tr key={e.id}><td className="font-medium">{e.name}</td><td>{e.muscleGroup ?? "–"}</td><td>{e.equipment ?? "–"}</td><td>{e.active ? "In use" : "Retired"}</td>
                <td className="text-right"><Button size="sm" variant="outline" onClick={() => toggle(e)}>{e.active ? "Retire" : "Restore"}</Button></td></tr>
            ))}
          </Rows>
        ) : <Empty title="The library is empty">Add the exercises your trainers use.</Empty>}
      </Loaded>
    </div>
  );
}

/** The coach's day: their clients, today's sessions, a quick logger and reports. */
function Hub() {
  const { user, isAdmin } = useAuth();
  const { pages, me } = useStaffAccess();
  const has = (page: string) => isAdmin || pages.includes(page);
  const { toast } = useToast();
  const clients = useLoad<MyClient[]>("/api/fitdesk/trainers/me/clients");
  const sessions = useLoad<Session[]>(`/api/fitdesk/sessions?day=${today()}`);
  const reports = useLoad<DeptReport[]>(has("reports.submit") ? "/api/fitdesk/department-reports?scope=mine" : null);
  const board = useLoad<Board>(has("attendance.view") ? `/api/fitdesk/attendance/board?day=${today()}` : null);
  const shifts = useLoad<{ data: { checkOutAt: string | null; autoClosed: boolean }[] }>(me?.staffCode ? "/api/fitdesk/me/shifts" : null);
  const onShift = !!shifts.data?.data[0] && !shifts.data.data[0].checkOutAt && !shifts.data.data[0].autoClosed;
  const [log, setLog] = useState({ patientId: "", title: "", notes: "" });
  const [sending, setSending] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [issued, setIssued] = useState<{ name: string; memberNumber: string; pin?: string } | null>(null);
  const action = useAction();

  const mine = clients.data ?? [];
  // A manager with no clients of their own can still log for any member with a running membership.
  const choices = mine.length ? mine.map((c) => [c.patientId, c.name] as [string, string]) : (board.data?.members ?? []).map((m) => [m.patientId, m.name] as [string, string]);
  const here = new Set((board.data?.members ?? []).filter((m) => m.status === "PRESENT").map((m) => m.patientId));
  const attendance = mine.length ? Math.round((mine.filter((c) => here.has(c.patientId)).length / mine.length) * 100) : 0;
  const today_ = sessions.data ?? [];
  const done = today_.filter((s) => s.completed).length;
  const now = new Date();
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Lagos" }));
  const first = ((user as { name?: string } | null)?.name ?? "").split(" ")[0];

  const save = () => action.run(async () => {
    await post(`/api/fitdesk/members/${log.patientId}/sessions`, {
      day: today(), startTime: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Lagos" }),
      durationMin: 60, title: log.title.trim(), notes: log.notes.trim() || undefined, completed: true,
    });
    setLog({ patientId: log.patientId, title: "", notes: "" });
    await sessions.reload();
  }, "Workout recorded");
  const registered = async (m: { id: string; name: string }) => {
    try { setIssued({ name: m.name, ...(await staffApi.memberCredentials(m.id, false)) }); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };

  const input = "w-full rounded-xl border border-border bg-muted p-2 text-xs font-semibold";
  return (
    <>
      <PageHead title={`${hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening"}, ${first} 👋`}
        subtitle="Coach & Personal Trainer Hub • Add clients, log workouts, and send reports to the Super Admin">
        <Link to="/admin/my-pass" className={secondary}><QrCode className={`h-4 w-4 ${accent}`} />My Staff QR &amp; Clock ({onShift ? "On Shift" : "Clock In"})</Link>
        {has("reports.submit") && <button className={secondary} onClick={() => setSending(true)}><FileUp className={`h-4 w-4 ${accent}`} />Upload Report to Super Admin</button>}
        {has("members.manage") && <button className={primary} onClick={() => setRegistering(true)}><UserPlus className="h-4 w-4" />Add Client &amp; Create Portal</button>}
      </PageHead>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Your Assigned Clients" value={mine.length} note="With your name as their coach" />
        <Kpi label="Today's Sessions" value={today_.length} valueClass="text-indigo-500" note={`${done} completed, ${today_.length - done} upcoming`} />
        <Kpi label="Reports Sent" value={reports.data?.length ?? 0} note="Seen by the Super Admin" />
        <Kpi label="Average Attendance" value={`${attendance}%`} valueClass={accent} note="Your clients in today" />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className={`${panel} space-y-4 p-6 lg:col-span-2`}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-extrabold">Today's Personal Training Schedule</h3>
            <span className="text-xs font-semibold text-muted-foreground">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" })}</span>
          </div>
          {today_.length ? (
            <ul className="divide-y divide-border">
              {today_.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                  <span className="w-12 font-mono font-bold text-muted-foreground">{s.startTime}</span>
                  <span className="flex-1"><span className="block font-extrabold">{s.member}</span><span className="text-muted-foreground">{s.title} · {s.trainer}</span></span>
                  {s.completed ? <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-300">Completed</span>
                    : <button disabled={action.busy} className={secondary} onClick={() => action.run(async () => { await patch(`/api/fitdesk/sessions/${s.id}`, { completed: true }); await sessions.reload(); })}>Mark done</button>}
                </li>
              ))}
            </ul>
          ) : <p className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">No personal training sessions logged today yet. Use the Session Logger to start tracking sessions.</p>}
        </div>

        <div className={`${panel} flex flex-col justify-between gap-4 p-6`}>
          <div className="space-y-3">
            <div>
              <h3 className="font-extrabold">Session Logger</h3>
              <p className="mt-1 text-xs text-muted-foreground">Record sets, weights, and performance notes directly into the client profile</p>
            </div>
            <label className="block text-[11px] font-bold">Client
              <select className={`${input} mt-1`} value={log.patientId} onChange={(e) => setLog({ ...log, patientId: e.target.value })}>
                <option value="">Choose a client</option>
                {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label className="block text-[11px] font-bold">Focus Split
              <input className={`${input} mt-1`} value={log.title} onChange={(e) => setLog({ ...log, title: e.target.value })} placeholder="Lower Body Power & Core" />
            </label>
            <label className="block text-[11px] font-bold">Notes / PR
              <textarea rows={2} className={`${input} mt-1`} value={log.notes} onChange={(e) => setLog({ ...log, notes: e.target.value })} placeholder="e.g. Squat +5kg personal best. Form was crisp." />
            </label>
          </div>
          <button className={`${primary} justify-center py-2.5`} disabled={action.busy || !log.patientId || !log.title.trim() || !has("workouts.write")} onClick={save}>Save Workout Record</button>
        </div>
      </div>

      <div className={`${panel} space-y-4 p-6`}>
        <div className="flex items-center justify-between">
          <h3 className="font-extrabold">My Assigned Clients ({mine.length})</h3>
          {has("members.manage") && <button className={`text-xs font-bold ${accent}`} onClick={() => setRegistering(true)}>+ Enroll New Client</button>}
        </div>
        {mine.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {mine.map((c) => (
              <Link key={c.patientId} to={`/admin/gym/members/${c.patientId}`} className="rounded-2xl border border-border p-4 hover:border-[#82C326]">
                <p className="text-xs font-extrabold">{c.name}</p>
                <p className="text-[11px] text-muted-foreground">{c.memberNumber ?? "No member number"}{c.phone ? ` · ${c.phone}` : ""}</p>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className={`${panel} flex flex-wrap items-center justify-between gap-3 p-6`}>
        <div className="flex items-center gap-3">
          <Scale className={`h-6 w-6 ${accent}`} />
          <div>
            <h3 className="font-extrabold">AFit Health Body Composition &amp; Wellness Metrics Sync</h3>
            <p className="text-xs text-muted-foreground">Import AFit exports, review smart-scale readings, and record body-composition and wellness assessments.</p>
          </div>
        </div>
        <div className="flex gap-2">
          {has("afit.manage") && <Link to="/admin/afit" className={secondary}>AFit imports</Link>}
          {has("assessments.view") && <Link to="/admin/assessments" className={secondary}>Assessments</Link>}
        </div>
      </div>

      <Dialog open={sending} onOpenChange={setSending}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>Upload a report</DialogTitle><DialogDescription>It goes to the Super Admin for review.</DialogDescription></DialogHeader>
          <SendReport onSent={() => { setSending(false); void reports.reload(); }} />
        </DialogContent>
      </Dialog>
      <RegisterMember open={registering} onClose={() => setRegistering(false)} onRegistered={registered} />
      <Dialog open={!!issued} onOpenChange={(open) => !open && setIssued(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{issued?.name}</DialogTitle><DialogDescription>Give the member this number and PIN now. The PIN is shown once and cannot be looked up later.</DialogDescription></DialogHeader>
          <div className="rounded-lg bg-muted p-4 text-center">
            <div className="text-xs text-muted-foreground">Member number {issued?.memberNumber}</div>
            {issued?.pin && <div className="mt-1 text-3xl font-semibold tracking-[0.3em]">{issued.pin}</div>}
          </div>
          <Button onClick={() => setIssued(null)}>Done</Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "Workouts" and "Coach / Trainers" are the same hub, opened on a different list underneath. */
const TrainersWorkouts = () => {
  const [params] = useSearchParams();
  const tab = params.get("tab") ?? "programs";
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Hub />
      <Tabs key={tab} defaultValue={tab}>
        <TabsList><TabsTrigger value="programs">Programs</TabsTrigger><TabsTrigger value="trainers">Trainers</TabsTrigger><TabsTrigger value="exercises">Exercises</TabsTrigger><TabsTrigger value="sessions">Sessions by day</TabsTrigger></TabsList>
        <TabsContent value="programs"><ProgramsTab /></TabsContent>
        <TabsContent value="trainers"><TrainersTab /></TabsContent>
        <TabsContent value="exercises"><ExercisesTab /></TabsContent>
        <TabsContent value="sessions"><Sessions /></TabsContent>
      </Tabs>
    </div>
  );
};

export default TrainersWorkouts;
