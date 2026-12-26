# syntax=docker/dockerfile:1.7
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app

# ---- deps: full node_modules (devDependencies are needed to build) ----
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci

# ---- build: static SPA bundle. No secrets or environment-specific URLs as
# build args — the bundle is environment-agnostic (phase 1's runtime config). ----
FROM deps AS build
COPY . .
RUN npm run build

# ---- dev: Vite dev server. Compose Watch (phase 6) only syncs on
# subsequent file *changes*, not an initial sync — the COPY below gives the
# container a working baseline the first time it starts. ----
FROM deps AS dev
ENV NODE_ENV=development
COPY . .
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "8080"]

# ---- runtime: static files served by hardened, read-only nginx ----
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

# Defaults so a plain `docker run` without -e still works; override
# API_UPSTREAM/CHATBOT_UPSTREAM per environment (e.g. compose sets them to
# the api/chatbot service names).
ENV API_UPSTREAM=api:5000 \
    CHATBOT_UPSTREAM=chatbot:8000 \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    NGINX_ENVSUBST_OUTPUT_DIR=/tmp/conf.d

COPY --from=build /app/dist /usr/share/nginx/html

# The base image runs as uid 101 (nginx) by default; apk needs root to patch
# packages (openssl/curl/c-ares/brotli/busybox — the base's `:1.27-alpine`
# tag has drifted stale since it was last pulled), so switch to root for the
# upgrade only and back again immediately after.
USER root
RUN apk upgrade --no-cache
USER 101

# The stock default.conf would otherwise be included alongside our template
# output and conflict with it (both listen on 8080).
RUN rm -f /etc/nginx/conf.d/default.conf

COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/snippets/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY docker/templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY docker/entrypoint.d/05-prepare-tmp.sh /docker-entrypoint.d/05-prepare-tmp.sh
COPY docker/entrypoint.d/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD ["wget", "-qO-", "http://127.0.0.1:8080/healthz"]
