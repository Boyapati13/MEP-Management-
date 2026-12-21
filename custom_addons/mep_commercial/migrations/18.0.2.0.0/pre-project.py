"""Preserve original project links. Never choose between conflicting assignments."""

from psycopg2 import sql


def migrate(cr, version):
    for table in ("purchase_order", "sale_order"):
        cr.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=%s",
            [table],
        )
        columns = {row[0] for row in cr.fetchall()}
        if "mep_project_id" not in columns:
            continue
        target = sql.Identifier(table)
        if "project_id" not in columns:
            cr.execute(
                sql.SQL(
                    "ALTER TABLE {} RENAME COLUMN mep_project_id TO project_id"
                ).format(target)
            )
            continue
        cr.execute(
            sql.SQL(
                "SELECT id FROM {} WHERE mep_project_id IS NOT NULL AND project_id IS NOT NULL AND mep_project_id <> project_id LIMIT 1"
            ).format(target)
        )
        conflict = cr.fetchone()
        if conflict:
            raise ValueError(
                f"Reconcile project assignments on {table} {conflict[0]} before upgrade"
            )
        cr.execute(
            sql.SQL(
                "UPDATE {} SET project_id=mep_project_id WHERE mep_project_id IS NOT NULL AND project_id IS NULL"
            ).format(target)
        )
        cr.execute(
            sql.SQL(
                "ALTER TABLE {} RENAME COLUMN mep_project_id TO legacy_mep_project_id"
            ).format(target)
        )
