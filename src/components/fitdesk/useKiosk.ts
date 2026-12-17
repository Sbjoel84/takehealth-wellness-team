import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { errorText } from "@/services/ecosystem";
import { describePunch, LOW_DAYS, fitdeskApi, type PunchResult } from "@/services/fitdesk";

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

export type Notice = { ok: boolean; text: string } | null;
const IDLE_MS = 4000;

interface Detector { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> }
const makeDetector = (): Detector | null => {
  const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  return Ctor ? new Ctor({ formats: ["qr_code"] }) : null;
};

/**
 * The attendance terminal behind both the front gate and the scanner station: who may run it,
 * the camera, and clocking in or out. The server makes every decision.
 */
export function useKiosk(onPunched?: (r: PunchResult) => void) {
  const { isAuthenticated } = useAuth();
  const [pages, setPages] = useState<string[]>([]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const idle = useRef<number>();
  const punched = useRef(onPunched);
  punched.current = onPunched;
  const canRun = pages.includes("attendance.kiosk");

  // Whether this signed-in person may run the terminal is decided by the server.
  useEffect(() => {
    if (!isAuthenticated) return setPages([]);
    fitdeskApi.me().then((me) => setPages(me.pages)).catch(() => setPages([]));
  }, [isAuthenticated]);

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
      punched.current?.(result);
    } catch (err) {
      finish({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }, [finish]);

  const needSignIn = useCallback(() => setNotice({ ok: false, text: "Sign in with a staff account to activate this terminal." }), []);

  const startCamera = useCallback(async () => {
    if (!canRun) return needSignIn();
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
  }, [canRun, finish, needSignIn, send, stopCamera]);

  /** The Clock In / Out button: a typed code is sent; an empty box opens the camera. */
  const clock = () => {
    if (!canRun) return needSignIn();
    if (!value.trim()) return void startCamera();
    void send(value);
  };

  return { pages, canRun, value, setValue, busy, notice, setNotice, scanning, video, startCamera, stopCamera, flipCamera, finish, clock };
}
