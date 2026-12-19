import base64
import csv
import io
from collections import defaultdict
from datetime import datetime, time

from odoo import Command, api, fields, models
from odoo.exceptions import AccessError, UserError, ValidationError


class Employee(models.Model):
    _inherit = "hr.employee"

    mep_trade = fields.Char(groups="mep_core.group_Admin")
    mep_pay_structure = fields.Selection(
        [("hourly", "Hourly"), ("monthly", "Monthly")],
        default="hourly",
        required=True,
        groups="mep_core.group_Admin",
    )
    mep_hourly_rate = fields.Monetary(
        currency_field="company_currency_id", groups="mep_core.group_Admin"
    )
    mep_monthly_salary = fields.Monetary(
        currency_field="company_currency_id", groups="mep_core.group_Admin"
    )
    mep_monthly_allowance = fields.Monetary(
        currency_field="company_currency_id", groups="mep_core.group_Admin"
    )
    mep_normal_ot_multiplier = fields.Float(
        default=1.5, groups="mep_core.group_Admin"
    )
    mep_weekend_ot_multiplier = fields.Float(
        default=2.0, groups="mep_core.group_Admin"
    )
    mep_pf_rate = fields.Float(string="PF (%)", groups="mep_core.group_Admin")
    mep_esi_rate = fields.Float(string="ESI (%)", groups="mep_core.group_Admin")
    mep_pt_rate = fields.Float(string="PT (%)", groups="mep_core.group_Admin")
    mep_tds_rate = fields.Float(string="TDS (%)", groups="mep_core.group_Admin")
    mep_bank_account_id = fields.Many2one(
        "res.partner.bank", groups="mep_core.group_Admin"
    )
    company_currency_id = fields.Many2one(
        related="company_id.currency_id", readonly=True, string="Compensation Currency"
    )

    @api.constrains(
        "mep_hourly_rate",
        "mep_monthly_salary",
        "mep_monthly_allowance",
        "mep_normal_ot_multiplier",
        "mep_weekend_ot_multiplier",
        "mep_pf_rate",
        "mep_esi_rate",
        "mep_pt_rate",
        "mep_tds_rate",
    )
    def _check_payroll_profile(self):
        for employee in self:
            if min(
                employee.mep_hourly_rate,
                employee.mep_monthly_salary,
                employee.mep_monthly_allowance,
                employee.mep_pf_rate,
                employee.mep_esi_rate,
                employee.mep_pt_rate,
                employee.mep_tds_rate,
            ) < 0:
                raise ValidationError("Compensation and deduction rates cannot be negative.")
            if max(
                employee.mep_pf_rate,
                employee.mep_esi_rate,
                employee.mep_pt_rate,
                employee.mep_tds_rate,
            ) > 100:
                raise ValidationError("Statutory deduction rates cannot exceed 100%.")
            if min(
                employee.mep_normal_ot_multiplier,
                employee.mep_weekend_ot_multiplier,
            ) < 1:
                raise ValidationError("Overtime multipliers must be at least 1.")


class Period(models.Model):
    _name = "mep.period"
    _description = "FieldHub payroll batch"
    _order = "start desc, id desc"

    name = fields.Char(required=True)
    company_id = fields.Many2one(
        "res.company", required=True, default=lambda self: self.env.company, index=True
    )
    project_id = fields.Many2one(
        "project.project",
        help="Optional project filter. Leave blank to include all company sites.",
    )
    trade = fields.Char()
    notes = fields.Text()
    start = fields.Date(required=True)
    end = fields.Date(required=True)
    locked = fields.Boolean(default=False, readonly=True, copy=False)
    state = fields.Selection(
        [("draft", "Draft"), ("approved", "Approved")],
        default="draft",
        required=True,
        readonly=True,
        copy=False,
    )
    journal_id = fields.Many2one(
        "account.journal",
        required=True,
        domain="[('type', '=', 'general'), ('company_id', '=', company_id)]",
    )
    wage_expense_account_id = fields.Many2one(
        "account.account",
        required=True,
        domain="[('company_ids', 'in', company_id)]",
        string="Wage expense account",
    )
    pf_liability_account_id = fields.Many2one(
        "account.account",
        domain="[('company_ids', 'in', company_id)]",
        string="PF liability account",
    )
    esi_liability_account_id = fields.Many2one(
        "account.account",
        domain="[('company_ids', 'in', company_id)]",
        string="ESI liability account",
    )
    pt_liability_account_id = fields.Many2one(
        "account.account",
        domain="[('company_ids', 'in', company_id)]",
        string="PT liability account",
    )
    tds_liability_account_id = fields.Many2one(
        "account.account",
        domain="[('company_ids', 'in', company_id)]",
        string="TDS liability account",
    )
    salary_payable_account_id = fields.Many2one(
        "account.account",
        required=True,
        domain="[('company_ids', 'in', company_id)]",
        string="Salary payable account",
    )
    payslip_ids = fields.One2many("mep.payslip", "period_id")
    payslip_count = fields.Integer(compute="_compute_payslip_count")
    move_id = fields.Many2one("account.move", readonly=True, copy=False)
    bank_csv = fields.Binary(readonly=True, copy=False, groups="mep_core.group_Admin")
    bank_csv_filename = fields.Char(readonly=True, copy=False)
    currency_id = fields.Many2one(related="company_id.currency_id", readonly=True)

    _sql_constraints = [
        ("period_dates", 'CHECK (start <= "end")', "The end date must follow the start date."),
    ]

    def _compute_payslip_count(self):
        for batch in self:
            batch.payslip_count = len(batch.payslip_ids)

    @api.model_create_multi
    def create(self, vals_list):
        if not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError("Only FieldHub administrators can create payroll batches.")
        return super().create(
            [dict(values, locked=False, state="draft", move_id=False) for values in vals_list]
        )

    def write(self, vals):
        if not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError("Only FieldHub administrators can manage payroll batches.")
        if {"locked", "state", "move_id"} & vals.keys():
            raise ValidationError("Approved payroll batches are immutable.")
        if any(self.mapped("locked")) and set(vals) - {
            "bank_csv",
            "bank_csv_filename",
        }:
            raise ValidationError("Approved payroll batches are immutable.")
        return super().write(vals)

    @api.ondelete(at_uninstall=False)
    def _protect_approved_batch(self):
        if any(self.mapped("locked")):
            raise ValidationError("Approved payroll batches cannot be deleted.")

    def _ensure_payroll_manager(self):
        if not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError("Only FieldHub administrators can run payroll.")

    def _period_attendance(self):
        self.ensure_one()
        start = datetime.combine(self.start, time.min)
        end = datetime.combine(self.end, time.max)
        domain = [
            ("employee_id.company_id", "=", self.company_id.id),
            ("check_in", "<=", end),
            "|",
            ("check_out", "=", False),
            ("check_out", ">=", start),
        ]
        if self.project_id:
            domain.append(("mep_site_id.project_id", "=", self.project_id.id))
        rows = self.env["hr.attendance"].sudo().search(domain)
        for row in rows:
            if (
                not row.check_out
                or not row.mep_site_id
                or not row.mep_latitude
                or not row.mep_longitude
                or row.check_in < start
                or row.check_out > end
            ):
                raise ValidationError(
                    "Payroll requires closed, GPS-verified attendance fully inside the period."
                )
        return rows

    def _period_leaves(self, employees):
        self.ensure_one()
        start = datetime.combine(self.start, time.min)
        end = datetime.combine(self.end, time.max)
        leaves = self.env["hr.leave"].sudo().search(
            [
                ("employee_id", "in", employees.ids),
                ("state", "=", "validate"),
                ("holiday_status_id.unpaid", "=", False),
                ("date_from", "<=", end),
                ("date_to", ">=", start),
            ]
        )
        if any(leave.date_from < start or leave.date_to > end for leave in leaves):
            raise ValidationError(
                "Approved paid leave must fall entirely within one payroll period."
            )
        return leaves

    def _make_payslip(self, employee, attendance, leaves):
        currency = self.company_id.currency_id
        worked = sum(attendance.mapped("worked_hours"))
        overtime = sum(attendance.mapped("mep_extra_hours"))
        normal_overtime = 0.0
        premium_overtime = 0.0
        for row in attendance:
            hours = row.mep_extra_hours
            weekend_or_holiday = row.check_in.weekday() >= 5
            if not weekend_or_holiday:
                weekend_or_holiday = bool(
                    self.env["resource.calendar.leaves"]
                    .sudo()
                    .search_count(
                        [
                            ("resource_id", "=", False),
                            ("company_id", "in", [False, self.company_id.id]),
                            ("date_from", "<=", row.check_out),
                            ("date_to", ">=", row.check_in),
                        ],
                        limit=1,
                    )
                )
            if weekend_or_holiday:
                premium_overtime += hours
            else:
                normal_overtime += hours

        paid_leave_days = sum(leaves.mapped("number_of_days"))
        calendar = employee.resource_calendar_id
        paid_leave_hours = paid_leave_days * (
            calendar.hours_per_day if calendar else 8.0
        )
        allowance = employee.mep_monthly_allowance
        if employee.mep_pay_structure == "hourly":
            regular_hours = max(worked - overtime, 0) + paid_leave_hours
            hourly_rate = employee.mep_hourly_rate
            base_pay = regular_hours * hourly_rate
            normal_rate = hourly_rate * employee.mep_normal_ot_multiplier
            weekend_rate = hourly_rate * employee.mep_weekend_ot_multiplier
            overtime_pay = (
                normal_overtime * normal_rate + premium_overtime * weekend_rate
            )
        else:
            base_pay = employee.mep_monthly_salary
            standard_hours = (calendar.hours_per_day if calendar else 8.0) * 22
            hourly_rate = employee.mep_monthly_salary / standard_hours
            overtime_pay = (
                normal_overtime
                * hourly_rate
                * employee.mep_normal_ot_multiplier
                + premium_overtime
                * hourly_rate
                * employee.mep_weekend_ot_multiplier
            )

        gross = currency.round(base_pay + overtime_pay + allowance)
        pf = currency.round(gross * employee.mep_pf_rate / 100)
        esi = currency.round(gross * employee.mep_esi_rate / 100)
        pt = currency.round(gross * employee.mep_pt_rate / 100)
        tds = currency.round(gross * employee.mep_tds_rate / 100)
        return {
            "name": f"{employee.name} - {self.name}",
            "period_id": self.id,
            "employee_id": employee.id,
            "attendance_ids": [Command.set(attendance.ids)],
            "leave_ids": [Command.set(leaves.ids)],
            "worked_hours": worked,
            "overtime_hours": overtime,
            "paid_leave_hours": paid_leave_hours,
            "base_pay": currency.round(base_pay),
            "overtime_pay": currency.round(overtime_pay),
            "allowances": currency.round(allowance),
            "gross": gross,
            "pf_deduction": pf,
            "esi_deduction": esi,
            "pt_deduction": pt,
            "tds_deduction": tds,
            "net": currency.round(gross - pf - esi - pt - tds),
        }

    def _create_analytic_costs(self, payslip):
        hours_by_project = defaultdict(float)
        for row in payslip.attendance_ids:
            hours_by_project[row.mep_site_id.project_id] += row.worked_hours
        total_hours = sum(hours_by_project.values())
        if not total_hours:
            return

        currency = self.company_id.currency_id
        project_model = self.env["project.project"]
        line_model = self.env["account.analytic.line"].sudo()
        remaining = payslip.gross
        projects = list(hours_by_project)
        for index, project in enumerate(projects):
            analytic_field = next(
                (
                    field_name
                    for field_name in ("analytic_account_id", "account_id")
                    if field_name in project_model._fields
                ),
                False,
            )
            analytic_account = project[analytic_field] if analytic_field else False
            if not analytic_account:
                raise ValidationError(
                    f"Project {project.display_name} needs an analytic account before payroll approval."
                )
            amount = (
                remaining
                if index == len(projects) - 1
                else self.company_id.currency_id.round(
                    payslip.gross * hours_by_project[project] / total_hours
                )
            )
            remaining -= amount
            values = {
                "name": f"Payroll labour: {payslip.employee_id.name}",
                "date": self.start,
                "amount": amount,
                "account_id": analytic_account.id,
                "company_id": self.company_id.id,
            }
            if "project_id" in line_model._fields:
                values["project_id"] = project.id
            if "employee_id" in line_model._fields:
                values["employee_id"] = payslip.employee_id.id
            if "unit_amount" in line_model._fields:
                values["unit_amount"] = hours_by_project[project]
            if "mep_payslip_id" in line_model._fields:
                values["mep_payslip_id"] = payslip.id
            line = line_model.create(values)
            if not currency.is_zero(line.amount - amount):
                line.write({"amount": amount})

    def _post_payroll_move(self, payslips):
        self.ensure_one()
        currency = self.company_id.currency_id
        total_gross = sum(payslips.mapped("gross"))
        if not total_gross:
            raise ValidationError("Cannot post a zero-value payroll batch.")
        lines = [
            Command.create(
                {
                    "name": f"Wages - {self.name}",
                    "account_id": self.wage_expense_account_id.id,
                    "debit": total_gross,
                    "credit": 0.0,
                }
            )
        ]
        deduction_accounts = (
            ("pf_deduction", self.pf_liability_account_id, "PF liability"),
            ("esi_deduction", self.esi_liability_account_id, "ESI liability"),
            ("pt_deduction", self.pt_liability_account_id, "PT liability"),
            ("tds_deduction", self.tds_liability_account_id, "TDS liability"),
        )
        for field_name, account, label in deduction_accounts:
            amount = sum(payslips.mapped(field_name))
            if amount and not account:
                raise ValidationError(f"Configure the {label} account before approval.")
            if amount:
                lines.append(
                    Command.create(
                        {
                            "name": f"{label} - {self.name}",
                            "account_id": account.id,
                            "debit": 0.0,
                            "credit": currency.round(amount),
                        }
                    )
                )
        for payslip in payslips:
            partner = payslip.employee_id.work_contact_id
            lines.append(
                Command.create(
                    {
                        "name": f"Salary payable - {payslip.employee_id.name}",
                        "account_id": self.salary_payable_account_id.id,
                        "partner_id": partner.id if partner else False,
                        "debit": 0.0,
                        "credit": payslip.net,
                    }
                )
            )
        move = (
            self.env["account.move"]
            .sudo()
            .create(
                {
                    "move_type": "entry",
                    "company_id": self.company_id.id,
                    "journal_id": self.journal_id.id,
                    "date": self.end,
                    "ref": f"Payroll {self.name}",
                    "line_ids": lines,
                }
            )
        )
        move.action_post()
        return move

    def action_approve(self):
        self.ensure_one()
        self._ensure_payroll_manager()
        if self.locked or self.state != "draft":
            raise ValidationError("This payroll batch has already been approved.")
        self.env.cr.execute(
            f"SELECT id FROM {self._table} WHERE id = %s FOR UPDATE", [self.id]
        )
        attendance = self._period_attendance()
        employees = self.env["hr.employee"].sudo().search(
            [
                ("company_id", "=", self.company_id.id),
                ("active", "=", True),
                "|",
                ("mep_monthly_salary", ">", 0),
                ("mep_hourly_rate", ">", 0),
            ]
        )
        leaves = self._period_leaves(employees)
        eligible = employees.filtered(
            lambda employee: employee.mep_pay_structure == "monthly"
            or employee in attendance.employee_id
            or employee in leaves.employee_id
        )
        if not eligible:
            raise ValidationError("No compensated employees have attendance or paid leave.")

        slips = self.env["mep.payslip"].sudo()
        for employee in eligible:
            employee_attendance = attendance.filtered(
                lambda row: row.employee_id == employee
            )
            employee_leaves = leaves.filtered(
                lambda leave: leave.employee_id == employee
            )
            values = self._make_payslip(employee, employee_attendance, employee_leaves)
            payslip = slips.create(values)
            slips |= payslip
            self._create_analytic_costs(payslip)

        move = self._post_payroll_move(slips)
        return super().write(
            {"locked": True, "state": "approved", "move_id": move.id}
        )

    def action_lock(self):
        return self.action_approve()

    def action_view_payslips(self):
        self.ensure_one()
        return {
            "type": "ir.actions.act_window",
            "name": "Payroll Payslips",
            "res_model": "mep.payslip",
            "view_mode": "list,form",
            "domain": [("period_id", "=", self.id)],
            "context": {"default_period_id": self.id},
        }

    def action_export_bank_csv(self):
        self.ensure_one()
        self._ensure_payroll_manager()
        if self.state != "approved":
            raise UserError("Approve the payroll batch before exporting payments.")
        buffer = io.StringIO(newline="")
        output = csv.writer(buffer)
        output.writerow(
            ["employee", "account_holder", "account_number", "currency", "amount"]
        )
        for slip in self.payslip_ids:
            bank = slip.employee_id.mep_bank_account_id
            if not bank:
                raise ValidationError(
                    f"Set a bank account for {slip.employee_id.name} before exporting."
                )
            output.writerow(
                [
                    slip.employee_id.name,
                    bank.partner_id.name or slip.employee_id.name,
                    bank.acc_number,
                    self.currency_id.name,
                    f"{slip.net:.2f}",
                ]
            )
        filename = f"fieldhub-payroll-{self.start}-{self.end}.csv"
        self.sudo().write(
            {
                "bank_csv": base64.b64encode(buffer.getvalue().encode("utf-8")),
                "bank_csv_filename": filename,
            }
        )
        return {
            "type": "ir.actions.act_url",
            "url": f"/web/content/mep.period/{self.id}/bank_csv?download=true&filename={filename}",
            "target": "self",
        }


class Payslip(models.Model):
    _name = "mep.payslip"
    _description = "FieldHub employee payslip"
    _order = "period_id desc, employee_id"

    name = fields.Char(required=True, readonly=True)
    period_id = fields.Many2one(
        "mep.period", required=True, readonly=True, ondelete="restrict", index=True
    )
    employee_id = fields.Many2one(
        "hr.employee", required=True, readonly=True, ondelete="restrict", index=True
    )
    company_id = fields.Many2one(
        related="period_id.company_id", store=True, readonly=True, index=True
    )
    currency_id = fields.Many2one(
        related="company_id.currency_id", readonly=True
    )
    attendance_ids = fields.Many2many("hr.attendance", readonly=True)
    leave_ids = fields.Many2many("hr.leave", readonly=True)
    worked_hours = fields.Float(readonly=True)
    overtime_hours = fields.Float(readonly=True)
    paid_leave_hours = fields.Float(readonly=True)
    base_pay = fields.Monetary(currency_field="currency_id", readonly=True)
    overtime_pay = fields.Monetary(currency_field="currency_id", readonly=True)
    allowances = fields.Monetary(currency_field="currency_id", readonly=True)
    gross = fields.Monetary(currency_field="currency_id", readonly=True)
    pf_deduction = fields.Monetary(currency_field="currency_id", readonly=True)
    esi_deduction = fields.Monetary(currency_field="currency_id", readonly=True)
    pt_deduction = fields.Monetary(currency_field="currency_id", readonly=True)
    tds_deduction = fields.Monetary(currency_field="currency_id", readonly=True)
    total_deductions = fields.Monetary(
        compute="_compute_total_deductions", currency_field="currency_id"
    )
    net = fields.Monetary(currency_field="currency_id", readonly=True)
    analytic_line_ids = fields.One2many(
        "account.analytic.line", "mep_payslip_id", readonly=True
    )
    move_id = fields.Many2one(related="period_id.move_id", readonly=True)

    @api.depends("pf_deduction", "esi_deduction", "pt_deduction", "tds_deduction")
    def _compute_total_deductions(self):
        for slip in self:
            slip.total_deductions = (
                slip.pf_deduction
                + slip.esi_deduction
                + slip.pt_deduction
                + slip.tds_deduction
            )

    @api.model_create_multi
    def create(self, vals_list):
        if not self.env.su:
            raise AccessError("Payslips are generated only by payroll approval.")
        return super().create(vals_list)

    def write(self, vals):
        raise ValidationError("Payslips are immutable after payroll calculation.")

    def unlink(self):
        if any(slip.period_id.locked for slip in self):
            raise ValidationError("Approved payslips cannot be deleted.")
        return super().unlink()


class AnalyticLine(models.Model):
    _inherit = "account.analytic.line"

    mep_payslip_id = fields.Many2one(
        "mep.payslip", readonly=True, ondelete="restrict", index=True
    )
