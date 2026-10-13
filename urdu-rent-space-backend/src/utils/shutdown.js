const mongoose = require('mongoose');

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10000;
// mongoose.connection.close() won't abandon an in-flight connection attempt
// — if SIGTERM arrives while still connecting, it waits for that attempt to
// settle first, which is bounded by serverSelectionTimeoutMS (10s in
// config/database.js), not by anything shutdown.js controls. Race it
// against a short timeout instead of letting that push docker stop toward
// its 10s grace period.
const MONGO_CLOSE_TIMEOUT_MS = 3000;

const closeMongoWithTimeout = () =>
  Promise.race([
    mongoose.connection.close(),
    new Promise((resolve) => setTimeout(resolve, MONGO_CLOSE_TIMEOUT_MS))
  ]);

let shuttingDown = false;

const isShuttingDown = () => shuttingDown;

/**
 * Registers one idempotent shutdown routine for SIGTERM/SIGINT and fatal
 * errors, replacing the separate handlers that used to live in server.js and
 * config/database.js (which raced each other and had no timeout).
 */
const registerShutdown = ({ server, io }) => {
  const timeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS) || DEFAULT_SHUTDOWN_TIMEOUT_MS;

  const shutdown = (signal, exitCode) => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`${signal} received. Shutting down gracefully...`);

    const forceExitTimer = setTimeout(() => {
      console.error(`Shutdown did not complete within ${timeoutMs}ms; forcing exit.`);
      process.exit(1);
    }, timeoutMs);

    io?.close();

    server.close(async () => {
      try {
        await closeMongoWithTimeout();
      } catch (err) {
        console.error('Error closing MongoDB connection during shutdown:', err.message);
      } finally {
        clearTimeout(forceExitTimer);
        console.log('Process terminated');
        process.exit(exitCode);
      }
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));

  process.on('unhandledRejection', (err) => {
    console.error('Unhandled Rejection:', err);
    shutdown('unhandledRejection', 1);
  });

  process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
    shutdown('uncaughtException', 1);
  });
};

module.exports = { registerShutdown, isShuttingDown };
