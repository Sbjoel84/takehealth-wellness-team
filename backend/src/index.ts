import "dotenv/config";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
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
import { adminPlanOrders, appPlanOrders } from "./routes/planOrders.js";
import { adminDocuments, myDocuments } from "./routes/documents.js";
import { adminMessages, myMessages } from "./routes/messages.js";
import enquiriesRouter from "./routes/enquiries.js";
import { publicCatalog } from "./lib/catalog.js";
import { isOriginAllowed } from "./lib/origins.js";
import { failedAttemptLimit, publicFormLimit } from "./lib/rateLimit.js";
import { secureStoredPasswords, setUpAdmin } from "./lib/accounts.js";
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
import { protectSyncLog } from "./fitdesk/afit.js";
import opsRequestRouter from "./fitdesk/ops/requestRoutes.js";
import opsDepartmentRouter, { ensureDepartments } from "./fitdesk/ops/departmentRoutes.js";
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
import { ensureReferenceData } from "./lib/reference.js";
import { scheduleJobs } from "./lib/jobs.js";

const app = express();
const PORT = process.env.PORT || 5000;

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
app.get(["/health", "/api/health"], (_req, res) => res.json({ status: "ok" }));
// Separate from /health: restarting the server would not fix a database that is down.
app.get("/health/database", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    console.error("Database check failed:", (err as Error).message);
    res.status(503).json({ status: "error", database: "unavailable" });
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
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.message);
  res.status(500).json({ message: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`TakeHealth API running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
});

// After listening, so a visitor who wakes the server does not wait for this as well.
// None of it may stop the server.
await secureStoredPasswords().catch((err) => console.error("Securing passwords failed:", err));
await setUpAdmin().catch((err) => console.error("Admin set-up failed:", err));
// Starting lists (categories, requirements, plans), added once to a new database.
await ensureReferenceData().catch((err) =>
  console.error("Could not add the starting lists:", (err as Error).message),
);
await protectSyncLog().catch((err) => console.error("Could not protect the AFit sync log:", (err as Error).message));
await ensureDepartments().catch((err) => console.error("Could not add the departments:", (err as Error).message));
scheduleJobs();

export default app;
