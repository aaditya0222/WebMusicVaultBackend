import type { Server } from "http";
import { closeConnections } from "./config";

// GRACEFUL SHUTDOWN — Render sends SIGTERM on every deploy/restart and gives
// ~30s to wrap up before SIGKILL. Without this, in-flight work is cut
// mid-step: a half-finished refresh-token rotation forces users to re-login
// after each deploy, and an upload/OTP write can leave DB + Redis state
// drifting apart.
//
// Wire once right after app.listen(): gracefulShutdown(server). Owns all
// signal/crash registration + the http drain; pool teardown itself lives in
// config.ts (closeConnections), matched with connectDb.
const gracefulShutdown = (server: Server): void => {
  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return; // SIGTERM + SIGINT (or repeats) → run once
    shuttingDown = true;
    console.log(`\n${signal} received — draining connections…`);

    // Terror timeout: never hang the platform's reboot waiting on a stuck
    // request. unref() so this timer alone can't keep the loop alive.
    setTimeout(() => {
      console.error("Shutdown timed out — forcing exit");
      process.exit(1);
    }, 25_000).unref();

    // 1) Stop accepting NEW requests; keep the open sockets draining.
    // 2) Then release the connection pools.
    server.close(async () => {
      await closeConnections();
      console.log("Shutdown complete");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT")); // Ctrl+C locally
  // Uncaught crash (unhandled rejection etc.) — same drain path, but exit
  // with a failure code so the platform counts it as a crash, not a deploy.
  process.on("uncaughtException", (err) => {
    console.error("Uncaught exception:", err);
    shutdown("uncaughtException");
  });
  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled rejection:", reason);
    shutdown("unhandledRejection");
  });
};

export default gracefulShutdown;
