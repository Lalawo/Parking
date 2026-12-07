# ParkOS: API (Express) + portal (React/Vite) in one small container.
# Tuned for small hosts (1 vCPU, 2 GB RAM, a few GB of disk).

# ---------- Build stage: full workspace, discarded after the build ----------
FROM node:24-bookworm-slim AS build

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json tsconfig.json ./
COPY artifacts/api-server/package.json artifacts/api-server/
COPY artifacts/parking-platform/package.json artifacts/parking-platform/
COPY artifacts/mockup-sandbox/package.json artifacts/mockup-sandbox/
COPY lib/api-client-react/package.json lib/api-client-react/
COPY lib/api-spec/package.json lib/api-spec/
COPY lib/api-zod/package.json lib/api-zod/
COPY lib/card-pass-policy/package.json lib/card-pass-policy/
COPY lib/db/package.json lib/db/
COPY scripts/package.json scripts/
RUN pnpm install --frozen-lockfile \
      --filter @workspace/api-server... \
      --filter @workspace/parking-platform... \
      --filter @workspace/db...

COPY . .

# Keep the build under ~1.5 GB of RAM on a 2 GB host.
ENV NODE_OPTIONS=--max-old-space-size=1536
RUN NODE_ENV=production pnpm --filter @workspace/api-server run build \
 && NODE_ENV=production PORT=8080 BASE_PATH=/ pnpm --filter @workspace/parking-platform run build \
 && rm -f artifacts/api-server/dist/*.map

# Standalone copy of lib/db with only what drizzle-kit needs to apply the schema.
RUN pnpm --filter @workspace/db deploy --legacy /out/db \
 && rm -rf /out/db/node_modules/@types /out/db/node_modules/.pnpm/@types+*

# ---------- Runtime stage: bundled API, static portal, schema tool ----------
FROM node:24-alpine

# ffmpeg: live lane camera video and the check run when a camera is attached to a lane.
RUN apk add --no-cache ffmpeg

WORKDIR /app

COPY --from=build /app/artifacts/api-server/dist ./artifacts/api-server/dist
COPY --from=build /app/artifacts/parking-platform/dist/public ./artifacts/parking-platform/dist/public
COPY --from=build /out/db ./lib/db
COPY deploy ./deploy

ENV NODE_ENV=production \
    PORT=8080 \
    STATIC_DIR=/app/artifacts/parking-platform/dist/public \
    DB_PUSH_ON_START=1 \
    DB_POOL_MAX=8 \
    WEBHOOK_POLL_INTERVAL_MS=15000 \
    NODE_OPTIONS=--max-old-space-size=384

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["sh", "/app/deploy/docker-entrypoint.sh"]
