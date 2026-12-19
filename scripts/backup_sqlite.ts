/**
 * MEP Management Platform — V1.4.1 SQLite WAL-Safe Backup
 * Creates a timestamped backup, computes SHA-256 digest, verifies integrity,
 * and conducts a restore-read smoke test.
 *
 * Usage:
 *   npx tsx scripts/backup_sqlite.ts
 *   npx tsx scripts/backup_sqlite.ts --verify
 *   npx tsx scripts/backup_sqlite.ts --restore backups/mep_2026-09-21_00-00-00.db
 */
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const DB_PATH = process.env.MEP_DB_PATH ?? process.env.DB_PATH ?? path.join(process.cwd(), 'mep_pm.db');
const BACKUP_DIR = process.env.BACKUP_DIR ?? path.join(process.cwd(), 'backups');
const RETENTION_DAYS = Number(process.env.BACKUP_RETENTION_DAYS ?? '14');
const BACKUP_NAME = /^mep_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:_[a-f0-9-]{36})?\.db$/;

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

function sha256file(filePath: string): string {
  const fd=fs.openSync(filePath,'r');
  const hash=crypto.createHash('sha256');
  const chunk=Buffer.alloc(1024*1024);
  try {
    let count;
    while ((count=fs.readSync(fd,chunk,0,chunk.length,null))>0) hash.update(chunk.subarray(0,count));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function logStep(msg: string) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

async function performBackup(): Promise<string> {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Source database not found: ${DB_PATH}`);
  }

  ensureDir(BACKUP_DIR);

  const ts = timestamp();
  const backupName = `mep_${ts}_${crypto.randomUUID()}.db`;
  const backupPath = path.join(BACKUP_DIR, backupName);

  logStep(`Creating WAL-safe backup: ${backupPath}`);

  const source = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    await sqliteBackup(source, backupPath);
  } finally {
    source.close();
  }
  fs.chmodSync(backupPath, 0o600);

  // Compute and store SHA-256 digest
  const digest = sha256file(backupPath);
  const digestPath = `${backupPath}.sha256`;
  fs.writeFileSync(digestPath, `${digest}  ${backupName}\n`, 'utf8');

  logStep(`Backup SHA-256: ${digest}`);
  logStep(`Digest file: ${digestPath}`);

  const stats = fs.statSync(backupPath);
  logStep(`Backup size: ${(stats.size / 1024).toFixed(1)} KB`);

  return backupPath;
}

function verifyBackup(backupPath: string): boolean {
  logStep(`Verifying backup: ${backupPath}`);

  if (!fs.existsSync(backupPath)) {
    console.error(`Backup file not found: ${backupPath}`);
    return false;
  }

  const digestPath = `${backupPath}.sha256`;
  if (!fs.existsSync(digestPath)) {
    console.error(`Digest file not found: ${digestPath}`);
    return false;
  }

  // Check digest
  const expectedDigestLine = fs.readFileSync(digestPath, 'utf8').trim();
  const [expectedDigest] = expectedDigestLine.split(/\s+/);
  const actualDigest = sha256file(backupPath);

  if (expectedDigest !== actualDigest) {
    console.error(`INTEGRITY FAIL: expected ${expectedDigest} but got ${actualDigest}`);
    return false;
  }

  logStep(`SHA-256 verified: ${actualDigest}`);

  const snapshot = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const checks = snapshot.prepare('PRAGMA quick_check').all();
    if (checks.length !== 1 || checks[0].quick_check !== 'ok') {
      console.error('SQLite quick_check failed for the backup');
      return false;
    }
    const tables = new Set(snapshot.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
    const requiredTables = ['users', 'projects', 'tasks', '_migrations'];
    const missingTables = requiredTables.filter(t => !tables.has(t));
    if (missingTables.length > 0) {
      console.error(`Backup missing expected tables: ${missingTables.join(', ')}`);
      return false;
    }
    logStep(`Smoke test passed — tables verified: ${requiredTables.join(', ')}`);
  } finally {
    snapshot.close();
  }

  return true;
}

function pruneOldBackups() {
  logStep(`Pruning backups older than ${RETENTION_DAYS} days...`);
  const cutoffMs = RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const now = Date.now();

  const files = fs.readdirSync(BACKUP_DIR).filter(f => BACKUP_NAME.test(f));
  let pruned = 0;

  for (const file of files) {
    const fullPath = path.join(BACKUP_DIR, file);
    const stat = fs.statSync(fullPath);
    if (now - stat.mtimeMs > cutoffMs) {
      fs.unlinkSync(fullPath);
      const digestFile = `${fullPath}.sha256`;
      if (fs.existsSync(digestFile)) fs.unlinkSync(digestFile);
      pruned++;
      logStep(`Removed expired backup: ${file}`);
    }
  }

  logStep(`Pruned ${pruned} expired backup(s)`);
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];

  console.log('═══════════════════════════════════════════════════════');
  console.log('  MEP Management Platform — SQLite Backup Utility v1.4.1');
  console.log('═══════════════════════════════════════════════════════');

  if (!Number.isFinite(RETENTION_DAYS) || RETENTION_DAYS<1) throw Error('Invalid retention');
  if (mode && !['--scheduled','--verify','--restore'].includes(mode)) throw Error('Unknown backup command');
  if(mode==='--scheduled'){
    ensureDir(BACKUP_DIR);
    const latest=fs.readdirSync(BACKUP_DIR).filter(f=>BACKUP_NAME.test(f)).sort().pop();
    if(latest){
      const file=path.join(BACKUP_DIR,latest);
      if(Date.now()-fs.statSync(file).mtimeMs<24*3600000 && verifyBackup(file))return;
    }
  }
  if (mode === '--restore') {
    if(!args[1])throw Error('Provide a verified backup to restore');
    const src = args[1];
    logStep(`Restoring database from: ${src}`);
    if (!verifyBackup(src)) {
      console.error('Restore aborted — backup verification failed');
      process.exit(1);
    }
    if (['-wal', '-shm', '-journal'].some(suffix => fs.existsSync(DB_PATH + suffix))) {
      throw new Error('Stop the application and close all connections before restoring its database.');
    }
    if(path.resolve(src)===path.resolve(DB_PATH))throw Error("Choose a separate target database");
    const pending=DB_PATH+'.pending-'+crypto.randomUUID();
    try {
      fs.copyFileSync(src,pending,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(pending,0o600);
      const expected=fs.readFileSync(src+'.sha256','utf8').trim().split(/\s+/)[0];
      if(sha256file(pending)!==expected)throw Error('Restore copy failed verification');
      const restored=new DatabaseSync(pending);
      try {
        // A recovery must never reactivate previously revoked sessions.
        if(restored.prepare("SELECT 1 FROM sqlite_schema WHERE name='sessions'").get()) restored.exec("DELETE FROM sessions");
        restored.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        if(restored.prepare('PRAGMA quick_check').get()?.quick_check!=='ok')throw Error('Restore integrity check failed');
      } finally {restored.close()}
      if(fs.existsSync(DB_PATH)){
        const restorePath=DB_PATH+'.restore_'+timestamp()+'_'+crypto.randomUUID();
        fs.copyFileSync(DB_PATH,restorePath,fs.constants.COPYFILE_EXCL);
        logStep(`Current DB backed up to: ${restorePath}`);
      }
      fs.renameSync(pending,DB_PATH);
    } finally {fs.rmSync(pending,{force:true})}
    logStep(`Database restored successfully from ${src}`);
    return;
  }

  if (mode === '--verify') {
    const backups = fs.readdirSync(BACKUP_DIR)
      .filter(f => BACKUP_NAME.test(f))
      .sort()
      .reverse();

    if (backups.length === 0) {
      console.error('No backups found to verify');
      process.exit(1);
    }

    const latest = path.join(BACKUP_DIR, backups[0]);
    const ok = verifyBackup(latest);
    process.exit(ok ? 0 : 1);
  }

  // Default: perform backup + verify + prune
  try {
    const backupPath = await performBackup();
    const ok = verifyBackup(backupPath);
    if (!ok) {
      console.error('Post-backup verification failed — backup may be corrupt');
      process.exit(1);
    }
    pruneOldBackups();
    console.log('');
    logStep('✓ Backup completed, verified, and retention enforced');
  } catch (err: any) {
    console.error('Backup failed:', err.message);
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
