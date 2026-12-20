import hashlib
import json
import re
from odoo import api, fields, models, Command
from odoo.exceptions import AccessError, ValidationError

ROLES = (
    "Admin",
    "ProjectManager",
    "CommercialManager",
    "SiteEngineer",
    "SiteSupervisor",
    "Worker",
    "QAQC",
    "SafetyOfficer",
    "Subcontractor",
    "Consultant",
    "Client",
)


class ImportBatch(models.Model):
    _name = "mep.import.batch"
    _description = "FieldHub migration receipt"

    source = fields.Char(required=True)
    digest = fields.Char(required=True)
    mapping = fields.Json(groups="base.group_system")
    company_id = fields.Many2one("res.company", required=True)
    _sql_constraints = [("one_source", "unique(source)", "Source already imported.")]

    @api.model
    def import_snapshot(self, source, data):
        if not self.env.user.has_group(
            "base.group_system"
        ) or not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError("System and FieldHub administrator required.")
        if not re.fullmatch(r"[a-z0-9_-]{1,48}", source):
            raise ValidationError("Invalid source key")
        digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
        previous = self.search([("source", "=", source)])
        if previous:
            if previous.digest != digest or previous.company_id != self.env.company:
                raise ValidationError(
                    "Source changed. Reconcile before importing a new baseline."
                )
            return {"status": "already imported", "batch": previous.id}
        batch = self.create(
            {"source": source, "digest": digest, "company_id": self.env.company.id}
        )
        ids = {key: {} for key in data}

        def put(table, row, model, vals):
            key = row["id"]
            if not key or key in ids[table]:
                raise ValidationError("Duplicate or empty source ID in " + table)
            record = (
                self.env[model]
                .with_context(no_reset_password=True, tracking_disable=True)
                .create(vals)
            )
            ids[table][key] = record.id
            return record

        if set(data) != {
            "projects",
            "users",
            "project_memberships",
            "documents",
            "boq_items",
            "dailylogs",
        }:
            raise ValidationError("Unexpected import data.")
        for u in data["users"]:
            role = u["role"]
            if role not in ROLES or not u["username"].strip():
                raise ValidationError("Unknown role or empty login")
            if (
                self.env["res.users"]
                .with_context(active_test=False)
                .search_count([("login", "=", u["username"].strip())])
            ):
                raise ValidationError(
                    "Login already exists. Review the identities or use --namespace-logins."
                )
            group = self.env.ref("mep_core.group_" + role)
            put(
                "users",
                u,
                "res.users",
                dict(
                    login=u["username"].strip(),
                    name=u.get("name") or u["username"],
                    email=u.get("email"),
                    phone=u.get("phone"),
                    active=False,
                    company_id=self.env.company.id,
                    company_ids=[Command.set(self.env.company.ids)],
                    groups_id=[Command.set([group.id])],
                ),
            )
        members = {}
        for link in data["project_memberships"]:
            if link.get("active", 1):
                members.setdefault(link["project_id"], []).append(
                    ids["users"][link["user_id"]]
                )
        for p in data["projects"]:
            put(
                "projects",
                p,
                "project.project",
                dict(
                    name=p["name"],
                    company_id=self.env.company.id,
                    mep_members=[Command.set(members.get(p["id"], []))],
                    mep_client=p.get("client"),
                    mep_status=p.get("status"),
                    mep_budget=p.get("budget", 0),
                    date_start=p.get("start_date") or False,
                    date=p.get("end_date") or False,
                    privacy_visibility="employees",
                ),
            )
        for table, model, keys in [
            (
                "documents",
                "mep.document",
                "name category revision date_added attachment_data attachment_name tender_package material_type manufacturer model_ref approval_ref",
            ),
            (
                "boq_items",
                "mep.boq.item",
                "item_number unit tender_quantity tender_rate tender_amount revised_quantity installed_quantity claimed_quantity certified_quantity discipline system building floor area",
            ),
            ("dailylogs", "mep.dailylog", "date trade weather crew notes"),
        ]:
            for row in data[table]:
                vals = {k: row[k] for k in keys.split() if k in row}
                vals["project_id"] = ids["projects"][row["project_id"]]
                if table == "dailylogs":
                    vals["name"] = "Daily log " + row.get("date", row["id"])
                if table == "boq_items":
                    vals["name"] = row["description"]
                    if row.get("source_document_id"):
                        vals["document_id"] = ids["documents"][
                            row["source_document_id"]
                        ]
                put(table, row, model, vals)
        batch.mapping = ids
        return {
            "status": "imported",
            "batch": batch.id,
            "counts": {k: len(v) for k, v in data.items()},
        }
