# syntax=docker/dockerfile:1
# =============================================================================
# Restaurant Management System — Backend API (production image)
#
# Stages:
#   deps     - full dependency install (used by the `migrate` target)
#   build    - prisma client generation + TypeScript compile
#   migrate  - one-off image for `prisma migrate deploy` (NEVER runs on boot)
#   runtime  - minimal production runtime (prod deps only, non-root)
#
# Secrets are NEVER baked into layers: DATABASE_URL / JWT_SECRET are injected
# at container start from the platform secret store.
# =============================================================================

ARG NODE_IMAGE=node:22.14.0-alpine3.21

# ----------------------------------------------------------------------------
# Stage 1: deps (full install, reused by migrate + build)
# ----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json ./
# prisma CLI + engines are postinstall-allowed via package.json allowScripts
RUN npm ci

# ----------------------------------------------------------------------------
# Stage 2: build (generate client, compile TypeScript)
# ----------------------------------------------------------------------------
FROM deps AS build
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run db:generate && npx tsc -p tsconfig.build.json

# ----------------------------------------------------------------------------
# Stage 3: migrate (one-off operational image: full deps + schema + migrations)
# Usage: docker compose run --rm migrate          # prisma migrate deploy
#        docker compose run --rm migrate npx tsx prisma/seed.ts   # explicit seed
# NEVER invoked by the runtime container.
# ----------------------------------------------------------------------------
FROM deps AS migrate
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
# Full TS source: seed scripts import from ../src (tsx executes TypeScript)
COPY src ./src
RUN npx prisma generate
CMD ["npx", "prisma", "migrate", "deploy"]

# ----------------------------------------------------------------------------
# Stage 4: runtime (production)
# ----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=5000

# ca-certificates: TLS to external services; curl: container HEALTHCHECK
RUN apk add --no-cache ca-certificates curl

# Production dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Compiled application (includes compiled Prisma client at dist/generated)
COPY --from=build /app/dist ./dist
# Schema + migrations are part of the release artifact (status checks, rollback verification)
COPY prisma ./prisma
COPY prisma.config.ts ./

# Non-root
RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app

EXPOSE 5000

# Readiness (not liveness): fails while DB unreachable or shutting down
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/health/ready" || exit 1

CMD ["node", "dist/server.js"]
