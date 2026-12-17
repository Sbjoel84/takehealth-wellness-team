import { forgetRoute, serverBase, sessionBase } from "./server";
import { backoffMs, forgetCopies, retryKey, savedCopy, saveCopy } from "./resilience";

// ─── Centralised API Service ──────────────────────────────────────────────────
// Single source of truth for all HTTP calls.

const REQUEST_TIMEOUT_MS = 90_000; // 90 s — enough for a Render cold start
/** Shorter for requests that are safe to repeat: a hung connection is better dropped and retried. */
const RETRIABLE_TIMEOUT_MS = 45_000;
const MAX_RETRIES = 4;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ─── Typed error ──────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public data?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// ─── Token helpers ────────────────────────────────────────────────────────────

export const getToken = (): string | undefined =>
  localStorage.getItem("token") ?? undefined;

const clearSession = () => {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  forgetCopies();
};

// ─── Status-specific messages ─────────────────────────────────────────────────

const STATUS_MESSAGES: Record<number, string> = {
  400: "Invalid request data.",
  403: "Permission denied.",
  404: "Resource not found.",
  409: "Conflict — resource already exists.",
  422: "Validation failed.",
  429: "Too many requests. Please slow down.",
  500: "Server error. Please try again later.",
  502: "Bad gateway. The server is temporarily unavailable.",
  503: "Service unavailable. Please try again later.",
};

// ─── Core request ─────────────────────────────────────────────────────────────

export const apiRequest = async <T = unknown>(
  endpoint: string,
  method = "GET",
  data?: unknown,
  token?: string
): Promise<T> => {
  const reading = method === "GET";
  if (!navigator.onLine) {
    const copy = reading ? savedCopy<T>(endpoint) : undefined;
    if (copy !== undefined) return copy;
    throw new ApiError("You are offline. Please check your connection.", 0);
  }

  const body = data != null ? JSON.stringify(data) : undefined;
  // The server remembers answers by this key. Sign-in is left out: repeating it changes nothing.
  const once = reading || endpoint.startsWith("/api/auth/") ? null : retryKey(method, endpoint, body ?? "");
  const retriable = reading || !!once || endpoint === "/api/auth/sign-in/email";

  const authToken = token ?? getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    ...(once ? { "Idempotency-Key": once.key } : {}),
  };

  const send = async (base: string) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), retriable ? RETRIABLE_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
    try {
      return await fetch(`${base}${endpoint}`, { method, headers, credentials: "include", body, signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }
  };

  for (let attempt = 0; ; attempt++) {
    const last = !retriable || attempt >= MAX_RETRIES;
    let res: Response;
    try {
      // The code step of two-step sign-in needs a cookie, which only works through our own address.
      res = await send(endpoint.startsWith("/api/auth/two-factor/verify-") ? sessionBase() ?? (await serverBase()) : await serverBase());
    } catch (err) {
      forgetRoute();
      if (!last) {
        await sleep(backoffMs(attempt, null));
        continue;
      }
      const copy = reading ? savedCopy<T>(endpoint) : undefined;
      if (copy !== undefined) return copy;
      if ((err as Error).name === "AbortError") {
        throw new ApiError("The connection is very slow and the request timed out. Please try again.", 408);
      }
      throw new ApiError("Unable to reach the server. Please check your connection and try again.", 0);
    }

    // Busy or restarting: wait and ask again.
    if (!last && [502, 503, 504].includes(res.status)) {
      await sleep(backoffMs(attempt, res.headers.get("retry-after")));
      continue;
    }

    // Persist Better Auth's bearer token so sessions survive blocked
    // third-party cookies in cross-domain deployments.
    const authTokenFromResponse = res.headers.get("set-auth-token");
    if (authTokenFromResponse) {
      localStorage.setItem("token", authTokenFromResponse);
    }

    // Handle 401 — only redirect when there was an active session to expire.
    // If there was never a session (e.g. dev mode, no credentials) just throw so
    // pages can show an empty state instead of bouncing the user to login.
    // Sign-in/sign-up 401s mean wrong credentials, not an expired session, so
    // surface the server's own message (e.g. "Invalid email or password").
    if (res.status === 401) {
      const body = await res.json().catch(() => null);
      const serverMessage = (body as { message?: string } | null)?.message;
      const isCredentialCheck = ["/api/auth/sign-in", "/api/auth/sign-up", "/api/auth/two-factor/"].some((p) => endpoint.startsWith(p));
      once?.settle();
      if (isCredentialCheck) {
        throw new ApiError(serverMessage || "Invalid email or password.", 401, body);
      }
      const hadSession = !!(localStorage.getItem("token") || localStorage.getItem("user"));
      clearSession();
      if (hadSession) {
        window.location.href = "/login";
        throw new ApiError("Session expired. Please log in again.", 401, body);
      }
      throw new ApiError(serverMessage || "Please log in to continue.", 401, body);
    }

    // Parse body (guard against empty responses e.g. 204 No Content)
    let result: unknown;
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json") && res.status !== 204) {
      result = await res.json();
    } else {
      result = null;
    }

    const code = (result as { code?: string } | null)?.code;
    // Still working on the first copy of this request.
    if (!last && res.status === 409 && code === "IN_PROGRESS") {
      await sleep(backoffMs(attempt, res.headers.get("retry-after")));
      continue;
    }
    // Keep the key while we don't know the outcome.
    if (res.status < 500 && res.status !== 429 && code !== "IN_PROGRESS") once?.settle();

    if (!res.ok) {
      const copy = reading && [502, 503, 504].includes(res.status) ? savedCopy<T>(endpoint) : undefined;
      if (copy !== undefined) return copy;
      if (code === "MFA_REQUIRED" && window.location.pathname !== "/security") window.location.assign("/security");
      const serverMessage = (result as { message?: string })?.message;
      const fallback = STATUS_MESSAGES[res.status] ?? `Request failed (${res.status})`;
      throw new ApiError(serverMessage || fallback, res.status, result);
    }

    if (reading) saveCopy(endpoint, result);

    // Dev-mode logging
    if (import.meta.env.DEV) {
      console.debug(`[API] ${method} ${endpoint} →`, res.status);
    }

    return result as T;
  }
};
