import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { Clock, Fingerprint, KeyRound, Loader2, LogIn, Maximize2, Moon, ScanLine, ShieldCheck, Sun, QrCode, CheckCircle2, AlertCircle } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { errorText } from "@/services/ecosystem";
import { describePunch, LOW_DAYS, fitdeskApi, type GateCode } from "@/services/fitdesk";

/** A short alert tone. Silent where the browser will not allow sound. */
function beep() {
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    tone.frequency.value = 880;
    tone.connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.25);
    tone.onended = () => void audio.close();
  } catch { /* the written warning is still shown */ }
}

type Notice = { ok: boolean; text: string } | null;
const IDLE_MS = 4000;

interface Detector { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> }
const makeDetector = (): Detector | null => {
  const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  return Ctor ? new Ctor({ formats: ["qr_code"] }) : null;
};

/** The gate terminal. It only works while a staff member with the kiosk permission is signed in. */
export default function Gate() {
  const { isAuthenticated, user } = useAuth();
  const [dark, setDark] = useState(() => localStorage.getItem("fitdesk-dark") !== "0");
  const [canRun, setCanRun] = useState(false);
  const [gate, setGate] = useState<GateCode | null>(null);
  const [qr, setQr] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const idle = useRef<number>();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("fitdesk-dark", dark ? "1" : "0");
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);

  // Whether this signed-in person may run the terminal is decided by the server.
  useEffect(() => {
    if (!isAuthenticated) return setCanRun(false);
    fitdeskApi.me().then((me) => setCanRun(me.pages.includes("attendance.kiosk"))).catch(() => setCanRun(false));
  }, [isAuthenticated]);

  // The gate code changes every minute; fetch the next one when this one runs out.
  useEffect(() => {
    if (!canRun) return setGate(null);
    let timer: number;
    let alive = true;
    const load = async () => {
      try {
        const next = await fitdeskApi.gate();
        if (!alive) return;
        setGate(next);
        timer = window.setTimeout(load, Math.max(5000, new Date(next.expiresAt).getTime() - Date.now() - 5000));
      } catch {
        timer = window.setTimeout(load, 15000);
      }
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [canRun]);

  useEffect(() => {
    if (!gate) return setQr("");
    QRCode.toDataURL(`${window.location.origin}${gate.path}`, { margin: 1, width: 440, color: { dark: "#086938", light: "#ffffff" } })
      .then(setQr).catch(() => setQr(""));
  }, [gate]);

  const facing = useRef<"environment" | "user">("environment");
  const stopCamera = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setScanning(false);
  }, []);
  useEffect(() => () => { stopCamera(); clearTimeout(idle.current); }, [stopCamera]);

  /** Every attempt, good or bad, ends with the terminal ready for the next person. */
  const finish = useCallback((n: Notice) => {
    setNotice(n);
    setValue("");
    stopCamera();
    clearTimeout(idle.current);
    idle.current = window.setTimeout(() => setNotice(null), IDLE_MS);
  }, [stopCamera]);

  const flipCamera = async () => {
    facing.current = facing.current === "environment" ? "user" : "environment";
    const previous = stream.current;
    if (!previous || !video.current) return;
    try {
      const next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing.current } });
      previous.getTracks().forEach((t) => t.stop());
      stream.current = next;
      video.current.srcObject = next;
    } catch {
      setNotice({ ok: false, text: "This device has no other camera." });
    }
  };

  const send = useCallback(async (raw: string) => {
    setBusy(true);
    try {
      const result = await fitdeskApi.punch(raw);
      if (result.daysRemaining != null && result.daysRemaining <= LOW_DAYS) beep();
      finish({ ok: true, text: describePunch(result) });
    } catch (err) {
      finish({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }, [finish]);

  const startCamera = useCallback(async () => {
    if (!canRun) return setNotice({ ok: false, text: "Sign in with a staff account to activate this terminal." });
    const detector = makeDetector();
    if (!detector || !navigator.mediaDevices?.getUserMedia) {
      return setNotice({ ok: false, text: "This browser cannot scan QR codes. Enter the PIN or ID instead." });
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing.current } });
    } catch {
      return setNotice({ ok: false, text: "The camera is not available. Allow camera access, or enter the PIN or ID." });
    }
    setNotice(null);
    setScanning(true);
    const run = async () => {
      while (stream.current) {
        const el = video.current;
        if (el && el.readyState >= 2) {
          const [code] = await detector.detect(el).catch(() => []);
          if (code) {
            stopCamera();
            const raw = code.rawValue.includes("t=") ? "" : code.rawValue; // a gate QR is for phones, not this scanner
            if (!raw) return finish({ ok: false, text: "That is the gate code. Scan it with your own phone, or show your pass." });
            return void send(raw);
          }
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    };
    requestAnimationFrame(() => { if (video.current && stream.current) { video.current.srcObject = stream.current; void video.current.play(); void run(); } });
  }, [canRun, finish, send, stopCamera]);

  const clock = () => {
    if (!canRun) return setNotice({ ok: false, text: "Sign in with a staff account to activate this terminal." });
    if (!value.trim()) return void startCamera();
    void send(value);
  };

  const station = () => {
    void document.documentElement.requestFullscreen?.().catch(() => {});
    void startCamera();
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 dark:bg-[#090D16] dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between border-b bg-white px-6 py-3 dark:border-slate-800 dark:bg-[#0B1220]">
        <Link to="/"><img src="/logo.svg" alt="TakeHealth" className="h-16 rounded-xl" /></Link>
        <div className="flex items-center gap-3">
          <button onClick={() => setDark((d) => !d)} className="flex items-center gap-2 rounded-full border bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{dark ? "Light Mode" : "Dark Mode"}
          </button>
          <Link to={isAuthenticated ? "/admin/fitdesk" : "/fitdesk/login"} className="flex items-center gap-2 rounded-xl bg-[#086938] px-5 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-[#0B2A20]">
            <LogIn className="h-4 w-4 text-[#8CE024]" />{isAuthenticated ? "Dashboard" : "Sign In"}
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="grid w-full max-w-5xl gap-8 lg:grid-cols-[1fr_1fr]">
          {/* Gate QR */}
          <section className="flex flex-col items-center rounded-3xl bg-gradient-to-br from-[#0B2A20] to-[#086938] p-8 text-white shadow-2xl">
            <div className="flex w-full items-center justify-between text-xs">
              <span className="flex items-center gap-2 rounded-full border border-[#82C326]/40 bg-black/20 px-3 py-1.5 font-semibold text-[#8CE024]">
                <span className={`h-2 w-2 rounded-full ${canRun ? "bg-[#8CE024]" : "bg-amber-400"}`} />
                {canRun ? "Terminal Active" : "Staff Sign-In Required for Kiosk"}
              </span>
              <span className="font-mono text-emerald-200">Clients &amp; Staff</span>
            </div>
            <div className="mt-6 flex h-72 w-72 items-center justify-center rounded-[2rem] border-4 border-[#4d8f1d] bg-white p-3">
              {scanning ? (
                <video ref={video} muted playsInline className="h-full w-full rounded-2xl object-cover" aria-label="Camera" />
              ) : qr ? (
                <img src={qr} alt="Gate QR code" className="h-full w-full" />
              ) : canRun ? (
                <Loader2 className="h-10 w-10 animate-spin text-[#086938]" />
              ) : (
                <QrCode className="h-24 w-24 text-slate-300" />
              )}
            </div>
            <h2 className="mt-6 text-lg font-bold">{scanning ? "Hold a pass QR to the camera" : "Scan QR Code to Clock In / Out"}</h2>
            {scanning && <button type="button" onClick={flipCamera} className="mt-2 text-sm font-semibold underline">Flip camera</button>}
            <p className="mt-2 max-w-sm text-center text-sm text-emerald-100/80">
              Works for both Client Membership QR Passes and Staff Attendance QR Badges. Automatically resets for the next person.
            </p>
            <p className="mt-2 text-xs text-emerald-200/70">The code changes every minute.</p>
            <div className="mt-6 grid w-full grid-cols-2 gap-3">
              <button onClick={scanning ? stopCamera : startCamera} className="flex items-center justify-center gap-2 rounded-xl bg-[#82C326] px-4 py-3 text-sm font-bold text-[#0B2A20] hover:bg-[#8CE024]">
                <ScanLine className="h-4 w-4" />{scanning ? "Stop Camera" : "Live Camera QR Scan"}
              </button>
              <button onClick={station} className="flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm font-bold hover:bg-white/20">
                <Maximize2 className="h-4 w-4" />Full Scanner Station
              </button>
            </div>
          </section>

          {/* Clock in */}
          <section className="flex flex-col rounded-3xl border bg-white p-8 shadow-xl dark:border-slate-800 dark:bg-[#0B1220]">
            <span className="flex w-fit items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold tracking-wide text-[#086938] dark:border-emerald-900 dark:bg-emerald-950 dark:text-[#8CE024]">
              <Clock className="h-3.5 w-3.5" />TAKEHEALTH FITDESK GATE
            </span>
            <h1 className="mt-4 font-serif text-4xl font-bold">Clock In &amp; Portal Login</h1>
            <p className="mt-2 text-slate-500 dark:text-slate-400">Scan your QR or enter your registered 4-digit PIN / Member ID / Staff Code to clock in or out.</p>

            <form className="mt-8" onSubmit={(e) => { e.preventDefault(); clock(); }}>
              <label htmlFor="fd-code" className="text-xs font-bold tracking-wide text-slate-700 dark:text-slate-300">CLIENT / STAFF ID OR 4-DIGIT PIN</label>
              <div className="relative mt-2">
                <KeyRound className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input id="fd-code" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" maxLength={40}
                  placeholder="Enter your registered PIN, Member ID, or Staff Code.."
                  className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 py-3.5 pl-11 pr-4 text-sm font-medium outline-none focus:border-[#82C326] dark:border-slate-700 dark:bg-slate-900" />
              </div>
              <p className="mt-2 text-xs text-slate-500">Leave blank and click Clock In / Out to launch the live QR scan camera.</p>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button type="submit" disabled={busy} className="flex items-center justify-center gap-2 rounded-xl bg-[#82C326] px-4 py-3.5 text-sm font-bold text-[#0B2A20] shadow hover:bg-[#8CE024] disabled:opacity-60">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}Clock In / Out
                </button>
                <Link to={isAuthenticated ? "/admin/fitdesk" : "/fitdesk/login"} className="flex items-center justify-center gap-2 rounded-xl bg-[#086938] px-4 py-3.5 text-sm font-bold text-white shadow hover:bg-[#0B2A20]">
                  <LogIn className="h-4 w-4 text-[#8CE024]" />{isAuthenticated ? "Dashboard" : "Sign In"}
                </Link>
              </div>
            </form>

            <div aria-live="polite" className="mt-6 min-h-[3.5rem]">
              {notice && (
                <div className={`flex items-start gap-3 rounded-xl border p-4 text-sm font-medium ${notice.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100" : "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"}`}>
                  {notice.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}{notice.text}
                </div>
              )}
            </div>

            <div className="mt-auto flex items-start gap-3 rounded-xl border bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#086938]" />
              {canRun
                ? `This terminal is active, signed in as ${user?.firstName ?? "staff"}.`
                : "To activate this attendance terminal for your clinic, sign in with a registered staff or admin account."}
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t bg-white py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0B1220]">
        TakeHealth FitDesk • <em>Move Better. Feel Better. Live Fully.</em>
      </footer>
    </div>
  );
}
