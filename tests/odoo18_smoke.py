"""Use only against an isolated, disposable Odoo 18 database."""

import json
import os
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import urllib.request
from urllib.error import HTTPError
from pathlib import Path

url = os.environ["ODOO_URL"]
if (
    not url.startswith("http://127.0.0.1:")
    or os.environ.get("FIELDHUB_TEST_DISPOSABLE") != "1"
):
    raise RuntimeError("Requires disposable database")
suffix = secrets.token_hex(5)
with tempfile.TemporaryDirectory() as tmp:
    file = Path(tmp) / "mep_pm.db"
    with sqlite3.connect(file) as db:
        db.executescript("""
        CREATE TABLE users(id TEXT,username TEXT,name TEXT,role TEXT);
        CREATE TABLE projects(id TEXT,name TEXT,client TEXT,budget REAL);
        CREATE TABLE project_memberships(project_id TEXT,user_id TEXT,active INT);
        CREATE TABLE documents(id TEXT,project_id TEXT,name TEXT,attachment_name TEXT,attachment_data TEXT);
        CREATE TABLE boq_items(id TEXT,project_id TEXT,description TEXT,item_number TEXT,tender_quantity REAL,source_document_id TEXT);
        CREATE TABLE dailylogs(id TEXT,project_id TEXT,date TEXT,notes TEXT);
        INSERT INTO project_memberships VALUES('p','u',1);
        INSERT INTO documents VALUES('d','p','Scope','scope.csv','data:text/csv;base64,UGlwZQ==');
        INSERT INTO boq_items VALUES('b','p','Pipe','P1',8,'d');
        INSERT INTO dailylogs VALUES('l','p','2026-03-15','Pipe fitted');
        """)
        db.execute(
            "INSERT INTO projects VALUES('p',?, 'Demo', 1234)", ("Sample " + suffix,)
        )
        db.execute(
            "INSERT INTO users VALUES('u',?,'Installer','SiteEngineer')",
            ("test-" + suffix,),
        )
    cmd = [sys.executable, "migrate_sqlite_to_odoo.py", str(file), "--source", suffix]
    subprocess.check_call(cmd)
    for expected in ["imported", "already imported"]:
        summary = subprocess.check_output(cmd + ["--apply"], text=True)
        assert json.loads(summary.splitlines()[-1])["status"] == expected
        print("PASS", expected)


def call(path, body=None, token="", status=200, method=None):
    req = urllib.request.Request(
        url + "/api/" + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
        },
    )
    try:
        res = urllib.request.urlopen(req, timeout=15)
    except HTTPError as e:
        res = e
    assert res.status == status, (path, res.status)
    return json.load(res)


token = call(
    "auth/login",
    {"username": os.environ["ODOO_LOGIN"], "password": os.environ["ODOO_API_KEY"]},
)["token"]
assert call("me", token=token)["role"] == "Admin"
projects = call("projects", token=token)
matches = [p for p in projects if p["name"] == "Sample " + suffix]
assert len(matches) == 1
project_id = matches[0]["id"]
for route, key, value in [
    ("documents", "visibility", "internal"),
    ("boq", "tender_quantity", 8),
    ("dailylogs", "notes", "Pipe fitted"),
]:
    rows = call(route + "?project_id=" + project_id, token=token)
    assert len(rows) == 1 and rows[0][key] == value, route
doc = "documents/" + call("documents?project_id=" + project_id, token=token)[0]["id"]
assert call(doc + "/publish", {}, token)["visibility"] == "client"
assert call(doc, {"name": "Edited"}, token, method="PUT")["visibility"] == "internal"
snag = call(
    "punchlist",
    {"project_id": project_id, "item": "Cable tray sag", "location": "B1"},
    token,
    201,
)
assert call("punchlist/" + snag["id"], token=token)["location"] == "B1"
call("auth/logout", {}, token)
call("me", token=token, status=401)
print("PASS mobile login, project, document, BOQ, log, snag and logout")
