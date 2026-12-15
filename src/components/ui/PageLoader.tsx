import { Loader2 } from "lucide-react";

/** Shown while a page's code downloads. */
export const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center" role="status" aria-label="Loading">
    <Loader2 className="w-8 h-8 animate-spin text-primary" aria-hidden="true" />
  </div>
);
