"""Private service entrypoint. Fail closed if bootstrap has not completed."""

import os
import re
import secrets
import subprocess
import sys
import time
from pathlib import Path
import psycopg2

env = os.environ
database = env["PGDATABASE"]
if not re.fullmatch("[a-z][a-z0-9_]{2,45}", database):
    raise ValueError("Unsafe database identifier")
for _ in range(60):
    try:
        conn = psycopg2.connect(connect_timeout=3)
        break
    except psycopg2.OperationalError:
        time.sleep(2)
else:
    raise RuntimeError("Database unavailable")
with conn, conn.cursor() as cur:
    cur.execute("SELECT to_regclass('public.ir_config_parameter')")
    exists = bool(cur.fetchone()[0])
    if exists:
        cur.execute(
            "SELECT value FROM ir_config_parameter WHERE key='orbit.initialized'"
        )
        ready = cur.fetchone()
conn.close()
os.umask(0o077)
config = Path("/tmp/orbit.conf")
for name in ["PGHOST", "PGUSER", "PGPASSWORD", "PGPORT"]:
    if not re.fullmatch(r"[A-Za-z0-9_\.\-]+", env[name]):
        raise ValueError("Use alphanumeric, dash, period or underscore for " + name)
cron_threads = int(env.get("FIELDHUB_CRON_THREADS", "1"))
if not 1 <= cron_threads <= 8:
    raise ValueError("Choose 1 to 8 cron workers")
config.write_text(f"""[options]
db_name = {database}
dbfilter = ^{database}$
db_host = {env["PGHOST"]}
db_user = {env["PGUSER"]}
db_password = {env["PGPASSWORD"]}
db_port = {env["PGPORT"]}
report.url = http://127.0.0.1:8069
admin_passwd = {secrets.token_urlsafe(48)}
list_db = False
addons_path = /srv/odoo/addons,/srv/oca_addons/sign,/srv/oca_addons/account-financial-reporting,/srv/oca_addons/reporting-engine,/srv/oca_addons/server-ux,/srv/oca_addons/helpdesk,/srv/oca_addons/knowledge,/srv/oca_addons/server-tools,/srv/addons,/srv/custom_addons
data_dir = /data
http_interface = 0.0.0.0
max_cron_threads = {cron_threads}
""")
env["ODOO_RC"] = str(config)
base = [sys.executable, "/srv/odoo/odoo-bin"]
if not exists:
    subprocess.run(
        base
        + [
            "server",
            "-i",
            "fieldhub_operations,mep_suite",
            "--stop-after-init",
            "--no-http",
        ],
        check=True,
    )
    with open("/srv/scripts/bootstrap.py", "rb") as f:
        subprocess.run(base + ["shell", "--no-http"], stdin=f, check=True)
elif not ready:
    raise RuntimeError("Partial installation. Inspect the database before proceeding.")
for name in ["ORBIT_ADMIN_PASSWORD", "ORBIT_ADMIN_LOGIN"]:
    env.pop(name, None)
args = base + ["server"]
if sys.argv[1:] == ["upgrade"]:
    args += [
        "-i",
        "fieldhub_operations,mep_suite",
        "-u",
        "orbit_bridge,fieldhub_operations,mep_core,mep_commercial,mep_execution,mep_workforce,mep_ai_brain,mep_mobile_bridge,mep_business_apps,mep_suite",
        "--stop-after-init",
        "--no-http",
    ]
os.execv(args[0], args)
