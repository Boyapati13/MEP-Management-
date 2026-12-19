"""Read-only FieldHub SQLite snapshot to a single transactional Odoo import."""

import argparse
import base64
import json
import os
from pathlib import Path
import sqlite3
from urllib.parse import urlparse
import xmlrpc.client

TABLES = {
    "users": "id username name email phone role status",
    "projects": "id name client status start_date end_date budget",
    "project_memberships": "project_id user_id active",
    "documents": "id project_id name category revision date_added attachment_name attachment_data tender_package material_type manufacturer model_ref approval_ref",
    "boq_items": "id project_id item_number description unit tender_quantity tender_rate tender_amount revised_quantity installed_quantity claimed_quantity certified_quantity discipline system building floor area source_document_id",
    "dailylogs": "id project_id date trade weather crew notes",
}


def snapshot(file):
    data = {}
    with sqlite3.connect(file.resolve().as_uri() + "?mode=ro", uri=True) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        db.row_factory = sqlite3.Row
        for table, columns in TABLES.items():
            present = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
            keys = [key for key in columns.split() if key in present]
            if not set(columns.split()[:2]) <= present:
                raise ValueError(f"Missing table or key in {table}")
            rows = data[table] = []
            for item in db.execute(f"SELECT {','.join(keys)} FROM {table}"):
                row = {k: v for k, v in dict(item).items() if v is not None}
                if table == "documents" and row.get("attachment_data"):
                    raw = row["attachment_data"]
                    if isinstance(raw, bytes):
                        raw = base64.b64encode(raw).decode()
                    if raw.startswith("data:"):
                        raw = raw.split(",", 1)[1]
                    base64.b64decode(raw, validate=True)
                    row["attachment_data"] = raw
                rows.append(row)
    projects = {p["id"] for p in data["projects"]}
    users = {u["id"] for u in data["users"]}
    for rows in data.values():
        for row in rows:
            if "project_id" in row and row["project_id"] not in projects:
                raise ValueError("Orphaned project reference")
            if "user_id" in row and row["user_id"] not in users:
                raise ValueError("Orphaned membership")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument(
        "--source", required=True, help="Stable source identifier, e.g. fieldhub-legacy"
    )
    parser.add_argument(
        "--namespace-logins",
        action="store_true",
        help="Prefix imported logins with source to avoid collisions such as admin",
    )
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    data = snapshot(args.file)
    if args.namespace_logins:
        for user in data["users"]:
            user["username"] = args.source + "-" + user["username"]
    for table in data:
        data[table].sort(
            key=lambda row: (
                row.get("id", ""),
                row.get("project_id", ""),
                row.get("user_id", ""),
            )
        )
    print(json.dumps({table: len(rows) for table, rows in data.items()}))
    if not args.apply:
        return
    url = os.environ["ODOO_URL"].rstrip("/")
    target = urlparse(url)
    if target.scheme != "https" and not (
        target.scheme == "http" and target.hostname in {"localhost", "127.0.0.1"}
    ):
        raise ValueError("Use HTTPS or a loopback connection")
    db, login, key = [os.environ[k] for k in ("ODOO_DB", "ODOO_LOGIN", "ODOO_API_KEY")]
    uid = xmlrpc.client.ServerProxy(url + "/xmlrpc/2/common").authenticate(
        db, login, key, {}
    )
    if not uid:
        raise SystemExit("Authentication failed")
    result = xmlrpc.client.ServerProxy(url + "/xmlrpc/2/object").execute_kw(
        db, uid, key, "mep.import.batch", "import_snapshot", [args.source, data]
    )
    print(json.dumps(result))


if __name__ == "__main__":
    main()
