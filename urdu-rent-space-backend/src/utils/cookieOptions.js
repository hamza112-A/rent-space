// Shared cookie options for the access/refresh token cookies. SameSite and
// Secure are env-driven (COOKIE_SAMESITE, COOKIE_SECURE) so the cross-site
// defaults needed today (SPA on Vercel, API on Render) can later flip to
// same-origin Lax cookies (phase 7 cutover) without touching every call site.
const ACCESS_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CLEAR_COOKIE_MAX_AGE_MS = 10 * 1000;

const isProduction = () => process.env.NODE_ENV === 'production';

const resolveSecure = () =>
  process.env.COOKIE_SECURE !== undefined
    ? process.env.COOKIE_SECURE === 'true'
    : isProduction();

const resolveSameSite = () => process.env.COOKIE_SAMESITE || (isProduction() ? 'none' : 'lax');

const cookieOptions = (maxAgeMs) => ({
  expires: new Date(Date.now() + maxAgeMs),
  httpOnly: true,
  secure: resolveSecure(),
  sameSite: resolveSameSite(),
  path: '/'
});

module.exports = {
  cookieOptions,
  ACCESS_TOKEN_MAX_AGE_MS,
  REFRESH_TOKEN_MAX_AGE_MS,
  CLEAR_COOKIE_MAX_AGE_MS
};
