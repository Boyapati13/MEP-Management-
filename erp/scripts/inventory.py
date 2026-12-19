"""Generate a licence and installation inventory from a pinned checkout and a test database export."""

import ast
import csv
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = Path(sys.argv[1]).resolve()
installed = set(Path(sys.argv[2]).read_text().splitlines())
revision = subprocess.check_output(
    ["git", "-C", source, "rev-parse", "HEAD"], text=True
).strip()
if revision != (root / "ODOO_REVISION").read_text().strip():
    raise SystemExit("Odoo checkout must match ODOO_REVISION")
rows = []
for origin, directory in [
    ("Community", source / "addons"),
    ("Core", source / "odoo/addons"),
    ("FieldHub", root / "addons"),
]:
    for manifest in sorted(directory.glob("*/__manifest__.py")):
        name = manifest.parent.name
        meta = ast.literal_eval(manifest.read_text())
        rows.append(
            [
                name,
                origin,
                meta.get("license", "Unspecified"),
                meta.get("category", ""),
                "installed" if name in installed else "absent",
                " ".join(meta.get("depends", [])),
            ]
        )
missing = installed.difference(row[0] for row in rows)
if missing:
    raise SystemExit(f"Unmatched installed modules {missing}")
with (root / "legal/addons.csv").open("w", newline="") as output:
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(
        [
            "module",
            "source",
            "manifest_licence",
            "category",
            "test_database",
            "dependencies",
        ]
    )
    writer.writerows(rows)
