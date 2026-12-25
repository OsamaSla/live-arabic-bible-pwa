# syntax=docker/dockerfile:1.7
# Relay image for Cloud Run (build from the repository root).
#
# Why the root: the relay imports the source-first workspace package
# @assembly/shared, so the build needs both workspaces from the monorepo.
#   gcloud run deploy assembly-relay --source . --region us-central1 ...

# ---------- build stage ----------
FROM node:22-alpine AS build
WORKDIR /app

# Workspace manifests first for better layer caching.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
RUN npm ci --workspace @assembly/server --workspace @assembly/shared --include-workspace-root=false

COPY shared ./shared
COPY server ./server
RUN npm run build --workspace @assembly/server

# ---------- runtime stage ----------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
RUN npm ci --omit=dev --workspace @assembly/server --workspace @assembly/shared --include-workspace-root=false \
  && npm cache clean --force

# server/dist is a single bundled ESM file (tsup): shared and the Van Dyke
# starter corpus are inlined; npm dependencies stay external.
COPY --from=build /app/server/dist ./server/dist

USER node
EXPOSE 8080
CMD ["node", "server/dist/index.js"]
