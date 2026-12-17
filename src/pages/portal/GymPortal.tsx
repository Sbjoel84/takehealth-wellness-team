import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { Dumbbell, QrCode, RefreshCw, UserRound } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Empty, ErrorNote, Loaded, Pages, Rows } from "@/components/ecosystem/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useLoad } from "@/hooks/useLoad";
import { dateText, errorText, post, timeText, words, type Meta } from "@/services/ecosystem";
import { useToast } from "@/hooks/use-toast";
import { AfitPanel } from "@/components/fitdesk/AfitPanel";
import { AnnouncementsSection, MyProgress } from "@/components/fitdesk/MemberExtras";
import { fitdeskApi, type Checkin, type MemberOverview, type MyAssessment, type MyWorkouts, type Visit, WEEKDAYS } from "@/services/fitdesk";

const REFRESH_MS = 45_000; // a pass is good for one minute and one scan

function Pass({ active }: { active: boolean }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    fitdeskApi.pass()
      .then((p) => QRCode.toDataURL(p.token, { margin: 1, width: 360, color: { dark: "#086938", light: "#ffffff" } }))
      .then((url) => { if (alive) { setSrc(url); setError(null); } })
      .catch((err) => alive && setError(errorText(err)));
    const timer = setTimeout(() => setTick((t) => t + 1), REFRESH_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [active, tick]);
  if (!active) return <p className="text-sm text-muted-foreground">Your pass appears here once your membership is running.</p>;
  return (
    <div className="flex flex-col items-center gap-3">
      {error ? <ErrorNote onRetry={() => setTick((t) => t + 1)}>{error}</ErrorNote> : src ? (
        <img src={src} alt="Your membership pass QR code" className="h-56 w-56 rounded-2xl border-4 border-[#82C326] bg-white p-2" />
      ) : <div className="h-56 w-56 animate-pulse rounded-2xl bg-muted" />}
      <p className="text-center text-xs text-muted-foreground">Show this at the gate. It refreshes by itself and works once.</p>
      <Button size="sm" variant="outline" onClick={() => setTick((t) => t + 1)}><RefreshCw className="mr-2 h-3.5 w-3.5" />New pass</Button>
    </div>
  );
}

const STYLE: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800", EXPIRED: "bg-red-100 text-red-800", FROZEN: "bg-sky-100 text-sky-800",
  PENDING: "bg-amber-100 text-amber-800", CANCELLED: "bg-slate-200 text-slate-700", NONE: "bg-slate-200 text-slate-700",
};

interface MyTrainer { trainer: { title: string | null; experienceYears: number | null; philosophy: string | null; studioLocation: string | null; availableHours: string | null; languages: string[]; name: string; bio: string | null; specializations: string[]; certifications: { name: string; issuer?: string; year?: number }[] } | null }

function Trainer() {
  const t = useLoad<MyTrainer>("/api/fitdesk/me/trainer");
  return (
    <Loaded state={t}>
      {({ trainer }) => (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><UserRound className="h-4 w-4" />My trainer</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {trainer ? (
              <>
                <p className="font-medium">{trainer.name}{trainer.title && <span className="ml-2 font-normal text-muted-foreground">{trainer.title}</span>}</p>
                <p className="text-xs text-muted-foreground">{[trainer.experienceYears != null && `${trainer.experienceYears} years' experience`, trainer.studioLocation, trainer.availableHours, trainer.languages?.join(", ")].filter(Boolean).join(" · ")}</p>
                {trainer.philosophy && <p className="italic">{trainer.philosophy}</p>}
                {trainer.specializations.length > 0 && <p className="text-muted-foreground">{trainer.specializations.join(" · ")}</p>}
                {trainer.bio && <p>{trainer.bio}</p>}
                {trainer.certifications.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{trainer.certifications.map((c, i) => <li key={i}>{[c.name, c.issuer, c.year].filter(Boolean).join(", ")}</li>)}</ul>}
              </>
            ) : <p className="text-muted-foreground">No trainer assigned yet. Ask the front desk.</p>}
          </CardContent>
        </Card>
      )}
    </Loaded>
  );
}

function Workouts() {
  const { toast } = useToast();
  const w = useLoad<MyWorkouts>("/api/fitdesk/me/workouts");
  const tick = async (itemId: string, date: string, setsDone: number) => {
    try { await post(`/api/fitdesk/me/workouts/items/${itemId}/complete`, { setsDone, date }); w.reload(); }
    catch (err) { toast({ title: errorText(err), variant: "destructive" }); }
  };
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-xl font-bold">My workouts this week</h2>
      <Loaded state={w}>
        {({ programs, weekday }) => programs.length ? programs.map((p) => (
          <Card key={p.id}>
            <CardHeader><CardTitle className="text-base">{p.name}{p.goal && <span className="ml-2 text-sm font-normal text-muted-foreground">{p.goal}</span>}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {WEEKDAYS.map((name, d) => {
                const items = p.items.filter((i) => i.dayOfWeek === d + 1);
                if (!items.length) return null;
                return (
                  <div key={name}>
                    <p className={`mb-1 text-sm font-semibold ${d + 1 === weekday ? "text-[#086938]" : ""}`}>{name}{d + 1 === weekday && " (today)"}</p>
                    <ul className="space-y-1">
                      {items.map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-3 text-sm">
                          <span>{i.exercise}: {i.sets} × {i.reps}{i.restSeconds != null && `, rest ${i.restSeconds}s`}</span>
                          {i.done ? <Badge variant="secondary" className="bg-emerald-100 text-emerald-800">Done</Badge>
                            : <Button size="sm" variant="outline" disabled={!i.canTick} onClick={() => tick(i.id, i.date, i.sets)}>Mark done</Button>}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )) : <Empty title="No workout program yet">Your trainer will add one for you.</Empty>}
      </Loaded>
    </section>
  );
}

function Checkins() {
  const list = useLoad<Checkin[]>("/api/fitdesk/me/checkins");
  return (
    <Loaded state={list}>
      {(rows) => rows.length ? (
        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold">My progress</h2>
          <Rows head={["Date", "Weight", "Body fat", "Notes"]}>
            {rows.map((c) => <tr key={c.id}><td>{dateText(c.checkedOn)}</td><td>{c.weightKg != null ? `${c.weightKg} kg` : "–"}</td><td>{c.bodyFatPercent != null ? `${c.bodyFatPercent}%` : "–"}</td><td>{c.notes ?? ""}</td></tr>)}
          </Rows>
        </section>
      ) : null}
    </Loaded>
  );
}

function Assessments() {
  const list = useLoad<{ notice: string; data: MyAssessment[] }>("/api/fitdesk/me/assessments");
  const dash = (v: number | null, unit = "") => (v == null ? "–" : `${v}${unit}`);
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-xl font-bold">My fitness assessments</h2>
      <Loaded state={list}>
        {({ data, notice }) => data.length ? (
          <>
            <Rows head={["Date", "Weight", "BMI", "Body fat", "Muscle"]}>
              {data.map((a) => (
                <tr key={a.id}><td>{dateText(a.date)}</td><td>{dash(a.weightKg, " kg")}</td><td>{dash(a.bmi)}</td><td>{dash(a.bodyFatPercent, "%")}</td><td>{dash(a.muscleMassKg, " kg")}</td></tr>
              ))}
            </Rows>
            {data[0].medicalAdvice && <ErrorNote>{data[0].medicalAdvice}</ErrorNote>}
            {(data[0].summary || data[0].recommendations) && (
              <Card><CardContent className="space-y-2 p-4 text-sm">
                <p className="text-xs text-muted-foreground">Latest, from {data[0].assessorName}</p>
                {data[0].summary && <p>{data[0].summary}</p>}
                {data[0].recommendations && <p><strong>Recommendations:</strong> {data[0].recommendations}</p>}
              </CardContent></Card>
            )}
            <p className="text-xs text-muted-foreground">{notice}</p>
          </>
        ) : <Empty title="No assessments yet">Your trainer will add one after your first fitness test.</Empty>}
      </Loaded>
    </section>
  );
}

export default function GymPortal() {
  const overview = useLoad<MemberOverview>("/api/fitdesk/me/overview");
  const [page, setPage] = useState(1);
  const visits = useLoad<{ data: Visit[]; meta: Meta }>(`/api/fitdesk/me/attendance?page=${page}&limit=10`);

  return (
    <Layout>
      <div className="container mx-auto max-w-5xl space-y-6 px-4 py-28">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-serif text-3xl font-bold">My gym</h1>
          <Button asChild variant="outline" size="sm"><Link to="/portal">Back to my portal</Link></Button>
        </div>
        <Loaded state={overview}>
          {(o) => {
            const m = o.membership;
            const running = m.status === "ACTIVE";
            const left = m.periodDays ? Math.min(100, Math.round((m.remainingDays / m.periodDays) * 100)) : 0;
            return (
              <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
                <div className="space-y-6">
                  <Card>
                    <CardHeader className="flex-row items-start justify-between space-y-0">
                      <CardTitle className="flex items-center gap-2"><Dumbbell className="h-5 w-5 text-[#086938]" />{m.plan ?? "No membership yet"}</CardTitle>
                      <Badge variant="secondary" className={STYLE[m.status]}>{m.status === "NONE" ? "No membership" : words(m.status)}</Badge>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {m.status === "NONE" ? <p className="text-sm text-muted-foreground">Ask the front desk to start your membership.</p> : (
                        <>
                          <div>
                            <p className="font-serif text-5xl font-bold text-[#086938]">{m.remainingDays}<span className="ml-2 text-base font-normal text-muted-foreground">days left</span></p>
                            {running && m.periodDays ? <Progress value={left} className="mt-3 h-2" /> : null}
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {m.status === "FROZEN" ? "Your days are on hold until the front desk reactivates your membership."
                              : m.status === "PENDING" ? "Your payment is not complete yet. Please see the front desk."
                              : m.expiresAt ? `${running ? "Runs until" : "Ended on"} ${dateText(m.expiresAt)}.` : ""}
                          </p>
                        </>
                      )}
                    </CardContent>
                  </Card>
                  <div className="grid gap-4 sm:grid-cols-3">
                    {[["Visits this month", o.visits.thisMonth], ["Hours trained this month", (o.visits.minutesThisMonth / 60).toFixed(1)], ["Member number", o.profile.memberNumber ?? "Not issued"]].map(([k, v]) => (
                      <Card key={k as string}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{k}</p><p className="mt-1 break-words text-xl font-bold">{v}</p></CardContent></Card>
                    ))}
                  </div>
                  <Trainer />
                </div>
                <Card>
                  <CardHeader><CardTitle className="flex items-center gap-2 text-base"><QrCode className="h-4 w-4" />My pass</CardTitle></CardHeader>
                  <CardContent><Pass active={running} /></CardContent>
                </Card>
              </div>
            );
          }}
        </Loaded>

        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold">My visits</h2>
          <Loaded state={visits}>
            {({ data, meta }) => data.length ? (
              <>
                <Rows head={["Date", "In", "Out", "Time in gym"]}>
                  {data.map((v) => (
                    <tr key={v.id}>
                      <td>{dateText(v.checkInAt)}</td><td>{timeText(v.checkInAt)}</td>
                      <td>{v.checkOutAt ? timeText(v.checkOutAt) : v.autoClosed ? "Not recorded" : "Still in"}</td>
                      <td>{v.durationMinutes != null ? `${v.durationMinutes} min` : "–"}</td>
                    </tr>
                  ))}
                </Rows>
                <Pages meta={meta} onPage={setPage} />
              </>
            ) : <Empty title="No visits yet">Your visits appear here after you clock in at the gate.</Empty>}
          </Loaded>
        </section>
        <AnnouncementsSection />
        <MyProgress />
        <Workouts />
        <Checkins />
        <Assessments />
        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold">My AFit and phone readings</h2>
          <AfitPanel base="/api/fitdesk/me/afit" />
        </section>
      </div>
    </Layout>
  );
}
