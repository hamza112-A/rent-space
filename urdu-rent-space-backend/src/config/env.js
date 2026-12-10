/**
 * Validates process.env into one frozen `config` object, loaded first thing
 * in server.js and every script under scripts/. Exits the process with a
 * message listing EVERY missing/invalid variable, instead of letting a
 * missing secret surface later as a confusing runtime 500.
 *
 * Secrets support a `<NAME>_FILE` companion variable (read the value from
 * that file path) so Docker/Compose secrets work without touching this
 * schema later — see docs/docker/02-config-and-secrets.md.
 */
const fs = require('fs');
const Joi = require('joi');

const SECRET_KEYS = [
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'EMAIL_PASSWORD',
  'TWILIO_AUTH_TOKEN',
  'SEED_ADMIN_PASSWORD'
];

// Resolve `<NAME>_FILE` -> process.env.<NAME> before validation, for every
// secret that doesn't already have a value set directly.
for (const key of SECRET_KEYS) {
  const filePath = process.env[`${key}_FILE`];
  if (filePath && !process.env[key]) {
    try {
      process.env[key] = fs.readFileSync(filePath, 'utf8').trim();
    } catch (err) {
      throw new Error(`Failed to read ${key}_FILE (${filePath}): ${err.message}`);
    }
  }
}

// JWT_EXPIRE / JWT_REFRESH_EXPIRE are deprecated aliases for
// JWT_EXPIRES_IN / JWT_REFRESH_EXPIRES_IN (the Render env still uses them).
if (process.env.JWT_EXPIRE && !process.env.JWT_EXPIRES_IN) {
  console.warn('[config] JWT_EXPIRE is deprecated; set JWT_EXPIRES_IN instead.');
  process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRE;
}
if (process.env.JWT_REFRESH_EXPIRE && !process.env.JWT_REFRESH_EXPIRES_IN) {
  console.warn('[config] JWT_REFRESH_EXPIRE is deprecated; set JWT_REFRESH_EXPIRES_IN instead.');
  process.env.JWT_REFRESH_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRE;
}

const requiredInProduction = Joi.string().when('$isProduction', {
  is: true,
  then: Joi.required(),
  otherwise: Joi.optional().allow('')
});

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().default(5000),
  API_VERSION: Joi.string().default('v1'),
  // Empty, not just absent, when the image is built without the
  // APP_VERSION build arg (ARG defaults to '' then ENV bakes that in) —
  // must tolerate '' or every such image fails config validation at boot.
  APP_VERSION: Joi.string().optional().allow(''),

  DATABASE_URL: requiredInProduction,

  // The >=32-chars shape requirement only applies when the secret is
  // actually required (production) — a short dev-only secret shouldn't
  // block local development the way it would in prod.
  JWT_SECRET: Joi.string().when('$isProduction', {
    is: true,
    then: Joi.string().min(32).required(),
    otherwise: Joi.string().optional().allow('')
  }),
  JWT_REFRESH_SECRET: Joi.string()
    .when('$isProduction', {
      is: true,
      then: Joi.string().min(32).required(),
      otherwise: Joi.string().optional().allow('')
    })
    .invalid(Joi.ref('JWT_SECRET')),
  JWT_EXPIRES_IN: Joi.string().default('7d'),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('30d'),

  FRONTEND_URL: requiredInProduction,
  ADMIN_FRONTEND_URL: Joi.string().optional().allow(''),
  CORS_ORIGINS: Joi.string().optional().allow(''),
  CORS_ORIGIN_REGEX: Joi.string().optional().allow(''),
  COOKIE_SAMESITE: Joi.string().valid('lax', 'strict', 'none').optional(),
  COOKIE_SECURE: Joi.string().valid('true', 'false').optional(),
  TRUST_PROXY_HOPS: Joi.number().default(1),
  SHUTDOWN_TIMEOUT_MS: Joi.number().default(10000),

  STRIPE_SECRET_KEY: requiredInProduction,
  STRIPE_WEBHOOK_SECRET: requiredInProduction,
  STRIPE_CONNECT_COUNTRY: Joi.string().default('GB'),

  CLOUDINARY_CLOUD_NAME: requiredInProduction,
  CLOUDINARY_API_KEY: requiredInProduction,
  CLOUDINARY_API_SECRET: requiredInProduction,

  EMAIL_HOST: Joi.string().default('smtp.gmail.com'),
  EMAIL_PORT: Joi.number().default(587),
  EMAIL_USER: requiredInProduction,
  EMAIL_PASSWORD: requiredInProduction,
  EMAIL_FROM: requiredInProduction,

  // Twilio/SMS is optional everywhere — degrades gracefully when absent.
  TWILIO_ACCOUNT_SID: Joi.string().optional().allow(''),
  TWILIO_AUTH_TOKEN: Joi.string().optional().allow(''),
  TWILIO_PHONE_NUMBER: Joi.string().optional().allow(''),

  BCRYPT_ROUNDS: Joi.number().default(12),
  RATE_LIMIT_WINDOW_MS: Joi.number().default(900000),
  RATE_LIMIT_MAX_REQUESTS: Joi.number().default(100),
  MAX_FILE_SIZE: Joi.number().default(10485760),
  MAX_FILES_PER_LISTING: Joi.number().default(10),

  ADMIN_EMAIL: Joi.string().optional().allow(''),
  ADMIN_PHONE: Joi.string().optional().allow(''),
  SUPER_ADMIN_EMAIL: Joi.string().optional().allow(''),
  SEED_ADMIN_PASSWORD: Joi.string().optional().allow('')
})
  .unknown(true) // don't fail on unrelated vars (PATH, CI, etc.)
  .prefs({ abortEarly: false });

const isProduction = process.env.NODE_ENV === 'production';
const { value, error } = schema.validate(process.env, { context: { isProduction } });

if (error) {
  const problems = error.details.map((d) => `  - ${d.message}`).join('\n');
  console.error(`Invalid configuration:\n${problems}`);
  process.exit(1);
}

// Keep legacy `process.env.<NAME>` reads elsewhere in the codebase working with
// the same defaults, without requiring every call site to migrate to
// `config.x` in this pass (see docs/docker/02-config-and-secrets.md).
for (const [key, val] of Object.entries(value)) {
  if (process.env[key] === undefined && val !== undefined) {
    process.env[key] = String(val);
  }
}

const config = Object.freeze({ ...value, isProduction });

module.exports = config;
