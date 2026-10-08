const { app, server, io, config } = require('./app');
const connectDB = require('./config/database');
const { registerShutdown } = require('./utils/shutdown');

// Connect to MongoDB
connectDB();

// Graceful shutdown: one routine for SIGTERM/SIGINT and fatal errors (see
// src/utils/shutdown.js), replacing the separate handlers that used to race
// the one in config/database.js and had no timeout.
registerShutdown({ server, io });

const PORT = config.PORT;

server.listen(PORT, () => {
  console.log(`
🚀 Server running in ${config.NODE_ENV} mode
📡 Port: ${PORT}
🌐 API: http://localhost:${PORT}/api/${config.API_VERSION}
📊 Health: http://localhost:${PORT}/health
🔗 Frontend: ${config.FRONTEND_URL || 'http://localhost:3000'}
  `);
});

module.exports = { app, server, io };
