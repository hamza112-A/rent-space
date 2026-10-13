const mongoose = require('mongoose');
const logger = require('../utils/logger');

const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 5000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const connectDB = async (attempt = 1) => {
  try {
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    });

    logger.info(`MongoDB Connected: ${conn.connection.host}`);

    mongoose.connection.on('error', (err) => {
      logger.error({ err }, 'Mongoose connection error');
    });

    mongoose.connection.on('disconnected', () => {
      logger.warn('Mongoose disconnected from MongoDB');
    });

  } catch (error) {
    logger.error({ err: error.message, attempt, maxRetries: MAX_RETRIES }, 'Database connection failed');

    if (attempt >= MAX_RETRIES) {
      logger.error('Giving up after max retries. Exiting so the process can be restarted.');
      process.exit(1);
    }

    // Transient DNS/network issues (e.g. SRV/TXT lookup timeouts) are common on
    // cold starts in some hosting environments — retry with a fixed backoff
    // instead of crashing the whole server on the first hiccup.
    await sleep(RETRY_DELAY_MS);
    return connectDB(attempt + 1);
  }
};

module.exports = connectDB;