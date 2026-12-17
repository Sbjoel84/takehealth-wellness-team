import "dotenv/config";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth.js";
import registrationsRouter from "./routes/registrations.js";
import patientsRouter from "./routes/patients.js";
import fitdeskPeopleRouter from "./fitdesk/peopleRoutes.js";
import fitdeskFloorRouter from "./fitdesk/floorRoutes.js";
import fitdeskCommsRouter from "./fitdesk/commsRoutes.js";
import appointmentsRouter from "./routes/appointments.js";
import providersRouter from "./routes/providers.js";
import dashboardRouter from "./routes/dashboard.js";
import meRouter from "./routes/me.js";
import appRouter from "./routes/app.js";
import appSubmissionsRouter from "./routes/appSubmissions.js";
import { adminPlanOrders, appPlanOrders } from "./routes/planOrders.js";
import { adminDocuments, myDocuments } from "./routes/documents.js";
import { adminMessages, myMessages } from "./routes/messages.js";
import enquiriesRouter from "./routes/enquiries.js";
import { publicCatalog } from "./lib/catalog.js";
import { isOriginAllowed } from "./lib/origins.js";
import { failedAttemptLimit, publicFormLimit } from "./lib/rateLimit.js";
import { prisma } from "./db.js";
import directoryRouter from "./routes/directory.js";
import clientRouter from "./routes/client.js";
import partnerRouter from "./routes/partner.js";
import organisationsRouter from "./routes/organisations.js";
import fitdeskRouter from "./fitdesk/routes.js";
import fitdeskMembershipRouter from "./fitdesk/membershipRoutes.js";
import fitdeskDashboardRouter from "./fitdesk/dashboardRoutes.js";
import fitdeskAssessmentRouter from "./fitdesk/assessmentRoutes.js";
import fitdeskTrainerRouter from "./fitdesk/trainerRoutes.js";
import fitdeskWorkoutRouter from "./fitdesk/workoutRoutes.js";
import fitdeskAfitRouter from "./fitdesk/afitRoutes.js";
import opsRequestRouter from "./fitdesk/ops/requestRoutes.js";
import opsDepartmentRouter from "./fitdesk/ops/departmentRoutes.js";
import opsExpenseRouter from "./fitdesk/ops/expenseRoutes.js";
import opsInventoryRouter from "./fitdesk/ops/inventoryRoutes.js";
import opsNotificationRouter from "./fitdesk/ops/notificationRoutes.js";
import opsReportRouter from "./fitdesk/ops/reportRoutes.js";
import fitdeskMemberRouter from "./fitdesk/memberRoutes.js";
import adminRouter from "./routes/admin.js";
import adminMoneyRouter from "./routes/adminMoney.js";
import webhooksRouter from "./routes/webhooks.js";
import swaggerUi from "swagger-ui-express";
import { openapi } from "./lib/openapi.js";
import { log, reportError, requestLog } from "./lib/observability.js";
import { limitInFlight } from "./lib/overload.js";
import { idempotency } from "./lib/idempotency.js";
import accountDataRouter from "./routes/accountData.js";

const app = express();

app.use(requestLog);

// Version 1 of the API. Old copies of the app keep calling the address they were built with, so
// /api and /api/v1 are the same thing. A change that would break them goes under /api/v2.
app.use((req, res, next) => {
  if (/^\/api\/v1(\/|\?|$)/.test(req.url)) {
    req.url = req.url.replace(/^\/api\/v1/, "/api");
    req.originalUrl = req.url;
  }
  res.setHeader("API-Version", "1");
  next();
});

app.use(
  helmet({
    // The website and the app show service photos served from here.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

app.use(
  cors({
    // Requests with no origin come from the mobile app, curl and Render's health checks.
    origin: (origin, callback) => callback(null, !origin || isOriginAllowed(origin)),
    credentials: true,
    exposedHeaders: ["set-auth-token", "Retry-After", "X-Request-Id", "Idempotent-Replay", "API-Version"],
  })
);

// After CORS, so a browser can read the "try again" answer.
app.use(limitInFlight());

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
app.use("/api", idempotency);

// Health check
app.get("/", (_req, res) => res.json({ status: "ok", service: "TakeHealth API", version: "1.0.0" }));
app.get(["/health", "/api/health"], (_req, res) => res.json({ status: "ok" }));
// Separate from /health: restarting the server would not fix a database that is down.
app.get("/health/database", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    log("error", "database check failed", { error: (err as Error).message });
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

// For uptime monitors and the host: can this copy serve people right now?
app.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", release: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null });
  } catch {
    res.status(503).json({ status: "error" });
  }
});

// Service photos for the mobile app
app.use(
  "/images",
  express.static(fileURLToPath(new URL("../public/images", import.meta.url)), { maxAge: "1d" })
);

// Routes
app.use("/api/registrations", registrationsRouter);
app.use("/api/me/documents", myDocuments);
app.use("/api/me/messages", myMessages);
app.use("/api/account", accountDataRouter);
app.use("/api/me", meRouter);
app.use("/api/documents", adminDocuments);
app.use("/api/messaging", adminMessages);
app.use("/api/enquiries", enquiriesRouter);
app.get("/api/services", (_req, res) => {
  res.set("Cache-Control", "public, max-age=300").json(publicCatalog);
});
app.use("/api/app/plan-orders", appPlanOrders); // before /api/app, which would catch it
app.use("/api/plan-orders", adminPlanOrders);
app.use("/api/app", appRouter);
app.use("/api/app-submissions", appSubmissionsRouter);
app.use("/api/patients", patientsRouter);
app.use("/api/appointments", appointmentsRouter);
app.use("/api/health-service-providers", providersRouter);
app.use("/api/dashboard", dashboardRouter);

// Facility ecosystem
app.use("/api/directory", directoryRouter);
app.use("/api/client", clientRouter);
app.post("/api/partner/account", publicFormLimit()); // the one public form in this group
app.use("/api/partner/organisations", organisationsRouter);
app.use("/api/partner", partnerRouter);
// FitDesk
app.use(["/api/fitdesk/kiosk", "/api/fitdesk/gate/scan"], failedAttemptLimit());
app.use("/api/fitdesk", fitdeskRouter);
app.use("/api/fitdesk", fitdeskPeopleRouter);
app.use("/api/fitdesk", fitdeskFloorRouter);
app.use("/api/fitdesk", fitdeskCommsRouter);
app.use("/api/fitdesk", fitdeskMembershipRouter);
app.use("/api/fitdesk", fitdeskDashboardRouter);
app.use("/api/fitdesk", fitdeskMemberRouter);
app.use("/api/fitdesk", fitdeskAssessmentRouter);
app.use("/api/fitdesk", fitdeskTrainerRouter);
app.use("/api/fitdesk", fitdeskWorkoutRouter);
app.use("/api/fitdesk", fitdeskAfitRouter);
for (const router of [opsRequestRouter, opsDepartmentRouter, opsExpenseRouter, opsInventoryRouter, opsNotificationRouter, opsReportRouter]) {
  app.use("/api/fitdesk", router);
}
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
app.use((err: Error & { status?: number }, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Badly formed or oversized input is the caller's mistake, not a fault of ours.
  if (err.status && err.status < 500) {
    res.status(err.status).json({ message: "The request could not be read." });
    return;
  }
  res.locals.reported = true;
  reportError(err, { requestId: res.locals.requestId, route: req.path });
  res.status(500).json({ message: "Internal server error", requestId: res.locals.requestId });
});

export default app;
