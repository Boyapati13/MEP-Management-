from math import asin, cos, radians, sin, sqrt
from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError


class Site(models.Model):
    _name = "mep.site"
    _inherit = "mep.scoped"
    _description = "Geofenced site"

    latitude = fields.Float(digits=(10, 7), required=True)
    longitude = fields.Float(digits=(10, 7), required=True)
    radius = fields.Float(string="Radius (m)", required=True, default=100)
    employee_ids = fields.Many2many(
        "hr.employee", groups="mep_core.group_Admin,mep_core.group_ProjectManager"
    )
    _sql_constraints = [
        (
            "boundary",
            "CHECK (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND radius > 0 AND radius <= 10000)",
            "Invalid site boundary.",
        )
    ]

    def _distance(self, lat, lon):
        self.ensure_one()
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValidationError("Invalid GPS coordinates.")
        a, b = radians(lat), radians(self.latitude)
        h = (
            sin((a - b) / 2) ** 2
            + cos(a) * cos(b) * sin(radians(lon - self.longitude) / 2) ** 2
        )
        return 12742000 * asin(sqrt(min(1, h)))


class Attendance(models.Model):
    _inherit = "hr.attendance"

    mep_site_id = fields.Many2one("mep.site", ondelete="restrict")
    mep_latitude = fields.Float(digits=(10, 7))
    mep_longitude = fields.Float(digits=(10, 7))
    mep_extra_hours = fields.Float(
        compute="_extra", string="Hours over eight per shift"
    )

    @api.depends("worked_hours")
    def _extra(self):
        for rec in self:
            rec.mep_extra_hours = max(rec.worked_hours - 8, 0)

    def _check_period(self):
        for row in self.filtered("mep_site_id"):
            domain = [
                ("company_id", "=", row.employee_id.company_id.id),
                ("locked", "=", True),
                ("end", ">=", row.check_in.date()),
                "|",
                ("project_id", "=", False),
                ("project_id", "=", row.mep_site_id.project_id.id),
            ]
            if row.check_out:
                domain.append(("start", "<=", row.check_out.date()))
            if self.env["mep.period"].sudo().search_count(domain):
                raise ValidationError("Payroll period is locked.")

    @api.model_create_multi
    def create(self, vals_list):
        for vals in vals_list:
            if (
                vals.get("mep_site_id")
                and not {"mep_latitude", "mep_longitude"} <= vals.keys()
            ):
                raise ValidationError("Site attendance requires GPS.")
        rows = super().create(vals_list)
        rows._check_period()
        return rows

    @api.constrains("mep_site_id", "mep_latitude", "mep_longitude", "employee_id")
    def _verify_location(self):
        for row in self.filtered("mep_site_id"):
            site = row.mep_site_id
            site.check_access("read")
            if (
                row.employee_id.company_id != site.company_id
                or site._distance(row.mep_latitude, row.mep_longitude) > site.radius
            ):
                raise ValidationError(
                    "Employee or GPS position outside the site boundary."
                )

    def write(self, vals):
        self._check_period()
        if "mep_site_id" in vals and any(
            r.mep_site_id.id != vals["mep_site_id"] for r in self
        ):
            raise ValidationError("Site cannot be reassigned.")
        result = super().write(vals)
        self._check_period()
        return result

    @api.ondelete(at_uninstall=False)
    def _protect_attendance(self):
        self._check_period()


STAGES = [
    "draft",
    "assigned",
    "acknowledged",
    "in_progress",
    "ready_for_verification",
    "verified",
    "closed",
]


class Instruction(models.Model):
    _name = "mep.instruction"
    _inherit = "mep.scoped"
    _description = "Site instruction"

    site_id = fields.Many2one("mep.site")
    assigned_worker_id = fields.Many2one("hr.employee", ondelete="restrict")
    due_date = fields.Date()
    evidence = fields.Text()
    priority = fields.Char()

    state = fields.Selection(
        [(s, s.replace("_", " ").title()) for s in STAGES],
        default="draft",
        required=True,
        readonly=True,
        copy=False,
    )

    @api.model_create_multi
    def create(self, vals_list):
        return super().create([dict(v, state="draft") for v in vals_list])

    def write(self, vals):
        if not self._manager() and set(vals) - {"evidence"}:
            raise AccessError("Only supervisors can edit instructions.")
        if "state" in vals:
            raise ValidationError("Use the workflow actions.")
        return super().write(vals)

    def _manager(self):
        return any(
            self.env.user.has_group("mep_core.group_" + r)
            for r in ("Admin", "ProjectManager", "SiteSupervisor", "SiteEngineer")
        )

    @api.constrains("site_id", "project_id", "assigned_worker_id")
    def _check_assignment(self):
        for row in self:
            worker = row.assigned_worker_id
            if row.site_id and row.site_id.project_id != row.project_id:
                raise ValidationError("Wrong project site.")
            if worker and (
                not worker.active
                or worker.company_id != row.company_id
                or (
                    row.site_id and worker.id not in row.site_id.sudo().employee_ids.ids
                )
            ):
                raise ValidationError(
                    "Select an active employee assigned to this site."
                )

    def action_next(self):
        self.ensure_one()
        if self.state == "closed":
            raise ValidationError("Already closed.")
        if self.state == "draft":
            if not self.assigned_worker_id:
                raise ValidationError("Assign an employee first.")
            self._check_assignment()
        if not self._manager() and (
            self.state in ("draft", "ready_for_verification", "verified")
            or self.assigned_worker_id != self.env.user.employee_id
        ):
            raise AccessError("Not authorised for this stage.")
        return super().write({"state": STAGES[STAGES.index(self.state) + 1]})

    def action_return(self):
        self.ensure_one()
        if not self._manager():
            raise AccessError("Site supervisor required.")
        if self.state not in ("assigned", "ready_for_verification"):
            raise ValidationError("Cannot return at this stage.")
        return super().write(
            {"state": "draft" if self.state == "assigned" else "in_progress"}
        )
