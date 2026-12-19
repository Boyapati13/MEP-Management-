import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  appendFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "fieldhub-recovery-"));
const source = join(root, "source.db"),
  target = join(root, "restored.db"),
  folder = join(root, "backups");
const cli = process.argv[2]
  ? [resolve(process.argv[2])]
  : ["--import", "tsx", "scripts/backup_sqlite.ts"];
function run(db, args, ok = true) {
  const cmd = spawnSync(process.execPath, [...cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, MEP_DB_PATH: db, BACKUP_DIR: folder },
  });
  assert.equal(cmd.status === 0, ok, cmd.stderr || cmd.stdout);
}
try {
  const live = new DatabaseSync(source);
  live.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE users(id TEXT); CREATE TABLE projects(id TEXT); CREATE TABLE tasks(id TEXT);
    CREATE TABLE _migrations(id TEXT); CREATE TABLE sessions(token TEXT);
    CREATE TABLE warehouse_stock(id TEXT,current_stock REAL);
    INSERT INTO sessions VALUES('old'); INSERT INTO projects VALUES('test');
    INSERT INTO warehouse_stock VALUES('cable',12.5);`);
  run(source, ["--scheduled"]);
  run(source, ["--scheduled"]);
  const copies = readdirSync(folder).filter((n) => n.endsWith(".db"));
  assert.equal(copies.length, 1);
  const snapshot = join(folder, copies[0]);
  live.exec("UPDATE warehouse_stock SET current_stock=0");
  run(source, ["--restore", snapshot], false);
  live.close();
  run(target, ["--restore", snapshot]);
  const check = new DatabaseSync(target);
  assert.equal(
    check.prepare("SELECT current_stock FROM warehouse_stock").get()
      .current_stock,
    12.5,
  );
  assert.equal(check.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  check.close();
  run(source, ["--restore", snapshot]);
  assert.ok(readdirSync(root).some((n) => n.startsWith("source.db.restore_")));
  const before = readFileSync(target);
  appendFileSync(snapshot, "damage");
  run(target, ["--restore", snapshot], false);
  assert.deepEqual(readFileSync(target), before);
  console.log(
    "PASS automatic backup, live WAL, recovery to new and existing databases, session invalidation and corrupt backup refusal",
  );
} finally {
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
}
