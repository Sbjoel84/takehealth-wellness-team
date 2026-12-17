/** The hourly checks on their own, for when web copies run with RUN_JOBS=false. */
import "dotenv/config";
import { runJobs } from "./lib/jobs.js";
import { log, reportError, startErrorTracking } from "./lib/observability.js";

await startErrorTracking();
const run = () => runJobs().then((r) => log("info", "checks done", r), (err) => reportError(err, { where: "worker" }));
await run();
setInterval(run, 60 * 60 * 1000);
