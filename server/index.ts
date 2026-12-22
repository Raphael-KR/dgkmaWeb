import express, { type Request, Response, NextFunction } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "./db";
import { storage } from "./storage";
import { createVerifiedSessionGuard } from "./middleware/auth";
import { resolveKakaoRegistrationTerms } from "./integrations/kakao/kakao-oauth-config";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { resolveSessionSecret } from "./lib/session-secret";
import { getErrorType } from "./lib/safe-logging";
import { registerPublicMetadataRoutes } from "./seo";

const app = express();

// Replit production 은 reverse proxy 뒤에서 동작하므로 첫 번째 proxy 를 신뢰.
// 이 설정이 없으면 secure cookie(NODE_ENV=production 시 활성) 가 클라이언트에
// 정상 전달되지 않아 세션이 매 요청마다 새로 생성되거나 인식되지 않을 수 있음.
app.set("trust proxy", 1);
registerPublicMetadataRoutes(app);

// Signed notice previews include bounded fact data and the author's correction.
app.use("/api/posts/notices/direct/commit", express.json({ limit: "300kb" }));
app.use("/api/posts/notices/:id/edit", express.json({ limit: "300kb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const sessionSecret = (() => {
  try {
    return resolveSessionSecret();
  } catch {
    console.error("FATAL: SESSION_SECRET environment variable is required in production");
    process.exit(1);
  }
})();

const PgSession = connectPgSimple(session);

app.use(
  session({
    store: new PgSession({
      pool,
      tableName: "session",
      createTableIfMissing: true,
      pruneSessionInterval: 60,
    }),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    },
  }),
);

app.use(
  ["/api", "/objects"],
  createVerifiedSessionGuard((userId) => storage.getUser(userId), resolveKakaoRegistrationTerms),
);

// Serve attached assets
app.use("/attached_assets", express.static("attached_assets"));

app.use((req, res, next) => {
  const start = Date.now();
  const path =
    req.path.startsWith("/api/uploads/") && req.path !== "/api/uploads/request-url"
      ? "/api/uploads/[token]"
      : req.path.replace(/^(\/api\/admin\/directory)\/[^/]+/, "$1/[member]");

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  // Ensure the session table and expire index exist for efficient pruning queries.
  // We create the table here so the index can be added immediately, rather than
  // waiting for connect-pg-simple to create it lazily on first session write.
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "session" (
        "sid" varchar NOT NULL COLLATE "default",
        "sess" json NOT NULL,
        "expire" timestamp(6) NOT NULL,
        CONSTRAINT "session_pkey" PRIMARY KEY ("sid") NOT DEFERRABLE INITIALLY IMMEDIATE
      );
    `);
    await pool.query("CREATE INDEX IF NOT EXISTS session_expire_idx ON session (expire);");
    log("session_expire_idx index ensured on session table");
  } catch (err) {
    const msg = `Could not ensure session_expire_idx on session table: ${getErrorType(err)}`;
    if (process.env.NODE_ENV === "production") {
      console.error(`FATAL: ${msg}`);
      process.exit(1);
    }
    log(`Warning: ${msg}`);
  }

  const server = await registerRoutes(app);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const details =
      err && typeof err === "object"
        ? (err as { status?: unknown; statusCode?: unknown; message?: unknown })
        : {};
    const candidateStatus = details.status || details.statusCode;
    const status =
      typeof candidateStatus === "number" &&
      Number.isInteger(candidateStatus) &&
      candidateStatus >= 400 &&
      candidateStatus <= 599
        ? candidateStatus
        : 500;
    const message =
      typeof details.message === "string" && details.message
        ? details.message
        : "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`serving on port ${port}`);
    },
  );
})();
