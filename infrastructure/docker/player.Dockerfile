# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
# Same-origin API in production: the player calls /api and /realtime on its own domain.
RUN pnpm --filter @screencast/shared-types --filter @screencast/provider-adapters run build && pnpm --filter @screencast/player-web run build

FROM nginx:1.27-alpine
COPY --from=build /app/apps/player-web/dist /usr/share/nginx/html/player
