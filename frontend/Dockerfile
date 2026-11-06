# syntax=docker/dockerfile:1
# =============================================================================
# Restaurant Management System — Frontend (production build artifact)
#
# Multi-stage: build the SPA, then export `dist/` as the deployable artifact.
# The artifact is served by Caddy (see deploy/Caddyfile) with SPA fallback.
#
# VITE_API_BASE_URL is PUBLIC by design (bundled into browser JS) and must
# never be used for credentials.
#
# Produce dist/ on the host:
#   docker build --output type=local,dest=./dist ./frontend
# =============================================================================

FROM node:22-alpine AS build
WORKDIR /app
ENV CI=true VITE_API_BASE_URL=/api/v1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run typecheck && npm run lint && npm run build

# Optional runtime target: static server image (used only if Caddy is not
# serving the files directly). Default CMD serves dist/ on :80.
FROM nginx:1.27-alpine AS runtime
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
