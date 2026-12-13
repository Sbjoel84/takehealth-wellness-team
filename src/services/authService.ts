import { apiRequest } from "./api";

export const authService = {
  async login(credentials: { email: string; password: string }) {
    const data = await apiRequest<{ token: string | null; user: Record<string, unknown> }>(
      "/api/auth/sign-in/email",
      "POST",
      { ...credentials, rememberMe: true }
    );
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
  },
};

export default authService;
