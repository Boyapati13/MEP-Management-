"""Build a source inventory without running the retired SQLite server."""
from pathlib import Path
import re, subprocess

def git(*args):
    return subprocess.check_output(["git",*args]).decode("utf8",errors="replace")

files = git("ls-tree","-r","--name-only","6fa9499").splitlines()
routes, controls, screens, policy = [], [], [], []
for f in files:
    if not f.startswith(("src/", "server/", "tests/legacy/", "custom_addons/", "migrations/", "octo-agent/", "erp/addons/")) and f not in ("index.html","mep_brain.ts","api-config.js","capacitor.config.ts"):
        continue
    if not f.endswith((".ts",".tsx",".py",".xml",".csv",".sql",".html",".js")):
        continue
    if not Path(f).is_file(): continue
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
import ast

source = ast.parse(Path("custom_addons/mep_suite/workspace.py").read_text())
values = {node.targets[0].id: ast.literal_eval(node.value) for node in source.body
          if isinstance(node, ast.Assign) and isinstance(node.targets[0],ast.Name)}
registers = values["REGISTERS"]
models = {"dashboard":"project.task","users":"res.users","companies":"res.company",
          "leave":"hr.leave","leave-approvals":"hr.leave","punch-clock":"hr.attendance",
          "workforce":"hr.employee","progress":"project.task","messages":"mail.message",
          "admin-profile":"res.users","inspections":"Inspection mapping required",
          "worker-assignments":"project.task","actions":"mail.activity"}
for key,label in nav+[("calendar","Calendar"),("reports","Reports"),("incidents","Safety incidents")]:
    model = registers[key][0] if key in registers else models.get(key,"Mapping pending")
    status = "Source retained"
    implementation = "ORM workflow pending"
    test = "Pending"
    if key in registers:
        status = "Partial register"
        implementation = "List, search and detail"
        test = "Admin page and ORM read"
        if key in values["CREATE"]:
            implementation += ", create"
            test += ", QA create and read"
    elif key in ("dashboard","calendar"):
        model = "project.task"
        status = "Partial"
        implementation = "Live task filters" if key=="dashboard" else "Paged task deadlines and timeline"
        test = "Admin browser"
    content+=f"|{label}|{key}|{model}|{status}|{implementation}|{test}|\n"
Path("FIELDHUB_ODOO_PARITY_MATRIX.md").write_text(content,encoding="utf8")
