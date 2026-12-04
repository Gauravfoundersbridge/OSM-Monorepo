FROM node:22.23.4-slim AS pruner
WORKDIR /app
RUN npm install --global turbo@2.10.0
COPY . .
RUN turbo prune platform-web --docker

FROM node:22.23.4-slim AS builder
WORKDIR /app
COPY --from=pruner /app/out/json/ ./
COPY --from=pruner /app/out/package-lock.json ./package-lock.json
COPY --from=pruner /app/.npmrc ./.npmrc
RUN npm ci --no-audit --fund=false --ignore-scripts
COPY --from=pruner /app/out/full/ ./
COPY tsconfig.base.json ./tsconfig.base.json
RUN npx turbo run build --filter=platform-web

# Unprivileged nginx: runs as uid 101 and listens on 8080; pid/cache live in /tmp.
FROM nginxinc/nginx-unprivileged:alpine AS runner
COPY --from=builder /app/app/frontend/platform-web/dist /usr/share/nginx/html
COPY --chmod=755 app/frontend/platform-web/env.sh /docker-entrypoint.d/40-env.sh
# env.js is generated at start-up into /tmp so the root filesystem can stay read-only.
USER root
RUN ln -sf /tmp/env.js /usr/share/nginx/html/env.js
USER 101
EXPOSE 8080
