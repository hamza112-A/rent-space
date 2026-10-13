# syntax=docker/dockerfile:1.7
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app

# ---- deps: production node_modules only, cached across builds ----
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev

# ---- dev: all deps + nodemon. Compose Watch (phase 6) only syncs on
# subsequent file *changes*, not an initial sync — the COPY below gives the
# container a working baseline the first time it starts. ----
FROM base AS dev
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci
COPY src/ ./src/
COPY scripts/ ./scripts/
CMD ["npx", "nodemon", "src/server.js"]

# ---- runtime: final production image ----
FROM base AS runtime
ENV NODE_ENV=production

# tini as PID 1: forwards signals and reaps zombies correctly, unlike `node`
# running directly as PID 1.
RUN apk add --no-cache tini=0.19.0-r3

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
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
