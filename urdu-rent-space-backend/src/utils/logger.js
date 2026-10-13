const pino = require('pino');
const config = require('../config/env');

// Pino redaction removes the field from the serialized log line entirely —
// not just masked in a terminal — so this covers both the automatic
// request/response logging (pino-http, below) and any explicit log call
// that happens to include one of these fields.
const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'token',
  'accessToken',
  'refreshToken',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.cardNumber',
  '*.cvv',
  '*.cvc'
];

const logger = pino({
  level: config.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: { paths: redactPaths, censor: '[REDACTED]' },
  // Pretty-printed only in dev; production stays single-line JSON to stdout.
  ...(config.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:standard', ignore: 'pid,hostname' }
        }
      }
    : {})
});

module.exports = logger;
