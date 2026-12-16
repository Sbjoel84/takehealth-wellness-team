import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { errorText, get } from "@/services/ecosystem";

/** Loads a path and reloads on request. Null waits: nothing is fetched. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const latest = useRef(path);

  const reload = useCallback(async () => {
    latest.current = path;
    if (path === null) return;
    setLoading(true);
    setError(null);
    try {
      const result = await get<T>(path);
      // A slower answer to an earlier search must not replace this one.
      if (latest.current === path) setData(result);
    } catch (err) {
      if (latest.current === path) setError(errorText(err));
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
