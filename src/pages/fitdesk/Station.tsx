import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, Camera, CheckCircle2, Compass, KeyRound, Loader2, LogIn, Moon, QrCode, Sun } from "lucide-react";
import { useKiosk } from "@/components/fitdesk/useKiosk";
import { useAction, useLoad } from "@/hooks/useLoad";
import { useAuth } from "@/hooks/useAuth";
import { post, timeText } from "@/services/ecosystem";
import { today, type Board } from "@/services/gym";

const chip = "inline-flex h-9 items-center gap-2 rounded-xl border border-[#82C326]/30 bg-card px-3 text-sm font-bold text-[#15803D] dark:text-[#82C326]";
const seg = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm font-bold ${on ? "bg-background text-[#15803D] dark:text-[#82C326]" : "text-muted-foreground"}`;

/** The reception scanner: camera and code entry on the left, who is here on the right. */
export default function Station() {
  const { isAuthenticated } = useAuth();
  const [light, setLight] = useState(() => localStorage.getItem("fitdeskTheme") === "light");
  const [mode, setMode] = useState<"station" | "pass">("station");
  const [list, setList] = useState<"members" | "staff">("members");

  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle("dark", !light);
    root.add("fitdesk");
    localStorage.setItem("fitdeskTheme", light ? "light" : "dark");
    return () => root.remove("dark", "fitdesk");
  }, [light]);

  const kiosk = useKiosk(() => void board.reload());
  const { canRun, pages, value, setValue, busy, notice, scanning, video, startCamera, stopCamera, flipCamera, clock } = kiosk;
  const board = useLoad<Board>(pages.includes("attendance.view") ? `/api/fitdesk/attendance/board?day=${today()}` : null);
  const action = useAction();
  const tap = (body: object, done: string) => action.run(async () => { await post("/api/fitdesk/attendance/punch", body); await board.reload(); }, done);

  const members = board.data?.members ?? [];
  const staff = board.data?.staff ?? [];
  const recent = members.filter((m) => m.checkInAt).sort((a, b) => b.checkInAt!.localeCompare(a.checkInAt!)).slice(0, 8);
  const people = list === "members"
    ? members.map((m) => ({ key: m.patientId, name: m.name, note: m.memberNumber ?? "No member number", inside: m.inside, body: { patientId: m.patientId } }))
    : staff.map((s) => ({ key: s.userId, name: s.name, note: s.role.replace(/_/g, " "), inside: s.inside, body: { userId: s.userId } }));

  const back = (
    <Link to="/fitdesk" className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#086938] px-4 text-sm font-bold text-white hover:bg-[#0B2A20]">
      <ArrowLeft className="h-4 w-4 text-[#8CE024]" />Back
    </Link>
  );

  return (
    <div className="min-h-screen bg-background p-3 text-foreground md:p-5">
      <header className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3">
        {back}
        <Link to="/fitdesk" className={chip}><Compass className="h-4 w-4" />QR Gate</Link>
        {isAuthenticated && <Link to="/admin/my-pass" className={chip}><QrCode className="h-4 w-4" />My Staff QR Pass</Link>}
        <Link to={isAuthenticated ? "/admin/fitdesk" : "/fitdesk/login"} className={chip}><LogIn className="h-4 w-4" />{isAuthenticated ? "Dashboard" : "Login to Portal"}</Link>
        <span className="mx-auto hidden items-center gap-2 rounded-full border border-[#82C326]/30 px-4 py-1 text-sm font-bold text-[#15803D] dark:text-[#82C326] xl:flex">
          <span className={`h-2 w-2 rounded-full ${canRun ? "bg-[#8CE024]" : "bg-amber-400"}`} />
          {canRun ? "Clients & Staff QR/PIN Gate Active" : "Staff sign-in required"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-xl bg-muted p-1">
            <button className={seg(mode === "station")} onClick={() => setMode("station")}>Scanner Station</button>
            <button className={seg(mode === "pass")} onClick={() => { stopCamera(); setMode("pass"); }}>Client QR Pass</button>
          </div>
          <button aria-label={light ? "Dark mode" : "Light mode"} onClick={() => setLight(!light)} className="flex h-9 w-9 items-center justify-center rounded-xl border border-border">
            {light ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4 text-amber-400" />}
          </button>
        </div>
      </header>

      {mode === "pass" ? (
        <section className="mx-auto mt-5 max-w-xl space-y-3 rounded-3xl border border-border bg-card p-8 text-center">
          <QrCode className="mx-auto h-12 w-12 text-[#82C326]" />
          <h2 className="text-lg font-black">Client QR Pass</h2>
          <p className="text-sm text-muted-foreground">
            Each member opens their own pass after signing in. It changes every minute and works once, so a copy or screenshot cannot be reused.
            To give a member a number and PIN instead, use Clients.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link to="/portal/gym" className={chip}>Member portal</Link>
            <Link to="/admin/gym" className={chip}>Clients</Link>
          </div>
        </section>
      ) : (
        <div className="mt-5 grid gap-5 lg:grid-cols-[1.45fr_1fr]">
          <div className="space-y-4">
            <section className="rounded-3xl border border-border p-4 md:p-6">
              <div className="flex items-center justify-between gap-3">
                <h1 className="flex items-center gap-2 text-sm font-black uppercase"><span className="h-2.5 w-2.5 rounded-full bg-[#82C326]" />Optical Scanner • Clients &amp; Staff Gate</h1>
                <span className="rounded-md border border-emerald-500/30 px-2 py-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">{scanning ? "Scanning" : canRun ? "Ready" : "Locked"}</span>
              </div>

              <div className="relative mt-4 flex h-72 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-emerald-600/40 bg-emerald-500/5">
                {["left-4 top-4 border-l-2 border-t-2", "right-4 top-4 border-r-2 border-t-2", "bottom-4 left-4 border-b-2 border-l-2", "bottom-4 right-4 border-b-2 border-r-2"].map((c) => (
                  <span key={c} className={`pointer-events-none absolute h-6 w-6 border-[#82C326] ${c}`} />
                ))}
                {scanning ? (
                  <video ref={video} muted playsInline className="h-full w-full object-cover" aria-label="Camera" />
                ) : (
                  <div className="px-6 text-center">
                    <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-muted"><QrCode className="h-8 w-8 text-[#82C326]" /></span>
                    <p className="mt-3 text-sm font-bold text-[#15803D] dark:text-emerald-200">Scan Client or Staff QR Badge / Enter 4-Digit PIN</p>
                    <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">Click “Start Live Camera” below to scan QR codes with your webcam or tablet camera, or use a USB QR scanner.</p>
                  </div>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs">{scanning ? "Hold the pass in front of the camera" : "Camera idle — start it to scan QR badges live"}</span>
                <div className="flex gap-2">
                  {scanning && <button onClick={flipCamera} className={chip}>Flip camera</button>}
                  <button onClick={scanning ? stopCamera : startCamera} className="inline-flex items-center gap-2 rounded-xl bg-[#82C326] px-4 py-2 text-xs font-bold text-[#0B2A20] hover:bg-[#8CE024]">
                    <Camera className="h-4 w-4" />{scanning ? "Stop Camera" : "Start Live Camera"}
                  </button>
                </div>
              </div>

              <div aria-live="polite" className="mt-4">
                {notice ? (
                  <p className={`flex items-center justify-center gap-2 rounded-2xl border p-4 text-sm font-semibold ${notice.ok ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-300" : "border-red-500/40 text-red-600 dark:text-red-300"}`}>
                    {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}{notice.text}
                  </p>
                ) : (
                  <p className="rounded-2xl border border-border bg-card p-4 text-center text-xs">
                    {!isAuthenticated ? "Sign in with a staff account to activate this terminal."
                      : members.length ? "Members and staff can clock in or out with their code or PIN below, or tap a name on the right."
                      : "No clients onboarded yet. Staff can clock in/out using their Staff Code or PIN below, or select a Staff Badge on the right."}
                  </p>
                )}
              </div>
            </section>

            <form className="rounded-2xl border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); clock(); }}>
              <label htmlFor="station-code" className="text-sm font-bold">Client / Staff Code, 4-Digit PIN, or Encrypted QR Token</label>
              <div className="mt-2 flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input id="station-code" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" autoFocus
                    placeholder="Enter Client/Staff ID, 4-digit PIN, or paste encrypted QR token..."
                    className="h-10 w-full rounded-xl border border-border bg-muted pl-9 pr-3 text-sm outline-none focus:border-[#82C326]" />
                </div>
                <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-[#086938] px-4 text-sm font-bold text-white disabled:opacity-60">
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}Clock In / Out
                </button>
              </div>
            </form>
          </div>

          <div className="space-y-4">
            <section className="rounded-3xl border border-border bg-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex rounded-xl bg-muted p-1">
                  <button className={seg(list === "members")} onClick={() => setList("members")}>Clients ({members.length})</button>
                  <button className={seg(list === "staff")} onClick={() => setList("staff")}>Staff Badges ({staff.length})</button>
                </div>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Tap to Clock</span>
              </div>
              {people.length > 0 && (
                <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto">
                  {people.map((p) => (
                    <li key={p.key}>
                      <button disabled={!canRun || action.busy} onClick={() => tap(p.body, `${p.name} recorded`)} className="flex w-full items-center justify-between rounded-xl border border-border p-3 text-left hover:border-[#82C326] disabled:opacity-60">
                        <span><span className="block text-sm font-bold">{p.name}</span><span className="text-xs capitalize text-muted-foreground">{p.note}</span></span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${p.inside ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground"}`}>{p.inside ? "In" : "Out"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-3xl border border-border bg-card p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black uppercase text-muted-foreground">Recent client check-ins</h2>
                <button onClick={() => void board.reload()} className="text-sm font-bold text-[#15803D] dark:text-[#82C326]">Live Sync</button>
              </div>
              {recent.length > 0 && (
                <ul className="mt-3 divide-y divide-border text-sm">
                  {recent.map((m) => <li key={m.patientId} className="flex justify-between py-2"><span className="font-semibold">{m.name}</span><span className="text-muted-foreground">{timeText(m.checkInAt!)}</span></li>)}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}

      <div className="fixed bottom-5 right-5">{back}</div>
    </div>
  );
}
