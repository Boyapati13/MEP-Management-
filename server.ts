import {execFile} from "node:child_process";
import express from "express";
import fs from "fs";
import path from "path";
import { db, PORT } from "./server/db/connection";
import { initDb } from "./server/db/schema";
import { runMigrations } from "./server/db/migrations";
import { configureAppMiddleware } from "./server/middleware/cors";
import { registerAllServerRoutes } from "./server/routes";

async function startServer() {
  db.exec("PRAGMA busy_timeout = 10000;");
  db.exec("PRAGMA journal_mode = WAL;");
  initDb();
  runMigrations(db);

  if (process.env.FIELDHUB_DESKTOP_LOCAL==="1" && fs.existsSync("runtime/backup.cjs")) {
    let running=false;
    const schedule=()=>{
      if(running)return;
      running=true;
      execFile(process.execPath,[path.resolve("runtime/backup.cjs"),"--scheduled"],{
        windowsHide:true,env:{...process.env,MEP_BOOTSTRAP_ADMIN_PASSWORD:""}
      },error=>{
        running=false;
        if(error)console.error(JSON.stringify({event:"desktop_backup_failed",code:error.code}));
      });
    };
    schedule();
    setInterval(schedule,3600000).unref();
  }

  const app = express();
  app.disable("x-powered-by");
  configureAppMiddleware(app);
  registerAllServerRoutes(app);

  const GITHUB_RELEASE_BASE = "https://github.com/Boyapati13/MEP-Management-/releases/latest/download";

  app.get("/api/mobile/android-apk", (_req, res) => {
    const apkPath = path.join(process.cwd(), "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    if (fs.existsSync(apkPath)) {
      res.download(apkPath, "MEP-FieldHub-Android.apk");
      return;
    }
    res.redirect(302, `${GITHUB_RELEASE_BASE}/MEP-FieldHub-Android.apk`);
  });

  app.get("/api/desktop/windows-exe", (_req, res) => {
    const exePath = path.join(process.cwd(), "dist", "MEP-FieldHub-Windows.exe");
    if (fs.existsSync(exePath)) {
      res.download(exePath, "MEP-FieldHub-Windows.exe");
      return;
    }
    res.redirect(302, `${GITHUB_RELEASE_BASE}/MEP-FieldHub-Windows.exe`);
  });

  // Catch unmatched API routes - NEVER let API calls fall through to Vite SPA middleware
  app.all("/api/*", (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.path}` });
  });

  // Global Express error handler for API routes
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith("/api/")) {
      if (/^Duplicate project (sku|employee_id|po_number)$/.test(err?.message)) {
        res.status(409).json({error:err.message, code:"DUPLICATE_REFERENCE"});
        return;
      }
      const statusCode = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
      if (statusCode >= 500) console.error(`API Error on ${req.method} ${req.path}:`, err);
      res.status(statusCode).json({
        error: statusCode >= 500 ? "Internal server error" : err?.message || "Request failed",
        code: statusCode >= 500 ? "INTERNAL_ERROR" : err?.code || "REQUEST_ERROR",
      });
      return;
    }
    next(err);
  });

  // Vite development middleware or static file serving
  if (process.env.NODE_ENV === "test") {
    // In test mode, omit Vite dev server to allow instantaneous startup
  } else if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    for (const directory of ["assets", "frontend", "original_drawings", "vendor"]) {
      app.use(`/${directory}`, express.static(path.join(distPath, directory), { index: false }));
    }
    for (const file of ["index.html", "api-config.js", "manifest.json"]) {
      app.get(`/${file}`, (_req, res, next) => {
        res.sendFile(path.join(distPath, file), (error) => { if (error) next(error); });
      });
    }
    app.get("*", (req, res) => {
      if (path.posix.extname(req.path)) {
        res.sendStatus(404);
        return;
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const host = process.env.FIELDHUB_DESKTOP_LOCAL === "1" ? "127.0.0.1" : "0.0.0.0";
  app.listen(PORT, host, () => {
    console.log(`Server running on http://${host}:${PORT}`);
  });
}

startServer().catch(err => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
