import "dotenv/config";
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth.js";
import registrationsRouter from "./routes/registrations.js";
import patientsRouter from "./routes/patients.js";
import appointmentsRouter from "./routes/appointments.js";
import providersRouter from "./routes/providers.js";
import dashboardRouter from "./routes/dashboard.js";
import meRouter from "./routes/me.js";
import appRouter from "./routes/app.js";
import appSubmissionsRouter from "./routes/appSubmissions.js";
import directoryRouter from "./routes/directory.js";
import clientRouter from "./routes/client.js";
import partnerRouter from "./routes/partner.js";
import organisationsRouter from "./routes/organisations.js";
import adminRouter from "./routes/admin.js";
import adminMoneyRouter from "./routes/adminMoney.js";
import webhooksRouter from "./routes/webhooks.js";
import swaggerUi from "swagger-ui-express";
import { openapi } from "./lib/openapi.js";
import { ensureReferenceData } from "./lib/reference.js";
import { scheduleJobs } from "./lib/jobs.js";

const app = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = [
  process.env.FRONTEND_URL,
  "http://localhost:8080",
  "http://localhost:5173",
  "http://localhost:3000",
  "https://take-health-wellness.vercel.app",
  "takehealth://", // the mobile app
].filter(Boolean) as string[];

// Hosts whose subdomains are always allowed, so a preview/prod URL change or a
// missing FRONTEND_URL env var doesn't silently break the browser with a CORS
// failure ("Failed to fetch"). Covers Vercel deployments and Render.
const allowedOriginSuffixes = [".vercel.app", ".onrender.com"];

const isOriginAllowed = (origin: string) => {
  if (allowedOrigins.some((o) => origin.startsWith(o))) return true;
  try {
    const { hostname } = new URL(origin);
    return allowedOriginSuffixes.some(
      (suffix) => hostname === suffix.slice(1) || hostname.endsWith(suffix)
    );
  } catch {
    return false;
  }
};

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, Render health checks)
      if (!origin) return callback(null, true);
      if (isOriginAllowed(origin)) return callback(null, true);
      callback(new Error(`CORS: origin ${origin} not allowed`));
    },
    credentials: true,
  })
);

// Accounts are created only through /api/registrations (website) and /api/app/register
// (mobile app). Open sign-up would let someone claim another person's email before their
// registration is approved, and be linked to that person's records.
app.all("/api/auth/sign-up/*", (_req, res) => {
  res.status(403).json({ message: "Please register through the website or the app." });
});

// Better Auth must be mounted BEFORE express.json() so it can parse its own body
app.all("/api/auth/*", toNodeHandler(auth));

// Signed over the raw bytes, so it also comes before express.json()
app.use("/api/webhooks", webhooksRouter);

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Health check
app.get("/", (_req, res) => res.json({ status: "ok", service: "TakeHealth API", version: "1.0.0" }));
app.get("/health", (_req, res) => res.json({ status: "ok" }));

// Routes
app.use("/api/registrations", registrationsRouter);
app.use("/api/me", meRouter);
app.use("/api/app", appRouter);
app.use("/api/app-submissions", appSubmissionsRouter);
app.use("/api/patients", patientsRouter);
app.use("/api/appointments", appointmentsRouter);
app.use("/api/health-service-providers", providersRouter);
app.use("/api/dashboard", dashboardRouter);

// Facility ecosystem
app.use("/api/directory", directoryRouter);
app.use("/api/client", clientRouter);
app.use("/api/partner/organisations", organisationsRouter);
app.use("/api/partner", partnerRouter);
app.use("/api/admin/money", adminMoneyRouter);
app.use("/api/admin", adminRouter);

// API documentation
const spec = openapi();
app.get("/api-json", (_req, res) => res.json(spec));
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: "TakeHealth API" }));

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ message: "Route not found" });
});

// Global error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.message);
  res.status(500).json({ message: "Internal server error" });
});

// Starting lists (categories, requirements, plans), added once to a new database.
try {
  await ensureReferenceData();
} catch (err) {
  console.error("Could not add the starting lists:", (err as Error).message);
}
scheduleJobs();

app.listen(PORT, () => {
  console.log(`TakeHealth API running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
});

export default app;
