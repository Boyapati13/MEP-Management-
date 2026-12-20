"""Offline Windows upgrade. Never archive a live, incomplete or divergent snapshot."""

import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import xmlrpc.client
from contextlib import closing

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from migrate_sqlite_to_odoo import TABLES, snapshot


def fingerprint(path):
    if path.is_symlink() or any(
        Path(str(path) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")
    ):
        raise ValueError(
            "Close the old application and supply a checkpointed database."
        )
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inspect(path):
    with closing(
        sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    ) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("SQLite foreign key check failed")
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'"):
            if name.startswith("sqlite_"):
                continue
            quoted = '"' + name.replace('"', '""') + '"'
            if not db.execute("SELECT 1 FROM " + quoted + " LIMIT 1").fetchone():
                continue
            if name not in TABLES:
                raise ValueError("Unmapped populated table: " + name)
            extra = {
                row[1] for row in db.execute("PRAGMA table_info(" + quoted + ")")
            } - set(TABLES[name].split())
            for field in extra:
                column = '"' + field.replace('"', '""') + '"'
                if db.execute(
                    f"SELECT 1 FROM {quoted} WHERE {column} IS NOT NULL LIMIT 1"
                ).fetchone():
                    raise ValueError("Unmapped populated column: " + name + "." + field)


def upgrade(path):
    backup = path.with_name(path.name + ".migrated.bak")
    if backup.exists():
        raise FileExistsError(
            "A migrated backup already exists. Review the two snapshots."
        )
    digest = fingerprint(path)
    inspect(path)
    data = snapshot(path)
    for user in data["users"]:
        user["username"] = "desktop-" + user["username"]
    for rows in data.values():
        rows.sort(
            key=lambda r: (
                r.get("id", ""),
                r.get("project_id", ""),
                r.get("user_id", ""),
            )
        )
    if fingerprint(path) != digest:
        raise RuntimeError("Source changed during validation")
    db, login, key = [os.environ[k] for k in ("ODOO_DB", "ODOO_LOGIN", "ODOO_API_KEY")]
    url = "http://127.0.0.1:8069/xmlrpc/2/"
    uid = xmlrpc.client.ServerProxy(url + "common").authenticate(db, login, key, {})
    if not uid:
        raise PermissionError("Odoo authentication failed")
    result = xmlrpc.client.ServerProxy(url + "object").execute_kw(
        db, uid, key, "mep.import.batch", "import_snapshot", ["desktop", data]
    )
    counts = {k: len(v) for k, v in data.items()}
    report = dict(
        sha256=digest,
        database=db,
        sqlite=counts,
        postgresql=result["counts"],
        batch=result["batch"],
    )
    if counts != result["counts"] or fingerprint(path) != digest:
        raise RuntimeError("Cutover refused: reconciliation failed")
    log = json.dumps(report, sort_keys=True)
    path.with_suffix(".reconciliation.json").write_text(log, encoding="utf-8")
    print(log)
    # Hard link is exclusive and cannot replace a prior backup, even on retry.
    os.link(path, backup)
    if fingerprint(backup) != digest or not path.samefile(backup):
        raise RuntimeError("Backup verification failed")
    path.unlink()


if __name__ == "__main__":
    upgrade(Path(sys.argv[1]))
