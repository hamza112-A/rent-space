const prisma = require('./prisma');
const logger = require('../utils/logger');

const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 5000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const connectDB = async (attempt = 1) => {
  try {
    await prisma.$connect();
    logger.info('Postgres connected (Prisma)');
  } catch (error) {
    logger.error({ err: error.message, attempt, maxRetries: MAX_RETRIES }, 'Database connection failed');

    if (attempt >= MAX_RETRIES) {
      logger.error('Giving up after max retries. Exiting so the process can be restarted.');
      process.exit(1);
    }

    // Transient network issues on cold starts are common — retry with a
    // fixed backoff instead of crashing the whole server on the first hiccup.
    await sleep(RETRY_DELAY_MS);
    return connectDB(attempt + 1);
  }
};

module.exports = connectDB;
