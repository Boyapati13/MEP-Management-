from odoo import api, fields, models
from odoo.exceptions import ValidationError


class Employee(models.Model):
    _inherit = "hr.employee"
    mep_revision = fields.Integer(copy=False, groups="mep_core.group_Admin")


def serialize(employees):
    # A concurrent payroll approval and time edit must conflict even under
    # PostgreSQL repeatable-read isolation. Lock employee rows in stable order.
    if employees:
        employees.env.cr.execute(
            "UPDATE hr_employee SET mep_revision=COALESCE(mep_revision,0)+1 WHERE id IN (SELECT id FROM hr_employee WHERE id IN %s ORDER BY id FOR UPDATE)",
            [tuple(employees.ids)],
        )


def guard(rows, is_leave=False):
    rows = rows.sudo()
    serialize(rows.employee_id)
    for row in rows:
        start, end = (
            (row.date_from, row.date_to) if is_leave else (row.check_in, row.check_out)
        )
        if not start or (is_leave and row.state != "validate"):
            continue
        domain = [
            ("employee_id", "=", row.employee_id.id),
            ("period_id.locked", "=", True),
            ("period_id.end", ">=", start.date()),
        ]
        if end:
            domain.append(("period_id.start", "<=", end.date()))
        if rows.env["mep.payslip"].search_count(domain):
            raise ValidationError(
                "Approved payroll covers this employee and time interval."
            )


class Leave(models.Model):
    _inherit = "hr.leave"

    @api.model_create_multi
    def create(self, vals_list):
        rows = super().create(vals_list)
        guard(rows, True)
        return rows

    def write(self, vals):
        relevant = bool(
            set(vals)
            & {
                "holiday_status_id",
                "state",
                "employee_id",
                "date_from",
                "date_to",
                "number_of_days",
                "number_of_hours",
                "resource_calendar_id",
            }
            or any(k.startswith("request_") for k in vals)
        )
        if relevant:
            guard(self, True)
        result = super().write(vals)
        if relevant:
            guard(self, True)
        return result

    @api.ondelete(at_uninstall=False)
    def _protect_payroll(self):
        guard(self, True)


class Attendance(models.Model):
    _inherit = "hr.attendance"

    mep_out_latitude = fields.Float(digits=(10, 7))
    mep_out_longitude = fields.Float(digits=(10, 7))
    mep_checkout_verified = fields.Boolean(readonly=True, copy=False)

    @api.model_create_multi
    def create(self, vals_list):
        rows = super().create(
            [dict(v, mep_checkout_verified=self._checkout(v)) for v in vals_list]
        )
        guard(rows)
        return rows

    def _checkout(self, vals):
        pair = {"mep_out_latitude", "mep_out_longitude"}
        if pair.intersection(vals):
            if (
                not pair <= vals.keys()
                or not vals.get("check_out")
                or any(type(vals[k]) not in (int, float) for k in pair)
            ):
                raise ValidationError("Record both GPS coordinates at checkout.")
            return True
        return False

    @api.constrains(
        "mep_checkout_verified",
        "mep_site_id",
        "mep_out_latitude",
        "mep_out_longitude",
        "check_out",
    )
    def _boundary(self):
        for r in self.filtered("mep_checkout_verified"):
            if (
                not r.mep_site_id
                or not r.check_out
                or r.mep_site_id._distance(r.mep_out_latitude, r.mep_out_longitude)
                > r.mep_site_id.radius
            ):
                raise ValidationError("Checkout is outside the site boundary.")

    def write(self, vals):
        guard(self)
        if {
            "check_in",
            "check_out",
            "mep_checkout_verified",
            "employee_id",
            "mep_latitude",
            "mep_longitude",
            "mep_out_latitude",
            "mep_out_longitude",
        } & vals.keys():
            vals = dict(vals, mep_checkout_verified=self._checkout(vals))
        result = super().write(vals)
        guard(self)
        return result

    @api.ondelete(at_uninstall=False)
    def _protect_payroll(self):
        guard(self)
