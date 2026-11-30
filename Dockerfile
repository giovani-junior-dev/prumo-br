FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Dependências de produção para o runner: o `next start`, `prisma` e os scripts `tsx`
# (agenda, backup, restaurar, usuario:*) são todos de dependencies.
FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p public \
  && export DATABASE_URL="postgresql://prumo:build@localhost:5432/prumo" \
  && export AUTH_SECRET="build-placeholder-secret-min-32-chars-ok" \
  && export NODE_OPTIONS="--max-old-space-size=2048" \
  && node scripts/schema-banco.mjs \
  && npx prisma generate \
  && npx next build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --create-home prumo

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/package-lock.json ./package-lock.json
# Sem devDependencies no runner: o node_modules vem do estágio prod-deps.
COPY --from=prod-deps /app/node_modules ./node_modules
# O Prisma Client gerado no builder (prisma generate) é copiado por cima: o prod-deps roda
# `npm ci --omit=dev` sem generate, e o entrypoint usa `prisma db push --skip-generate`.
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/src ./src
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/docker ./docker

RUN sed -i 's/\r$//' docker/entrypoint.sh \
  && chmod +x docker/entrypoint.sh \
  && mkdir -p /app/storage/anexos /app/storage/chave /app/backups \
  && chown -R prumo:nodejs /app

USER prumo
EXPOSE 3000

ENTRYPOINT ["sh", "docker/entrypoint.sh"]
