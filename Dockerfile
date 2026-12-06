# syntax=docker/dockerfile:1
#
# Scit Scat production image: the Node server, which also serves the built web app.
# The server runs its TypeScript directly (Node's type stripping), so there's no server build;
# only the web app is built.

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.26.0

# --- base: Node plus pnpm --------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
RUN npm install --global pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app
ENV CI=true

# Every workspace manifest, so pnpm sees the same workspace as the lockfile describes.
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/engine/package.json packages/engine/
COPY packages/protocol/package.json packages/protocol/

# --- build: all dependencies, then the web app ------------------------------------------------
FROM manifests AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/engine packages/engine
COPY packages/protocol packages/protocol
COPY apps/web apps/web
RUN pnpm --filter @scit-scat/web build

# --- server: production dependencies only, plus the server's source ----------------------------
FROM manifests AS server
RUN pnpm install --frozen-lockfile --prod --filter @scit-scat/server...
COPY packages/engine/src packages/engine/src
COPY packages/protocol/src packages/protocol/src
COPY apps/server/src apps/server/src
COPY apps/server/drizzle apps/server/drizzle

# --- runtime ------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    WEB_DIST=/app/apps/web/dist
WORKDIR /app
# Owned by root and read-only to the app; it runs as the unprivileged "node" user.
COPY --from=server /app /app
COPY --from=build /app/apps/web/dist /app/apps/web/dist
USER node
EXPOSE 8080
CMD ["node", "apps/server/src/index.ts"]
