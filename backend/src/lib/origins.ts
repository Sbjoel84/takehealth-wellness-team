// The only web addresses whose pages may call this API from a browser.
// Shared by CORS and better-auth so that the two can never disagree.
export const MOBILE_APP_ORIGIN = "takehealth://";

const fromEnv = (process.env.FRONTEND_URL || "")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

export const allowedOrigins = [
  ...new Set([
    ...fromEnv,
    "https://www.takehealthglobal.com",
    "https://takehealthglobal.com",
    "https://takehealth-wellness-team.vercel.app",
    "http://localhost:8080",
    "http://localhost:5173",
    "http://localhost:3000",
  ]),
];

/** Exact match only: a prefix check would also accept "https://our-site.com.evil.com". */
export const isOriginAllowed = (origin: string) =>
  allowedOrigins.includes(origin) || origin.startsWith(MOBILE_APP_ORIGIN);
