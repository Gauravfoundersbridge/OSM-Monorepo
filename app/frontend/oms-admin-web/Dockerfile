FROM node:22.23.4-slim AS pruner
WORKDIR /app
RUN npm install --global turbo@2.10.0
COPY . .
RUN turbo prune oms-admin-web --docker

FROM node:22.23.4-slim AS builder
WORKDIR /app
COPY --from=pruner /app/out/json/ ./
COPY --from=pruner /app/out/package-lock.json ./package-lock.json
COPY --from=pruner /app/.npmrc ./.npmrc
RUN npm ci --no-audit --fund=false --ignore-scripts
COPY --from=pruner /app/out/full/ ./
COPY tsconfig.base.json ./tsconfig.base.json
RUN npx turbo run build --filter=oms-admin-web

FROM nginx:alpine AS runner
COPY --from=builder /app/app/frontend/oms-admin-web/dist /usr/share/nginx/html
COPY app/frontend/oms-admin-web/env.sh /docker-entrypoint.d/40-env.sh
RUN chmod +x /docker-entrypoint.d/40-env.sh
