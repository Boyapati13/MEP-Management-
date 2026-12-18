import fs from "node:fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";

export const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
export const DB_PATH = process.env.MEP_DB_PATH || path.join(process.cwd(), "mep_pm.db");
export const db = new DatabaseSync(DB_PATH);

// Take a consistent SQLite copy before any schema initializers run on Railway.
if (process.env.RAILWAY_SERVICE_ID && process.env.NODE_ENV === "production") {
  const snapshot = DB_PATH + ".before-1.6.0";
  if (!fs.existsSync(snapshot) && db.prepare("SELECT 1 FROM sqlite_schema WHERE name='users'").get()) {
    const pending = snapshot + ".tmp";
    fs.rmSync(pending, { force: true });
    db.prepare("VACUUM INTO ?").run(pending);
    fs.chmodSync(pending, 0o600);
    const copy = new DatabaseSync(pending, { readOnly: true });
    try {
      if (copy.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
        throw new Error("Pre-upgrade database check failed");
      }
    } finally {
      copy.close();
    }
    fs.renameSync(pending, snapshot);
    console.info("Verified pre-1.6.0 database snapshot");
  }
}

export function rowToDict(row: any): Record<string, any> | null {
  if (!row) return null;
  return { ...row };
}
