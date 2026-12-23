# syntax=docker/dockerfile:1.7
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app

# ---- deps: production node_modules only, cached across builds. `prisma`
# (the CLI, in devDependencies) is also an optional peer of @prisma/client,
# which npm's lockfile records as "devOptional" — reachable from both a dev
# and an optional edge. Excluding it needs BOTH --omit=dev and
# --omit=optional together; either alone leaves it (and its vulnerable
# transitive deps effect/mysql2/deepmerge-ts) in. That --omit=optional also
# drops sharp's platform binary (a plain optionalDependency, not devOptional)
# — restored explicitly below from the `generate` stage, which has no omits. ----
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --omit=optional

# ---- generate: full deps (incl. the `prisma` CLI) just to run `prisma
# generate` against the real schema. Only its node_modules/.prisma output,
# plus sharp's musl/arm64 binary (this project's target: Oracle Cloud's
# aarch64 VM, matching the node:22-alpine base), are copied into the
# runtime image — the CLI itself never ships. ----
FROM base AS generate
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci
COPY prisma/ ./prisma/
RUN npx prisma generate

# ---- dev: all deps + nodemon. Compose Watch (phase 6) only syncs on
# subsequent file *changes*, not an initial sync — the COPY below gives the
# container a working baseline the first time it starts. prisma/ has to be
# in place before `npm ci` runs so @prisma/client's postinstall can
# generate a real client instead of a throw-stub; this stage also doubles
# as the one-off `migrate` service's image (`npx prisma migrate deploy`),
# which needs the `prisma` CLI this stage's full (non `--omit`) install
# already includes. ----
FROM base AS dev
ENV NODE_ENV=development
COPY package.json package-lock.json ./
COPY prisma/ ./prisma/
RUN --mount=type=cache,target=/root/.npm \
    npm ci
COPY src/ ./src/
COPY scripts/ ./scripts/
CMD ["npx", "nodemon", "src/server.js"]

# ---- runtime: final production image ----
FROM base AS runtime
ENV NODE_ENV=production

# tini as PID 1: forwards signals and reaps zombies correctly, unlike `node`
# running directly as PID 1. apk upgrade patches OS packages (e.g. busybox
# CVEs) that can lag behind the floating `node:22-alpine` tag's last pull.
RUN apk upgrade --no-cache && apk add --no-cache tini=0.19.0-r3

# The base image's bundled npm CLI (and npx/corepack) are a build-time tool,
# never invoked at runtime (CMD calls `node` directly) — removing them drops
# their vendored dependency tree (pacote, sigstore, tar, cross-spawn, etc.),
# the single biggest source of CVEs Trivy found in this image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=generate --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=generate --chown=node:node /app/node_modules/@img/sharp-linuxmusl-arm64 ./node_modules/@img/sharp-linuxmusl-arm64
COPY --from=generate --chown=node:node /app/node_modules/@img/sharp-libvips-linuxmusl-arm64 ./node_modules/@img/sharp-libvips-linuxmusl-arm64
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node src/ ./src/
COPY --chown=node:node scripts/ ./scripts/

ARG APP_VERSION
ARG GIT_SHA
ARG BUILD_DATE
ENV APP_VERSION=${APP_VERSION}

LABEL org.opencontainers.image.title="rent-space-api" \
      org.opencontainers.image.source="https://github.com/hamza112-A/rent-space" \
      org.opencontainers.image.revision=${GIT_SHA} \
      org.opencontainers.image.created=${BUILD_DATE} \
      org.opencontainers.image.version=${APP_VERSION}

USER node
EXPOSE 5000

# Liveness, not readiness — a Mongo blip shouldn't mark the container itself
# unhealthy; compose uses /health/ready for startup ordering (phase 6/7).
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
    CMD ["sh", "-c", "wget -qO- http://127.0.0.1:5000/health/live || exit 1"]

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
