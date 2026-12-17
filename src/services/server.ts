// ─── Which way to the server ──────────────────────────────────────────────────

// The live address is fixed here on purpose: a VITE_API_URL left over in the hosting
// settings once sent every live login and registration to a retired server.
const DIRECT = "https://takehealth-wellness-team-backend.onrender.com";

// Some networks can't reach onrender.com at all, and requests there hang until they time
// out. vercel.json passes /api on to the same server through this website's own address.
const VIA_WEBSITE = "";

// A staging copy of the website talks to the staging server. The setting is ignored on the live
// address, so a value left in the hosting settings cannot send real visitors elsewhere.
const LIVE_HOSTS = ["takehealthglobal.com", "www.takehealthglobal.com", "takehealth-wellness-team.vercel.app"];
const isLive = () => LIVE_HOSTS.includes(window.location.hostname);
const staging = () => (isLive() ? undefined : (import.meta.env.VITE_STAGING_API_URL as string | undefined));

/** The website's own address when it passes /api on, so that sign-in cookies are first-party. */
export const sessionBase = () => (isLive() ? VIA_WEBSITE : null);

/** How long the direct way gets on its own. It is preferred because it is one step shorter. */
const HEAD_START_MS = 2_500;
/** Enough for the server to wake up. */
const GIVE_UP_MS = 90_000;
const REMEMBERED = "serverRoute";

let chosen: string | null = null;
let finding: Promise<string> | null = null;

async function answers(base: string, signal: AbortSignal) {
  const res = await fetch(`${base}/api/health`, { cache: "no-store", credentials: "omit", signal });
  // Checks the body, because a host without the /api rule answers with the home page.
  if ((await res.json())?.status !== "ok") throw new Error("Not the TakeHealth server");
  return base;
}

/** Tries both ways and settles on the first that answers. Also wakes a sleeping server. */
export async function findRoute(): Promise<string> {
  const abort = new AbortController();
  const timers: ReturnType<typeof setTimeout>[] = [setTimeout(() => abort.abort(), GIVE_UP_MS)];
  const direct = answers(DIRECT, abort.signal);
  const viaWebsite = new Promise<void>((go) => {
    timers.push(setTimeout(go, HEAD_START_MS));
    direct.catch(() => go());
  }).then(() => answers(VIA_WEBSITE, abort.signal));
  try {
    chosen = await Promise.any([direct, viaWebsite]);
    sessionStorage.setItem(REMEMBERED, chosen);
    return chosen;
  } catch {
    // Neither answered. The request itself then reports the problem.
    return DIRECT;
  } finally {
    timers.forEach(clearTimeout);
    abort.abort();
  }
}

/** What to put in front of an /api path. */
export async function serverBase(): Promise<string> {
  // In development the Vite proxy forwards /api. Set VITE_BACKEND_PROXY to choose where to.
  if (import.meta.env.DEV) return "";
  const test = staging();
  if (test) return test.replace(/\/+$/, "");
  chosen ??= sessionStorage.getItem(REMEMBERED);
  if (chosen !== null) return chosen;
  finding ??= findRoute().finally(() => {
    finding = null;
  });
  return finding;
}

/** The way in use stopped working, for example after changing networks. */
export function forgetRoute() {
  chosen = null;
  sessionStorage.removeItem(REMEMBERED);
}
