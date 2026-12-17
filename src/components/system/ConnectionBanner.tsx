import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { STALE_EVENT } from "@/services/resilience";

/** Says when there is no connection, or when what is on screen is a saved copy. */
export function ConnectionBanner() {
  const [offline, setOffline] = useState(!navigator.onLine);
  const [stale, setStale] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    const on = () => { setOffline(false); setStale(false); };
    const off = () => setOffline(true);
    const saved = () => setStale(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener(STALE_EVENT, saved);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener(STALE_EVENT, saved);
    };
  }, []);
  // The next page asks the server again, and says so itself if it has to use a copy.
  useEffect(() => setStale(false), [pathname]);

  if (!offline && !stale) return null;
  return (
    <div role="status" className="fixed inset-x-0 bottom-0 z-50 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
      {offline ? "You're offline. Saved information is shown; changes can't be sent yet." : "The connection is weak. Showing information saved earlier."}
    </div>
  );
}
