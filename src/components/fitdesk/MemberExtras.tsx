import { useState } from "react";
import { AnnouncementList } from "@/components/fitdesk/AnnouncementList";
import { Achievements } from "@/components/fitdesk/Achievements";
import { MonthCalendar } from "@/components/fitdesk/MonthCalendar";
import { Loaded, Rows, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAction, useLoad } from "@/hooks/useLoad";
import { dateText, post } from "@/services/ecosystem";
import type { Progress, Session, Wellness } from "@/services/gym";

export function AnnouncementsSection() {
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-xl font-bold">Official announcements</h2>
      <AnnouncementList limit={3} />
    </section>
  );
}

const NUMBERS = [["weightKg", "Weight (kg)"], ["muscleMassKg", "Muscle (kg)"], ["bodyFatPercent", "Body fat (%)"], ["restingHr", "Resting HR"], ["steps", "Steps"], ["calories", "Calories burned"]] as const;

function DailyLog() {
  const list = useLoad<Wellness[]>("/api/fitdesk/me/wellness");
  const [f, setF] = useState<Record<string, string>>({});
  const { busy, run } = useAction();
  const filled = Object.entries(f).filter(([, v]) => v.trim() !== "");
  const save = () => run(async () => {
    await post("/api/fitdesk/me/wellness", Object.fromEntries(filled.map(([k, v]) => [k, k === "notes" ? v.trim() : Number(v)])));
    setF({});
    await list.reload();
  }, "Saved for today");
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">My day</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {NUMBERS.map(([k, label]) => <Text key={k} label={label} inputMode="decimal" value={f[k] ?? ""} onChange={(v) => setF({ ...f, [k]: v })} />)}
          <div className="sm:col-span-3"><Text label="Notes" value={f.notes ?? ""} placeholder="e.g. Morning fasted weigh-in" onChange={(notes) => setF({ ...f, notes })} /></div>
        </div>
        <Button disabled={busy || !filled.length} onClick={save}>Save wellness entry</Button>
        <Loaded state={list}>
          {(rows) => rows.length ? (
            <Rows head={["Day", "Weight", "Body fat", "Steps", "Calories"]}>
              {rows.slice(0, 10).map((w) => <tr key={w.id}><td>{dateText(w.day)}</td><td>{w.weightKg ?? "–"}</td><td>{w.bodyFatPercent ?? "–"}</td><td>{w.steps ?? "–"}</td><td>{w.calories ?? "–"}</td></tr>)}
            </Rows>
          ) : null}
        </Loaded>
      </CardContent>
    </Card>
  );
}

export function MyProgress() {
  const progress = useLoad<Progress>("/api/fitdesk/me/progress");
  const sessions = useLoad<Session[]>("/api/fitdesk/me/sessions");
  return (
    <section className="space-y-4">
      <h2 className="font-serif text-xl font-bold">My journey</h2>
      <Loaded state={progress}>
        {(p) => (
          <>
            <p className="text-sm text-muted-foreground">Current streak {p.streakDays} day(s). {p.daysThisMonth} day(s) this month, {p.daysVisited} in all.</p>
            <Achievements list={p.achievements} />
          </>
        )}
      </Loaded>
      <Card><CardContent className="max-w-md p-4"><MonthCalendar path="/api/fitdesk/me/calendar" /></CardContent></Card>
      <Loaded state={sessions}>
        {(rows) => rows.length ? (
          <Rows head={["Date", "Session", "Coach", "Status"]}>
            {rows.slice(0, 10).map((s) => <tr key={s.id}><td>{dateText(s.day)} {s.startTime}</td><td>{s.title}</td><td>{s.trainer}</td><td>{s.completed ? "Done" : "Planned"}</td></tr>)}
          </Rows>
        ) : null}
      </Loaded>
      <DailyLog />
    </section>
  );
}
