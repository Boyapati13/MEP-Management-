from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError


class ProjectTask(models.Model):
    _inherit = "project.task"

    fieldhub_planned_start = fields.Date(string="Planned start", index=True)


class Project(models.Model):
    _inherit = "project.project"

    mep_members = fields.Many2many(
        "res.users",
        "mep_members_rel",
        "project_id",
        "user_id",
        groups="mep_core.group_Admin,base.group_system",
    )
    mep_client = fields.Char()
    mep_budget = fields.Float(
        groups="mep_core.group_Admin,mep_core.group_ProjectManager,mep_core.group_CommercialManager"
    )
    mep_status = fields.Char()


class Scoped(models.AbstractModel):
    _name = "mep.scoped"
    _description = "FieldHub project record"

    name = fields.Char(required=True)
    project_id = fields.Many2one(
        "project.project", required=True, index=True, ondelete="restrict"
    )
    company_id = fields.Many2one(
        related="project_id.company_id", store=True, index=True
    )
    trade = fields.Char()
    notes = fields.Text()

    def write(self, vals):
        if "project_id" in vals and any(
            row.project_id.id != vals["project_id"] for row in self
        ):
            raise ValidationError("Project cannot be reassigned.")
        return super().write(vals)


class Published(models.AbstractModel):
    _name = "mep.published"
    _inherit = "mep.scoped"
    _description = "Explicit client publication"

    visibility = fields.Selection(
        [("internal", "Internal"), ("client", "Client")],
        default="internal",
        required=True,
        readonly=True,
        copy=False,
    )
    published_by = fields.Many2one("res.users", readonly=True, copy=False)
    published_at = fields.Datetime(readonly=True, copy=False)

    @api.model_create_multi
    def create(self, vals_list):
        return super().create(
            [
                dict(v, visibility="internal", published_by=False, published_at=False)
                for v in vals_list
            ]
        )

    def write(self, vals):
        return super().write(
            dict(vals, visibility="internal", published_at=False, published_by=False)
        )

    def action_publish(self):
        if not any(
            self.env.user.has_group("mep_core.group_" + r)
            for r in ("Admin", "ProjectManager", "CommercialManager")
        ):
            raise AccessError("A publishing role is required.")
        return super().write(
            {
                "visibility": "client",
                "published_by": self.env.uid,
                "published_at": fields.Datetime.now(),
            }
        )

    def action_withdraw(self):
        return self.write({"visibility": "internal"})


class Document(models.Model):
    _name = "mep.document"
    _inherit = "mep.published"
    _description = "Project document"

    category = fields.Char()
    revision = fields.Char()
    date_added = fields.Date()
    attachment_name = fields.Char()
    attachment_data = fields.Binary(attachment=False)
    markup = fields.Binary(attachment=False)

    def write(self, vals):
        if "attachment_data" in vals:
            vals = dict(vals, markup=False)
        return super().write(vals)

    tender_package = fields.Char()
    material_type = fields.Char()
    manufacturer = fields.Char()
    model_ref = fields.Char()
    approval_ref = fields.Char()


class Company(models.Model):
    _inherit = "res.company"

    fieldhub_brand = fields.Char(
        string="Application name", default="FieldHub ERP", required=True, size=80
    )


class Http(models.AbstractModel):
    _inherit = "ir.http"

    def session_info(self):
        info = super().session_info()
        info["fieldhub_brands"] = {
            c.id: c.fieldhub_brand for c in self.env.user.company_ids
        }
        return info
