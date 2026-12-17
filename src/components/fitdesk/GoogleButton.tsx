import { useState } from "react";
import { Button } from "@/components/ui/button";
import { errorText, post } from "@/services/ecosystem";

/** Shown only on sites built with VITE_GOOGLE_SIGNIN=true, and works only for existing accounts. */
export function GoogleButton() {
  const [error, setError] = useState<string | null>(null);
  if (import.meta.env.VITE_GOOGLE_SIGNIN !== "true") return null;
  const start = async () => {
    setError(null);
    try {
      const out = await post<{ url?: string }>("/api/auth/sign-in/social", {
        provider: "google",
        callbackURL: `${window.location.origin}/auth/google`,
        errorCallbackURL: `${window.location.origin}/auth/google`,
      });
      if (!out.url) throw new Error("no url");
      window.location.assign(out.url);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="mt-4 space-y-2">
      <Button type="button" variant="outline" className="w-full" onClick={start}>Continue with Google</Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
