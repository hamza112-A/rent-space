const { app, server, io, config } = require('./app');
const connectDB = require('./config/database');
const { registerShutdown } = require('./utils/shutdown');
const logger = require('./utils/logger');

// Connect to MongoDB
connectDB();

// Graceful shutdown: one routine for SIGTERM/SIGINT and fatal errors (see
// src/utils/shutdown.js), replacing the separate handlers that used to race
// the one in config/database.js and had no timeout.
registerShutdown({ server, io });

const PORT = config.PORT;

server.listen(PORT, () => {
  logger.info(
    {
      port: PORT,
      env: config.NODE_ENV,
      apiBase: `/api/${config.API_VERSION}`,
      frontendUrl: config.FRONTEND_URL || 'http://localhost:3000'
    },
    'Server running'
  );
});

module.exports = { app, server, io };
