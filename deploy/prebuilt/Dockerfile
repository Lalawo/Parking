# ParkOS, prebuilt: the API, portal and schema tool were built by GitHub Actions
# (.github/workflows/prebuilt-deploy.yml on the main repository branch), so this
# build only copies files. Nothing inside it downloads from the internet, which
# lets it build on hosts whose build containers have no DNS (Vibe Hosting).
# Images (node, static ffmpeg) are pulled by the Docker daemon itself.
FROM node:24-alpine

# ffmpeg: live lane camera video and the check run when a camera is attached to a lane.
# A static build copied from an image, instead of `apk add`, which needs the network.
COPY --from=mwader/static-ffmpeg:9.1 /ffmpeg /usr/local/bin/ffmpeg

WORKDIR /app

COPY artifacts/api-server/dist ./artifacts/api-server/dist
COPY artifacts/parking-platform/dist/public ./artifacts/parking-platform/dist/public
COPY lib/db ./lib/db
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
