import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { errorText, get } from "@/services/ecosystem";

/**
 * The last answers for pages that are the same for everyone, shown at once while a fresh copy
 * loads. Never personal data, and never free times, which must be current to be booked.
 */
const recent = new Map<string, unknown>();
const isShared = (path: string) => path.startsWith("/api/directory/") && !path.includes("/slots");

/** Loads a path and reloads on request. Null waits: nothing is fetched. */
export function useLoad<T>(path: string | null) {
  const saved = path === null ? undefined : (recent.get(path) as T | undefined);
  const [data, setData] = useState<T | null>(saved ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null && saved === undefined);
  const latest = useRef(path);

  const reload = useCallback(async () => {
    latest.current = path;
    if (path === null) return;
    const known = recent.get(path) as T | undefined;
    if (known !== undefined) setData(known);
    setLoading(known === undefined);
    setError(null);
    try {
      const result = await get<T>(path);
      if (isShared(path)) recent.set(path, result);
      // A slower answer to an earlier search must not replace this one.
      if (latest.current === path) setData(result);
    } catch (err) {
      // With a recent copy on screen, a failed refresh is not worth replacing it with an error.
      if (latest.current === path && known === undefined) setError(errorText(err));
    } finally {
      if (latest.current === path) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}

/** Runs something that changes data: one at a time, saying how it went. */
export function useAction() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      if (done) toast({ title: done });
      return true;
    } catch (err) {
      toast({ title: "Not done", description: errorText(err), variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
