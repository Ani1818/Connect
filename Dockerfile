# Stage 1: Build frontend + server bundle + Prisma client
FROM node:22-alpine AS builder

RUN apk add --no-cache openssl

WORKDIR /app

COPY package*.json bun.lock* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY prisma ./prisma
ARG PRISMA_SCHEMA=prisma/schema.prisma
RUN npx prisma generate --schema=${PRISMA_SCHEMA}

COPY . .
RUN npm run build

# Stage 2: Minimal production runtime
FROM node:22-alpine AS runner

RUN apk add --no-cache ffmpeg openssl postgresql-client curl

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma/client ./node_modules/@prisma/client

RUN mkdir -p database backups storage/profiles storage/posts storage/stories storage/reels storage/messages storage/documents storage/voice-notes \
  && chown -R node:node /app

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["sh", "-c", "case \"${DATABASE_URL:-}\" in postgres*) npx prisma db push --schema=prisma/schema.postgres.prisma --skip-generate ;; *) npx prisma migrate deploy --schema=prisma/schema.prisma ;; esac && node dist/server.mjs"]
