import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import compression from "compression";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    // Health checks run every 30s; logging them only fills the disk.
    autoLogging: { ignore: (req) => req.url === "/api/healthz" },
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// gzip responses (the portal bundle shrinks about 4x, JSON lists 5-10x).
// Server-sent event streams are left alone so events are not buffered.
app.use(compression({
  filter: (req, res) => !String(req.headers.accept ?? "").includes("text/event-stream") && compression.filter(req, res),
}));
app.use(cors());
app.use(express.json({
  verify: (req, _res, buffer) => {
    (req as typeof req & { rawBody: Buffer }).rawBody = Buffer.from(buffer);
  },
}));
app.use(((error, req, res, next) => {
  const parserError = error as { type?: unknown; status?: unknown };
  const path = req.originalUrl.split("?", 1)[0];
  if (
    parserError?.type === "entity.parse.failed" &&
    parserError.status === 400 &&
    path.startsWith("/api/local-core/sync/")
  ) {
    res.status(400).json({ error: "Invalid JSON request body.", code: "INVALID_JSON" });
    return;
  }
  next(error);
}) as express.ErrorRequestHandler);
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// Serve the built portal (single-container deployments such as Docker/Dokploy).
// Set STATIC_DIR to the Vite output directory (artifacts/parking-platform/dist/public).
const staticDir = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : null;
if (staticDir && fs.existsSync(path.join(staticDir, "index.html"))) {
  // Vite file names carry a content hash, so they can be cached for a year.
  app.use("/assets", express.static(path.join(staticDir, "assets"), { index: false, immutable: true, maxAge: "365d" }));
  app.use("/assets", (_req, res) => { res.status(404).end(); });
  app.use(express.static(staticDir, { index: false, maxAge: "1h" }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(staticDir, "index.html"));
  });
}

export default app;
