// ─── Coping with bad networks ─────────────────────────────────────────────────

const RETRY_KEY_MS = 10 * 60 * 1000;

/** A short fingerprint, so passwords and other details are never kept as they are. */
function fingerprint(text: string) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${text.length}`;
}

const pending = new Map<string, { key: string; at: number }>();

/**
 * The same action keeps the same key until the server has answered it, so pressing "Pay" again
 * after a lost connection cannot pay twice.
 */
export function retryKey(method: string, endpoint: string, body: string) {
  const action = `${method} ${endpoint} ${fingerprint(body)}`;
  const earlier = pending.get(action);
  const key = earlier && Date.now() - earlier.at < RETRY_KEY_MS ? earlier.key : crypto.randomUUID();
  pending.set(action, { key, at: earlier?.key === key ? earlier.at : Date.now() });
  return { key, settle: () => void pending.delete(action) };
}

/** How long to wait before try number `attempt` + 1: what the server asked for, else longer each time. */
export function backoffMs(attempt: number, retryAfter: string | null) {
  const asked = Number(retryAfter);
  const base = asked > 0 ? asked * 1000 : 1000 * 2 ** attempt;
  // The random part stops thousands of phones all coming back in the same second.
  return Math.min(base, 30_000) + Math.random() * 1000;
}

// ─── Saved copies to show without a connection ────────────────────────────────

// Only what is safe to leave on a phone. Never health readings, messages or appointments.
const KEEP = [
  /^\/api\/services$/,
  /^\/api\/directory\/(?!.*slots)/,
  /^\/api\/fitdesk\/me$/,
  /^\/api\/fitdesk\/me\/(membership|overview|workouts|calendar)/,
  /^\/api\/fitdesk\/announcements$/,
];
const PREFIX = "offline:";
export const STALE_EVENT = "api:stale";

const owner = () => {
  try {
    return (JSON.parse(localStorage.getItem("user") ?? "null") as { id?: string } | null)?.id ?? "anyone";
  } catch {
    return "anyone";
  }
};
const slot = (path: string) => `${PREFIX}${owner()}:${path}`;
const keeps = (path: string) => KEEP.some((r) => r.test(path));

export function saveCopy(path: string, value: unknown) {
  if (!keeps(path)) return;
  try {
    localStorage.setItem(slot(path), JSON.stringify(value));
  } catch {
    /* storage full or turned off */
  }
}

/** The last good answer, or undefined. Tells the page it is looking at saved data. */
export function savedCopy<T>(path: string): T | undefined {
  if (!keeps(path)) return undefined;
  const raw = localStorage.getItem(slot(path));
  if (raw == null) return undefined;
  window.dispatchEvent(new Event(STALE_EVENT));
  return JSON.parse(raw) as T;
}

export function forgetCopies() {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PREFIX)) localStorage.removeItem(key);
  }
}
