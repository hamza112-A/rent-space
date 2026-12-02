const prisma = require('../config/prisma');
const logger = require('./logger');

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10000;
// Race the disconnect against a short timeout instead of letting a stuck
// connection push `docker stop` toward its own grace period.
const DB_CLOSE_TIMEOUT_MS = 3000;

const closeDbWithTimeout = () =>
  Promise.race([
    prisma.$disconnect(),
    new Promise((resolve) => setTimeout(resolve, DB_CLOSE_TIMEOUT_MS))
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

    logger.info(`${signal} received. Shutting down gracefully...`);

    const forceExitTimer = setTimeout(() => {
      logger.error(`Shutdown did not complete within ${timeoutMs}ms; forcing exit.`);
      process.exit(1);
    }, timeoutMs);

    io?.close();

    server.close(async () => {
      try {
        await closeDbWithTimeout();
      } catch (err) {
        logger.error({ err: err.message }, 'Error closing database connection during shutdown');
      } finally {
        clearTimeout(forceExitTimer);
        logger.info('Process terminated');
        process.exit(exitCode);
      }
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));

  process.on('unhandledRejection', (err) => {
    logger.error({ err }, 'Unhandled Rejection');
    shutdown('unhandledRejection', 1);
  });

  process.on('uncaughtException', (err) => {
    logger.error({ err }, 'Uncaught Exception');
    shutdown('uncaughtException', 1);
  });
};

module.exports = { registerShutdown, isShuttingDown };
