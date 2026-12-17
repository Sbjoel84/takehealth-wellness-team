import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { errorText } from "@/services/ecosystem";
import { describePunch, fitdeskApi } from "@/services/fitdesk";

/** Where a phone lands after scanning the gate QR. The server checks the code and who is signed in. */
export default function GateCheckin() {
  const [params] = useSearchParams();
  const location = useLocation();
  const { isAuthenticated, isLoading } = useAuth();
  const token = params.get("t") ?? "";
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    if (isLoading || !isAuthenticated || !token || sent.current) return;
    sent.current = true; // one scan, even if the page renders twice
    fitdeskApi.scanGate(token)
      .then((r) => setState({ ok: true, text: describePunch(r) }))
      .catch((err) => setState({ ok: false, text: errorText(err) }));
  }, [isLoading, isAuthenticated, token]);

  if (!isLoading && !isAuthenticated) return <Navigate to="/login" state={{ from: location }} replace />;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F8FAFC] p-6 text-center">
      {!token ? (
        <><AlertCircle className="h-12 w-12 text-red-500" /><p>This link has no gate code. Scan the QR on the gate screen.</p></>
      ) : !state ? (
        <Loader2 className="h-10 w-10 animate-spin text-[#086938]" />
      ) : (
        <>
          {state.ok ? <CheckCircle2 className="h-14 w-14 text-[#086938]" /> : <AlertCircle className="h-14 w-14 text-red-500" />}
          <p className="max-w-sm font-serif text-2xl font-bold">{state.text}</p>
        </>
      )}
      <Link to="/portal" className="mt-4 text-sm font-semibold text-[#086938] underline">Go to my portal</Link>
    </div>
  );
}
