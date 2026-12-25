import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import viteConfig from "../vite.config";
import { injectSeo } from "./seo";

const viteLogger = createLogger();

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

function webPath(req: express.Request): string | undefined {
  try {
    return path.posix.normalize(decodeURIComponent(req.path).replaceAll("\\", "/"));
  } catch {
    return undefined;
  }
}

// Only the two bundled logo imports need Vite's local filesystem URLs.
const devLogoPaths = new Set(
  ["symbol-logo.svg", "community-logo-white.svg"].map(
    (file) => "/@fs" + path.resolve(import.meta.dirname, "../attached_assets/public-home", file),
  ),
);

function protectWorkFiles(development: boolean): express.RequestHandler {
  return (req, res, next) => {
    const pathname = webPath(req);
    if (
      !pathname ||
      (/(?:^|\/)(?:attached_assets|@assets)(?:\/|$)/i.test(pathname) &&
        !(development && devLogoPaths.has(pathname)))
    ) {
      res.status(404).type("text/plain").send("Not found");
      return;
    }
    next();
  };
}

const missingAsset = /\.(?:js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|svg|avif|webp|gif|ico)$/i;
const serverFile = /\.(?:php\d*|asp|aspx|jsp|sql|bak|ini|conf|log|ya?ml|json|txt)(?:\/|$)/i;
const servicePath = /^\/(?:env|wp-admin|wp-content|wp-includes|actuator)(?:\/|$)/i;

// Apply only after the actual public files. A missing resource must not boot the SPA.
function checkSpaFallback(req: express.Request, res: express.Response, next: express.NextFunction) {
  const pathname = webPath(req);
  if (pathname === "/api" || pathname?.startsWith("/api/")) {
    res.status(404).json({ message: "요청한 API를 찾을 수 없습니다" });
    return;
  }
  if (
    !pathname ||
    pathname.replace(/^\/\.well-known\//, "/").includes("/.") ||
    missingAsset.test(pathname) ||
    serverFile.test(pathname) ||
    servicePath.test(pathname)
  ) {
    res.status(404).type("text/plain").send("Not found");
    return;
  }
  next();
}

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  app.use(protectWorkFiles(true));
  app.use(vite.middlewares);
  app.use(checkSpaFallback);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(import.meta.dirname, "..", "client", "index.html");

      // Keep the entry URL stable; Vite handles invalidation when source files change.
      const template = await fs.promises.readFile(clientTemplate, "utf-8");
      const transformed = await vite.transformIndexHtml(url, template);
      const page = await injectSeo(req, transformed);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express, distPath = path.resolve(import.meta.dirname, "public")) {
  const resolvedDistPath = path.resolve(distPath);

  if (!fs.existsSync(resolvedDistPath)) {
    throw new Error(
      `Could not find the build directory: ${resolvedDistPath}, make sure to build the client first`,
    );
  }

  app.use(protectWorkFiles(false));
  app.use(
    express.static(resolvedDistPath, {
      // 루트 HTML도 아래 SEO 처리를 거쳐 canonical을 포함한다.
      index: false,
      setHeaders: (res, filePath) => {
        if (path.basename(filePath) === "index.html") {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }),
  );

  app.use(checkSpaFallback);

  // fall through to index.html if the file doesn't exist
  app.use("*", async (req, res, next) => {
    try {
      const template = await fs.promises.readFile(
        path.resolve(resolvedDistPath, "index.html"),
        "utf-8",
      );
      const page = await injectSeo(req, template);
      res
        .status(200)
        .set({
          "Content-Type": "text/html",
          "Cache-Control": "no-cache",
        })
        .end(page);
    } catch (error) {
      next(error);
    }
  });
}
