import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Clock, Eye, EyeOff, LogIn } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { ApiError } from "@/services/api";
import { authService, TwoFactorRequired } from "@/services/authService";
import { fitdeskApi } from "@/services/fitdesk";
import { isAdminRole } from "@/services/types";
import { enterFitdesk } from "@/lib/fitdeskMode";

const field = "mt-2 w-full rounded-xl border-2 border-slate-700 bg-slate-900 px-4 py-3.5 text-sm text-white outline-none focus:border-[#82C326]";
const label = "text-xs font-bold tracking-wide text-slate-300";

/** Sign-in for the FitDesk. Staff arrive on the FitDesk dashboard, members on their gym page. */
export default function FitdeskLogin() {
  const { login, verifyCode } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: { pathname: string; search?: string } } | null)?.from;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => enterFitdesk(), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (needsCode) await verifyCode(code.trim());
      else await login({ email, password });
      const admin = isAdminRole(authService.getStoredUser<{ role?: string }>()?.role);
      const me = admin ? null : await fitdeskApi.me().catch(() => null);
      if (!admin && (!me?.role || me.role === "member")) return navigate("/portal/gym", { replace: true });
      navigate(from ? from.pathname + (from.search ?? "") : "/admin/fitdesk", { replace: true });
    } catch (err) {
      if (err instanceof TwoFactorRequired) setNeedsCode(true);
      else setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#050914] px-4 py-10 text-slate-100">
      <Link to="/fitdesk"><img src="/logo.svg" alt="TakeHealth" className="h-28 rounded-2xl" /></Link>
      <form onSubmit={submit} className="mt-8 w-full max-w-md space-y-5 rounded-3xl border border-slate-800 bg-[#0B1220] p-8 shadow-2xl">
        <span className="flex w-fit items-center gap-2 rounded-full border border-emerald-900 bg-emerald-950 px-3 py-1.5 text-xs font-bold tracking-wide text-[#8CE024]">
          <Clock className="h-3.5 w-3.5" />TAKEHEALTH FITDESK
        </span>
        <h1 className="font-serif text-3xl font-bold">{needsCode ? "Enter your code" : "Portal Sign In"}</h1>
        {needsCode ? (
          <label className="block"><span className={label}>CODE FROM YOUR AUTHENTICATOR APP, OR A BACKUP CODE</span>
            <input className={field} autoFocus required autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        ) : (
          <>
            <label className="block"><span className={label}>EMAIL</span>
              <input className={field} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="relative block"><span className={label}>PASSWORD</span>
              <input className={`${field} pr-11`} type={show ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)} className="absolute bottom-4 right-3 text-slate-400">
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </label>
          </>
        )}
        {error && <p role="alert" className="rounded-xl border border-red-900 bg-red-950 p-3 text-sm text-red-100">{error}</p>}
        <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#82C326] px-4 py-3.5 text-sm font-bold text-[#0B2A20] hover:bg-[#8CE024] disabled:opacity-60">
          <LogIn className="h-4 w-4" />{busy ? "Signing in…" : needsCode ? "Verify code" : "Sign In"}
        </button>
        <div className="flex justify-between text-sm text-slate-400">
          <Link to="/forgot-password" className="hover:text-white">Forgot password?</Link>
          <Link to="/fitdesk" className="hover:text-white">Back to the gate</Link>
        </div>
        <p className="text-center text-sm text-slate-400">New staff? <Link to="/fitdesk/register" className="font-bold text-[#8CE024] hover:underline">Create an account</Link></p>
      </form>
    </div>
  );
}
