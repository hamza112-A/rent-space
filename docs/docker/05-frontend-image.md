# Phase 5: Frontend Image

## Context

The SPA compiles to static files (`dist/` is ~1.5 MB), so the production image is a web server — but it's also the **gateway** for the app: it serves the SPA, proxies `/api` and `/socket.io` to the API, and serves runtime config. This gives same-origin requests (no CORS, first-party cookies — A9) and one image for every environment (A2). Depends on phase 1's runtime-config hook.

## Current State

- Vite build → `dist/`; deployed today to Vercel with a catch-all rewrite (`vercel.json`).
- External origins the page uses: Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`), Unsplash hero image (`images.unsplash.com`), Cloudinary media, Stripe.js.
- Uploads through the API reach ~100 MB per request (A14).

## Goals

- Multi-stage Dockerfile: `deps` → `build` → `dev` (Vite dev server) → `runtime` (nginx).
- Runtime: `nginxinc/nginx-unprivileged:1.27-alpine`, port 8080, non-root, **read-only root filesystem** — every file generated at startup lives on tmpfs.
- `/env.js` generated at container start from env — no rebuild per environment.
- SPA fallback, long-cache hashed assets, no-cache `index.html`/`env.js`, gzip, security headers, API + WebSocket proxy that tolerates the API being down or replaced.
- Image < 60 MB.

## Steps

1. **`.dockerignore`**: `node_modules`, `dist`, `.env*` (keep examples), `.git`, `*.md`, editor files.
2. **Dockerfile**:
   - `deps`: `node:22-alpine` (built for `linux/arm64` — production host is Oracle Ampere A1, A18), `npm ci` with a BuildKit cache mount.
   - `build`: copy source, `npm run build`. No secrets or URLs as build args.
   - `dev`: `CMD ["npm","run","dev","--","--host","0.0.0.0","--port","8080"]`.
   - `runtime`: nginx-unprivileged; `COPY --from=build /app/dist /usr/share/nginx/html`; remove the stock `/etc/nginx/conf.d/default.conf`; copy our `nginx.conf`, `templates/default.conf.template`, and entrypoint scripts; `HEALTHCHECK` on `/healthz`.
3. **Read-only-safe file layout** (the stock image writes to `/etc/nginx/conf.d` and the html dir, which fails with `read_only: true`):
   - Our `/etc/nginx/nginx.conf` sets `pid /tmp/nginx.pid;`, all `*_temp_path` under `/tmp`, and `include /tmp/conf.d/*.conf;`.
   - `docker-entrypoint.d/05-prepare-tmp.sh` runs first: `mkdir -p /tmp/conf.d`.
   - The image's built-in `20-envsubst-on-templates.sh` renders our template with `NGINX_ENVSUBST_OUTPUT_DIR=/tmp/conf.d`.
   - `docker-entrypoint.d/40-runtime-config.sh` writes `/tmp/env.js` = `window.__APP_CONFIG__ = {...}` from `APP_API_BASE_URL` / `APP_STRIPE_PUBLISHABLE_KEY` (JSON-escaped; only public values — anything here is visible to every visitor).
   - Compose mounts `/tmp` as tmpfs (owned by uid 101).
4. **`templates/default.conf.template`** (envsubst only touches variables that exist in the environment, so nginx's own `$uri` etc. are safe):
   - `location / { try_files $uri $uri/ /index.html; }`
   - `location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }`
   - `location = /index.html` → `Cache-Control: no-store`; `location = /env.js { alias /tmp/env.js; add_header Cache-Control no-store; }`
   - **Dynamic upstream**: `resolver ${NGINX_LOCAL_RESOLVERS} valid=10s;` (populated by the image when `NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1`) and `set $api_upstream ${API_UPSTREAM};` (default `api:5000`) then `proxy_pass http://$api_upstream;`. Because the upstream is a variable, nginx starts even if the API isn't up yet and re-resolves `api` when containers are replaced — required for zero-downtime deploys (phase 7). With a variable `proxy_pass` and no URI part, the original request URI is passed through unchanged.
   - `location /api/`: `X-Forwarded-For/Proto/Host`, `X-Request-ID $request_id`, `client_max_body_size 110m` (A14), `proxy_request_buffering off` (stream uploads to the API instead of buffering 100 MB into tmpfs RAM), `proxy_read_timeout 120s`, `proxy_next_upstream error timeout` (retry the other replica during a rollout — safe because only connection-level failures retry, and non-idempotent requests aren't retried by default).
   - `location /socket.io/`: `proxy_http_version 1.1`, `Upgrade`/`Connection` headers, long read timeout.
   - `location = /healthz { access_log off; return 200 "ok"; }`
   - Headers: `X-Content-Type-Options nosniff`, `Referrer-Policy strict-origin-when-cross-origin`, `X-Frame-Options DENY`, `Permissions-Policy` (camera/microphone only if verification capture needs them — check `Verification.tsx`), and `Content-Security-Policy-Report-Only` allowing: `script-src 'self' https://js.stripe.com`; `frame-src https://js.stripe.com https://hooks.stripe.com`; `connect-src 'self' https://api.stripe.com`; `img-src 'self' data: blob: https://res.cloudinary.com https://images.unsplash.com`; `media-src 'self' blob: https://res.cloudinary.com`; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `font-src https://fonts.gstatic.com`. Enforce it after phase 10 shows no violations.
   - `gzip on` (text, js, css, json, svg); `server_tokens off`.
5. Keep `vercel.json` and `public/env.js` so Vercel keeps working until cutover. (In the image, `/env.js` is served from `/tmp` by the exact-match location, overriding the empty file in `dist/`.)

## Files Affected

- New: `urdu-rent-space/Dockerfile`, `.dockerignore`, `docker/nginx.conf`, `docker/templates/default.conf.template`, `docker/entrypoint.d/05-prepare-tmp.sh`, `docker/entrypoint.d/40-runtime-config.sh`

## Acceptance Criteria

- `docker build --target runtime -t rent-space-web ./urdu-rent-space` succeeds; image < 60 MB; `whoami` → nginx (uid 101).
- `docker run --read-only --tmpfs /tmp:uid=101,gid=101 -e APP_STRIPE_PUBLISHABLE_KEY=pk_test_x rent-space-web` starts healthy with no write errors in logs; `curl /env.js` shows the value; changing it and restarting changes it without a rebuild.
- The web container starts and serves the SPA while the API is down (`/api/*` returns 502, not a crash loop).
- Deep links (`/listings/123`, `/dashboard?tab=bookings`) return the SPA; hashed assets return `public, immutable`; `index.html` and `env.js` return `no-store`.
- With an API on the same network: `/api/v1/categories` works through the proxy, and a 10-image listing upload of ~95 MB succeeds (no 413).
- All listed security headers present; CSP report-only shows no violations on the main flows.
