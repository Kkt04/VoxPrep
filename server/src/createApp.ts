import { randomUUID } from "node:crypto";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { config, isDev } from "./config.js";
import { HttpError } from "./lib/http.js";
import { logger, requestContext } from "./lib/logger.js";
import { adminRouter } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { interviewsRouter } from "./routes/interviews.js";
import { liveInterviewsRouter } from "./routes/liveInterviews.js";
import { mlLabRouter } from "./routes/mlLab.js";
import { staffRouter } from "./routes/staff.js";
import { questionsRouter } from "./routes/questions.js";
import { workspaceRouter } from "./routes/workspace.js";

const DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?$/;

export function createApp() {
  const c = config();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", process.env.TRUST_PROXY === "1" || process.env.VERCEL === "1");

  const vercelOrigins = new Set(
    [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
      .filter((h): h is string => Boolean(h))
      .map((h) => `https://${h}`)
  );

  app.use(
    cors((req, cb) => {
      const origin = req.headers.origin;
      const rawHost = req.headers["x-forwarded-host"] ?? req.headers.host;
      const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
      const sameOrigin = Boolean(origin && host && (origin === `https://${host}` || origin === `http://${host}`));
      const allowed =
        !origin ||
        sameOrigin ||
        vercelOrigins.has(origin) ||
        c.corsOrigins.includes(origin) ||
        (isDev(c) && DEV_ORIGIN.test(origin));
      cb(null, { origin: allowed, credentials: true });
    })
  );
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false, limit: "2mb" }));

  // Request correlation ID + structured HTTP access log (never logs bodies, cookies, tokens, or uploads).
  app.use((req, res, next) => {
    const incoming = req.headers["x-request-id"];
    const requestId = (Array.isArray(incoming) ? incoming[0] : incoming)?.trim() || randomUUID();
    res.setHeader("X-Request-Id", requestId);
    const start = Date.now();
    requestContext.run({ requestId }, () => {
      res.on("finish", () => {
        const durationMs = Date.now() - start;
        const status = res.statusCode;
        const payload = {
          event: "http_request",
          method: req.method,
          path: req.originalUrl.split("?")[0],
          status,
          durationMs,
        };
        if (status >= 500) logger.error(payload, "HTTP request failed");
        else if (status >= 400) logger.warn(payload, "HTTP request error");
        else if (req.path === "/health") logger.debug(payload, "Health check");
        else logger.info(payload, "HTTP request completed");
      });
      next();
    });
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api", authRouter());
  app.use("/api/staff", staffRouter());
  app.use("/api/workspace", questionsRouter());
  app.use("/api/workspace", workspaceRouter());
  app.use("/api/interviews", interviewsRouter());
  app.use("/api/live-interviews", liveInterviewsRouter());
  app.use("/api", mlLabRouter());
  app.use("/api", adminRouter());

  app.use((_req, _res, next) => next(new HttpError(404, "Not Found")));

  // Error handler: every error leaves as {"detail": ...} with CORS headers intact (so the browser
  // shows the real error instead of "unable to reach the API").
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      for (const [k, v] of Object.entries(err.headers)) res.setHeader(k, v);
      return res.status(err.status).json({ detail: err.detail });
    }
    if (err instanceof multer.MulterError) {
      const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 422;
      return res.status(status).json({ detail: err.code === "LIMIT_FILE_SIZE" ? `File exceeds ${c.maxUploadMb} MB limit` : err.message });
    }
    const e = err as { type?: string; status?: number };
    if (e?.type === "entity.parse.failed") return res.status(422).json({ detail: "Malformed JSON body" });
    if (e?.type === "entity.too.large") return res.status(413).json({ detail: "Request body too large" });
    logger.error({ event: "http_unhandled_error", path: req.path, method: req.method, err }, "Unhandled server error");
    res.status(500).json({ detail: "Internal server error" });
  });

  return app;
}

/** Shared multipart parser: in-memory, size-capped. Handlers validate type/content. */
export const upload = () => multer({ storage: multer.memoryStorage(), limits: { fileSize: config().maxUploadMb * 1024 * 1024 + 1, files: 1 } });
