# syntax=docker/dockerfile:1.7
# Build context: repository root (docker build -f apps/server/Dockerfile .)

FROM node:22-alpine AS manifests
WORKDIR /repo
# npm workspaces: the lockfile resolves against every workspace manifest.
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/admin/package.json apps/admin/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

FROM manifests AS build
RUN npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN npm run build -w @hms/server

FROM manifests AS prod-deps
# Runtime dependencies of the API only; the bundle already contains @hms/shared.
RUN npm ci --omit=dev --workspace @hms/server --no-audit --no-fund \
 && mkdir -p apps/server/node_modules

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
# Packages npm could not hoist (version conflicts) live under the workspace; placing them
# next to the bundle gives them the same precedence over the hoisted copies.
COPY --from=prod-deps /repo/apps/server/node_modules ./dist/node_modules
COPY --from=build /repo/apps/server/package.json ./package.json
COPY --from=build /repo/apps/server/dist ./dist
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/index.js"]
