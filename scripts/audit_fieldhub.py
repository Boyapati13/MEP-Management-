"""Build a source inventory without running the retired SQLite server."""
from pathlib import Path
import re, subprocess

def git(*args):
    return subprocess.check_output(["git",*args]).decode("utf8",errors="replace")

files = git("ls-files").splitlines()
routes, controls, screens, policy = [], [], [], []
for f in files:
    if not f.startswith(("src/", "server/", "tests/legacy/", "custom_addons/", "migrations/", "octo-agent/", "erp/addons/")) and f not in ("index.html","mep_brain.ts","api-config.js","capacitor.config.ts"):
        continue
    if not f.endswith((".ts",".tsx",".py",".xml",".csv",".sql",".html",".js")):
        continue
    t = Path(f).read_text(encoding="utf-8",errors="replace")
    if f.endswith(".tsx"):
        screens.append(f)
    for i,line in enumerate(t.splitlines(),1):
        ref = f"{f}:{i}"
        for m in re.finditer(r"""(?:\b(?:router|app|api)\.(get|put|post|patch|delete|use)\s*\(\s*|@http.route\(\s*)['"\x60]([^'"\x60]+)""",line,re.I):
            routes.append(f"- {ref} · {m[1] or 'route'} {m[2]}")
        for m in re.finditer(r"<(?:button|Button|input|select|textarea)\b",line):
            controls.append(f"- {ref}:{m.start()+1} · {m[0][1:]}")
        if "/security/" in f and (f.endswith(".csv") or "<record" in line):
            policy.append(f"- {ref} · {line.strip().split(',')[0][:95]}")
for name,rows in [("controls",controls),("policy",policy),("routes",routes),("screens",screens)]:
    Path("docs",name+".txt").write_text("\n".join(rows)+"\n",encoding="utf8")
    print(name,len(rows))
nav = re.findall(r"\{ id: '([^']+)', label: '([^']+)'",Path("src/app/routes.ts").read_text())
print("navigation",len(nav))
content = """# FieldHub restoration inventory

The original 1.6.2 tree at 0a73037 and PR 64 at 6fa9499 have identical src/ trees. PR 63 at 47830e3 predates the Windows preview. The validation branch at e98636d runs a QWeb register page. The old server entry point deliberately refuses SQLite startup.

See [screens](docs/screens.txt), [control locations](docs/controls.txt), [route candidates](docs/routes.txt) and [policy definitions](docs/policy.txt). Static matches include component definitions and may miss dynamic controls, mounted paths and reports. They do not prove behavioral parity.

|Feature|Original FieldHub|Odoo equivalent|Current status|Final implementation|Verification|
|---|---|---|---|---|---|
"""
for key,label in nav:
    content+=f"|{label}|{key}|Pending mapping|Source retained|ORM workspace required|Pending|\n"
Path("FIELDHUB_ODOO_PARITY_MATRIX.md").write_text(content,encoding="utf8")
