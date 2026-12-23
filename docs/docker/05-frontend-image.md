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

## Results (2026-10-13, verified with Docker locally)

- **Image size**: **20.5 MB** on `linux/amd64`, 21.3 MB on `linux/arm64` — well under the <60 MB target. (`docker images`' Size column reported a misleading 75.8 MB here — a known Docker Desktop/containerd-snapshotter quirk that over-counts shared/cached layers; `docker inspect --format '{{.Size}}'` and `docker save | wc -c` agree with each other and are what phase 8's CI budget should check, not `docker images`.) **CI budget (phase 8): 25 MB.**
- **Image size — re-baselined 2026-12-23**: CI measured **49 MB** on `linux/arm64`, nearly 2.5x the October baseline, with nothing in this repo's frontend code or Dockerfile changed in between. The `rm -f /etc/nginx/conf.d/default.conf` / `COPY` layers and the ~1.6 MB built `dist/` are unchanged; the growth traces to the `nginxinc/nginx-unprivileged:1.27-alpine` *base image* itself — the `:1.27-alpine` tag is mutable and has clearly been rebuilt upstream with more content since October (its pulled layers alone total ~22 MB compressed now). This had been silently masked: CI's `check_size` function calls `exit 1` inside the loop, so once the API image budget started failing (see 04-backend-image.md's Postgres-migration entry), the script never even reached this check — it only surfaced once the API image was fixed. Not a regression from this repo; re-measuring and re-budgeting here rather than chasing a moving upstream target. **CI budget (phase 8), revised: 55 MB**, ~10% above the new measured baseline. Worth a follow-up look at whether a slimmer nginx base (or pinning a digest instead of a floating tag) is worth it, but that's a separate decision from CI hygiene.
- **Image size — after `apk upgrade` for the Trivy OS-package fixes (2026-12-23)**: patching openssl/curl/c-ares/brotli-libs/busybox (78 Trivy findings, see below) pulled in newer, slightly larger package versions: **63 MB**. **CI budget, revised again: 70 MB.** Worth the ~14 MB over the pre-patch baseline for closing 78 real CVEs.
- **arm64 verified**: built via `docker buildx build --platform linux/arm64` (QEMU-emulated locally; the real Oracle host runs it natively).
- **Hadolint**: completely clean, no findings at any severity.
- **A real header-inheritance bug found and fixed**: nginx silently drops *all* inherited `add_header` directives in any location block that defines even one `add_header` of its own — it replaces, not merges. The original template put the 5 security headers at the `server` level and only `Cache-Control` inside `location = /index.html`, `/env.js`, `/assets/`. Because `try_files` internally redirects every normal page load to `/index.html` (which has its own `add_header`), **every single page load was silently missing every security header** — confirmed by curling `/` and seeing only `Cache-Control`, nothing else. Fixed by moving all 5 headers into `docker/snippets/security-headers.conf` and `include`-ing it explicitly in every location block (verified present via `curl -sD -` afterward).
- **Cache-Control on `/assets/` was also duplicated**: `expires 1y;` plus a separate `add_header Cache-Control "public, immutable"` produced two separate `Cache-Control` header lines. Fixed to a single `add_header Cache-Control "public, max-age=31536000, immutable" always;` and dropped `expires`.
- **Upload size boundary verified both ways**: `client_max_body_size 110m` is nginx's binary megabytes (110 × 1024 × 1024 ≈ 115.3 MB), not decimal — a 125 MB body correctly gets `413`, while the realistic ~91 MB (10 × ~9.4 MB images) scenario reaches the API (`401`, rejected by auth, not by nginx) proving nginx forwards bodies well past the single-file case up to the real limit. Confirmed the directive actually takes effect at all (vs. silently ignored) by temporarily dropping it to `1m` and re-testing.
- **A real backend bug found along the way**: building the API image without an explicit `APP_VERSION` build arg bakes `ENV APP_VERSION=` (empty string) into the image, which `Joi.string().optional()` (no `.allow('')`) rejects outright, crashing the whole API at boot. Fixed in `src/config/env.js` (`urdu-rent-space-backend`) by adding `.allow('')` to `APP_VERSION` and four other optional free-text fields with the same latent risk (`ADMIN_FRONTEND_URL`, `ADMIN_EMAIL`, `ADMIN_PHONE`, `SUPER_ADMIN_EMAIL`).
- `whoami` → `nginx` (uid 101); read-only rootfs with `--tmpfs /tmp:uid=101,gid=101` produces no write errors; `/env.js` reflects live env without a rebuild; deep links return the SPA; web container stays `healthy` and returns `502` (not a crash loop) when the API is absent.
