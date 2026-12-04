FROM node:22.23.4-slim AS pruner
WORKDIR /app
RUN npm install --global turbo@2.10.0
COPY . .
RUN turbo prune warehouse-management-service --docker

FROM node:22.23.4-slim AS builder
WORKDIR /app
COPY --from=pruner /app/out/json/ ./
COPY --from=pruner /app/out/package-lock.json ./package-lock.json
COPY --from=pruner /app/.npmrc ./.npmrc
RUN npm ci --no-audit --fund=false --ignore-scripts
COPY --from=pruner /app/out/full/ ./
COPY tsconfig.base.json ./tsconfig.base.json
RUN npx turbo run build --filter=warehouse-management-service
RUN npm prune --omit=dev

FROM node:22.23.4-slim AS runner
ENV NODE_ENV=production
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/app/backend/warehouse-management-service/dist ./app/backend/warehouse-management-service/dist
COPY --from=builder --chown=node:node /app/app/backend/warehouse-management-service/package.json ./app/backend/warehouse-management-service/package.json
USER node
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "app/backend/warehouse-management-service/dist/main.js"]
