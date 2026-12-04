# ParkOS: API (Express) + portal (React/Vite) in one container.
# The API serves the built portal from STATIC_DIR and the REST API under /api.
FROM node:24-bookworm-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

WORKDIR /app

# Install dependencies first so this layer is cached between builds.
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
RUN pnpm install --frozen-lockfile

COPY . .

# Build the API bundle and the portal.
RUN NODE_ENV=production pnpm --filter @workspace/api-server run build \
 && NODE_ENV=production PORT=8080 BASE_PATH=/ pnpm --filter @workspace/parking-platform run build

ENV NODE_ENV=production \
    PORT=8080 \
    STATIC_DIR=/app/artifacts/parking-platform/dist/public \
    DB_PUSH_ON_START=1

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["sh", "/app/deploy/docker-entrypoint.sh"]
