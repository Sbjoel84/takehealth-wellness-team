import "dotenv/config";
import app from "./app.js";
import { prisma } from "./db.js";
import { secureStoredPasswords, setUpAdmin } from "./lib/accounts.js";
import { ensureReferenceData } from "./lib/reference.js";
import { scheduleJobs } from "./lib/jobs.js";
import { flushErrors, log, reportError, startErrorTracking } from "./lib/observability.js";
import { protectSyncLog } from "./fitdesk/afit.js";
import { ensureDepartments } from "./fitdesk/ops/departmentRoutes.js";

const PORT = process.env.PORT || 5000;

await startErrorTracking().catch((err) => log("error", "error tracking did not start", { error: (err as Error).message }));

const server = app.listen(PORT, () => {
  log("info", "TakeHealth API running", { port: PORT, environment: process.env.APP_ENV || process.env.NODE_ENV || "development" });
});
// Longer than the load balancer's idle time, or it reuses a connection just as we close it.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

// A release or a scale-down: stop taking new requests and let the running ones finish.
let stopping = false;
const stop = (reason: string, code: number) => {
  if (stopping) return;
  stopping = true;
  log("info", "stopping", { reason });
  setTimeout(() => process.exit(code), 25_000).unref();
  server.close(() => {
    void Promise.allSettled([prisma.$disconnect(), flushErrors()]).then(() => process.exit(code));
  });
  server.closeIdleConnections();
};
process.on("SIGTERM", () => stop("SIGTERM", 0));
process.on("SIGINT", () => stop("SIGINT", 0));
process.on("unhandledRejection", (err) => reportError(err, { where: "unhandledRejection" }));
process.on("uncaughtException", (err) => {
  // The process is in an unknown state now, so it restarts.
  reportError(err, { where: "uncaughtException" });
  stop("uncaughtException", 1);
});

// After listening, so a visitor who wakes the server does not wait for this as well.
// None of it may stop the server.
await secureStoredPasswords().catch((err) => reportError(err, { where: "securing passwords" }));
await setUpAdmin().catch((err) => reportError(err, { where: "admin set-up" }));
// Starting lists (categories, requirements, plans), added once to a new database.
await ensureReferenceData().catch((err) => reportError(err, { where: "starting lists" }));
await protectSyncLog().catch((err) => reportError(err, { where: "AFit sync log" }));
await ensureDepartments().catch((err) => reportError(err, { where: "departments" }));
// Set RUN_JOBS=false on web copies when a separate worker runs the hourly checks.
if (process.env.RUN_JOBS !== "false") scheduleJobs();

export default app;
