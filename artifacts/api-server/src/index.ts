import app from "./app";
import { pool } from "@workspace/db";
import { logger } from "./lib/logger";
import { startCleanupJob, waitForCleanupJob } from "./routes/maps/hazards.js";
import { scheduleProdSmokeCheck } from "./lib/prodSmokeCheck";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Prune expired hazards every 30 minutes so stale records don't accumulate
  // overnight when no one is actively requesting the hazard feed.
  const cleanupJob = startCleanupJob();

  let shutdown: Promise<void> | undefined;
  const gracefulShutdown = (signal: NodeJS.Signals): Promise<void> => {
    shutdown ??= (async () => {
      logger.info({ signal }, "Graceful shutdown started");
      clearInterval(cleanupJob);
      await waitForCleanupJob(cleanupJob);
      await new Promise<void>((resolve, reject) => {
        server.close((closeError) => (closeError ? reject(closeError) : resolve()));
      });
      await pool.end();
      logger.info({ signal }, "Graceful shutdown complete");
    })();
    return shutdown;
  };

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      void gracefulShutdown(signal)
        .then(() => process.exit(0))
        .catch((shutdownError) => {
          logger.error({ err: shutdownError, signal }, "Graceful shutdown failed");
          process.exit(1);
        });
    });
  }

  // Post-publish smoke-check: probe the live prod sign-up/onboard endpoints
  // shortly after boot so a broken publish shows up in the deployment logs
  // immediately. No-op outside production.
  scheduleProdSmokeCheck();
});
