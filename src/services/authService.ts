import { apiRequest } from "./api";
import { forgetCopies } from "./resilience";
import { serverBase, sessionBase } from "./server";

/** The password was right, and a code from the person's authenticator app is now needed. */
export class TwoFactorRequired extends Error {}

export const authService = {
  /** The second step. A backup code works when the phone is lost. */
  async verifyCode(code: string) {
    const backup = !/^\d{6}$/.test(code);
    const data = await apiRequest<{ token: string; user: Record<string, unknown> }>(
      `/api/auth/two-factor/${backup ? "verify-backup-code" : "verify-totp"}`,
      "POST",
      { code }
    );
    localStorage.setItem("token", data.token);
    localStorage.setItem("user", JSON.stringify(data.user));
    return data;
  },

  async login(credentials: { email: string; password: string }) {
    const body = { ...credentials, rememberMe: true };
    const data = await apiRequest<{ token: string | null; user: Record<string, unknown>; twoFactorRedirect?: boolean }>(
      "/api/auth/sign-in/email",
      "POST",
      body
    );
    if (data.twoFactorRedirect) {
      // Ask again through the website's own address, so the browser keeps the cookie the code
      // step needs. Only people with two-step sign-in pay for this second request.
      const own = sessionBase();
      if (own !== null && own !== (await serverBase())) {
        await fetch(`${own}/api/auth/sign-in/email`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      }
      throw new TwoFactorRequired();
    }
    if (data.token) localStorage.setItem("token", data.token);
    if (data.user) localStorage.setItem("user", JSON.stringify(data.user));
    return data;
  },

  async register(payload: { name: string; email: string; password: string }) {
    const data = await apiRequest<{ token: string | null; user: Record<string, unknown> }>(
      "/api/auth/sign-up/email",
      "POST",
      { ...payload, rememberMe: true }
    );
    if (data.token) localStorage.setItem("token", data.token);
    if (data.user) localStorage.setItem("user", JSON.stringify(data.user));
    return data;
  },

  async logout() {
    try {
      await apiRequest("/api/auth/sign-out", "POST");
    } finally {
      // Sign this browser out even when the server can't be reached.
      this.clearStoredAuth();
    }
  },

  /** The signed-in user according to the server, or null when the session has ended. */
  async getCurrentUser() {
    const session = await apiRequest<{ user: Record<string, unknown> } | null>("/api/auth/get-session");
    return session?.user ?? null;
  },

  async changePassword(data: { currentPassword: string; newPassword: string }) {
    return apiRequest("/api/auth/change-password", "POST", data);
  },

  getStoredUser<T = unknown>(): T | null {
    try {
      const raw = localStorage.getItem("user");
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },

  getStoredToken(): string | null {
    return localStorage.getItem("token");
  },

  getStoredAuth() {
    return {
      user: this.getStoredUser(),
      token: this.getStoredToken(),
    };
  },

  storeAuthData(response: { token?: string | null; user?: unknown }) {
    if (response.token) localStorage.setItem("token", response.token);
    if (response.user)  localStorage.setItem("user", JSON.stringify(response.user));
  },

  clearStoredAuth() {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    forgetCopies();
  },
};

export default authService;
