# syntax=docker/dockerfile:1.7
# Builds one of the SPAs and serves it with nginx.
#   docker build -f deploy/spa.Dockerfile --build-arg APP=admin .
#   docker build -f deploy/spa.Dockerfile --build-arg APP=web .

FROM node:22-alpine AS build
ARG APP
WORKDIR /repo
# npm workspaces: the lockfile resolves against every workspace manifest.
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/admin/package.json apps/admin/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/${APP} apps/${APP}
RUN npm run build -w @hms/${APP}

FROM nginx:1.27-alpine
ARG APP
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/${APP}/dist /usr/share/nginx/html
EXPOSE 80
