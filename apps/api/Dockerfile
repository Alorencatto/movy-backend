FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/domain/package.json packages/domain/tsconfig.json packages/domain/
COPY packages/api-client/package.json packages/api-client/tsconfig.json packages/api-client/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/nest-cli.json apps/api/

RUN pnpm install --frozen-lockfile || pnpm install

COPY packages/ packages/
COPY apps/api/ apps/api/

RUN pnpm --filter @open-gym/domain build && \
    pnpm --filter @open-gym/api prisma:generate && \
    pnpm --filter @open-gym/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/domain ./packages/domain
COPY --from=builder /app/apps/api ./apps/api

RUN mkdir -p /data/uploads && chown -R node:node /data/uploads /app
USER node

EXPOSE 3000
CMD ["sh", "-c", "pnpm --filter @open-gym/api prisma:migrate:deploy && node apps/api/dist/main.js"]
