import hashlib
import re
from odoo.addons.base_iban.models.res_partner_bank import validate_iban
import math
from dateutil.relativedelta import relativedelta
from .time_lock import serialize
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
    mep_normal_ot_multiplier = fields.Float(default=1.5, groups="mep_core.group_Admin")
    mep_weekend_ot_multiplier = fields.Float(default=2.0, groups="mep_core.group_Admin")
    mep_employer_rate = fields.Float(
        string="Employer contribution (%)", groups="mep_core.group_Admin"
    )
    mep_pf_rate = fields.Float(string="PF (%)", groups="mep_core.group_Admin")
    mep_esi_rate = fields.Float(string="ESI (%)", groups="mep_core.group_Admin")
    mep_pt_rate = fields.Float(string="PT (%)", groups="mep_core.group_Admin")
    mep_tds_rate = fields.Float(string="TDS (%)", groups="mep_core.group_Admin")
    mep_bank_account_id = fields.Many2one(
        "res.partner.bank", groups="mep_core.group_Admin"
    )

    def _payment_bank(self):
        self.ensure_one()
        return self.mep_bank_account_id or self.bank_account_id

    def _payment_key(self):
        bank = self._payment_bank()
        if not bank:
            return False
        return hashlib.sha256(
            repr(
                (
                    bank.id,
                    bank.sanitized_acc_number,
                    bank.partner_id.id,
                    bank.bank_id.bic,
                    bank.currency_id.id,
                    bank.company_id.id,
                    bank.allow_out_payment,
                )
            ).encode()
        ).hexdigest()

    company_currency_id = fields.Many2one(
        related="company_id.currency_id", readonly=True, string="Compensation Currency"
    )

    @api.constrains(
        "mep_employer_rate",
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
            rates = (
                employee.mep_pf_rate,
                employee.mep_esi_rate,
                employee.mep_pt_rate,
                employee.mep_tds_rate,
            )
            if (
                not all(
                    math.isfinite(x)
                    for x in (
                        *rates,
                        employee.mep_employer_rate,
                        employee.mep_monthly_salary,
                        employee.mep_hourly_rate,
                        employee.mep_monthly_allowance,
                        employee.mep_normal_ot_multiplier,
                        employee.mep_weekend_ot_multiplier,
                    )
                )
                or sum(rates) > 100
                or not 0 <= employee.mep_employer_rate <= 100
            ):
                raise ValidationError("Invalid pay or contribution rates.")
            if (
                min(
                    employee.mep_hourly_rate,
                    employee.mep_monthly_salary,
                    employee.mep_monthly_allowance,
                    employee.mep_pf_rate,
                    employee.mep_esi_rate,
                    employee.mep_pt_rate,
                    employee.mep_tds_rate,
                )
                < 0
            ):
                raise ValidationError(
                    "Compensation and deduction rates cannot be negative."
                )
            if (
                max(
                    employee.mep_pf_rate,
                    employee.mep_esi_rate,
                    employee.mep_pt_rate,
                    employee.mep_tds_rate,
                )
                > 100
            ):
                raise ValidationError("Statutory deduction rates cannot exceed 100%.")
            if (
                min(
                    employee.mep_normal_ot_multiplier,
                    employee.mep_weekend_ot_multiplier,
                )
                < 1
            ):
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
    employer_liability_account_id = fields.Many2one(
        "account.account", string="Employer contribution liability"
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
        (
            "period_dates",
            'CHECK (start <= "end")',
            "The end date must follow the start date.",
        ),
    ]

    def _compute_payslip_count(self):
        for batch in self:
            batch.payslip_count = len(batch.payslip_ids)

    @api.model_create_multi
    def create(self, vals_list):
        if not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError(
                "Only FieldHub administrators can create payroll batches."
            )
        return super().create(
            [
                dict(values, locked=False, state="draft", move_id=False)
                for values in vals_list
            ]
        )

    def write(self, vals):
        if not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError(
                "Only FieldHub administrators can manage payroll batches."
            )
        if {"locked", "state", "move_id"} & vals.keys():
            raise ValidationError("Approved payroll batches are immutable.")
        if (
            any(self.mapped("locked"))
            or {"bank_csv", "bank_csv_filename"} & vals.keys()
        ):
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
        # Select the employee cohort first, then include all their sites.
        if self.project_id:
            cohort = (
                self.env["hr.attendance"]
                .sudo()
                .search(domain + [("mep_site_id.project_id", "=", self.project_id.id)])
                .employee_id
            )
            domain.append(("employee_id", "in", cohort.ids))
        rows = self.env["hr.attendance"].sudo().search(domain)
        for row in rows:
            if (
                not row.check_out
                or not row.mep_site_id
                or not row.mep_checkout_verified
                or row.mep_site_id.company_id != self.company_id
                or row.mep_site_id._distance(row.mep_latitude, row.mep_longitude)
                > row.mep_site_id.radius
                or row.mep_site_id._distance(
                    row.mep_out_latitude, row.mep_out_longitude
                )
                > row.mep_site_id.radius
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
        leaves = (
            self.env["hr.leave"]
            .sudo()
            .search(
                [
                    ("employee_id", "in", employees.ids),
                    ("state", "=", "validate"),
                    ("date_from", "<=", end),
                    ("date_to", ">=", start),
                ]
            )
        )
        if any(leave.date_from < start or leave.date_to > end for leave in leaves):
            raise ValidationError(
                "Approved leave must fall entirely within one payroll period."
            )
        return leaves

    def _make_payslip(self, employee, attendance, leaves):
        currency = self.company_id.currency_id
        worked = sum(attendance.mapped("worked_hours"))
        daily = defaultdict(float)
        normal_overtime = premium_overtime = 0.0
        calendar = employee.resource_calendar_id
        for row in attendance.sorted("check_in"):
            if any(
                l.date_from < row.check_out and l.date_to > row.check_in for l in leaves
            ):
                raise ValidationError("Approved leave overlaps worked time.")
            cursor = row.check_in
            while cursor < row.check_out:
                stop = min(
                    row.check_out,
                    datetime.combine(cursor.date() + relativedelta(days=1), time.min),
                )
                hours = row._get_worked_hours_in_range(cursor, stop)
                holiday = cursor.weekday() >= 5 or self.env[
                    "resource.calendar.leaves"
                ].sudo().search_count(
                    [
                        ("resource_id", "=", False),
                        ("company_id", "in", [False, self.company_id.id]),
                        ("calendar_id", "in", [False, calendar.id]),
                        ("time_type", "=", "leave"),
                        ("date_from", "<", stop),
                        ("date_to", ">", cursor),
                    ],
                    limit=1,
                )
                if holiday:
                    premium_overtime += hours
                else:
                    normal_overtime += max(0, hours - max(0, 8 - daily[cursor.date()]))
                    daily[cursor.date()] += hours
                cursor = stop
        overtime = normal_overtime + premium_overtime
        paid_leave_hours = sum(
            l.number_of_hours for l in leaves if not l.holiday_status_id.unpaid
        )
        unpaid_hours = sum(
            l.number_of_hours for l in leaves if l.holiday_status_id.unpaid
        )
        if employee.mep_pay_structure == "monthly" or employee.mep_monthly_allowance:
            if (
                self.start.day != 1
                or self.start + relativedelta(months=1, days=-1) != self.end
            ):
                raise ValidationError(
                    "Monthly compensation requires a full calendar month."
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
            standard_hours = (
                calendar.get_work_hours_count(
                    datetime.combine(self.start, time.min),
                    datetime.combine(self.end + relativedelta(days=1), time.min),
                )
                if calendar
                else 0
            )
            if standard_hours <= 0 or unpaid_hours > standard_hours:
                raise ValidationError(
                    "Check scheduled hours and approved unpaid leave."
                )
            hourly_rate = employee.mep_monthly_salary / standard_hours
            base_pay -= unpaid_hours * hourly_rate
            overtime_pay = (
                normal_overtime * hourly_rate * employee.mep_normal_ot_multiplier
                + premium_overtime * hourly_rate * employee.mep_weekend_ot_multiplier
            )

        gross = currency.round(
            currency.round(base_pay)
            + currency.round(overtime_pay)
            + currency.round(allowance)
        )
        pf = currency.round(gross * employee.mep_pf_rate / 100)
        esi = currency.round(gross * employee.mep_esi_rate / 100)
        pt = currency.round(gross * employee.mep_pt_rate / 100)
        tds = currency.round(gross * employee.mep_tds_rate / 100)
        return {
            "name": f"{employee.name} - {self.name}",
            "period_id": self.id,
            "bank_snapshot": employee._payment_key(),
            "employer_contribution": currency.round(
                gross * employee.mep_employer_rate / 100
            ),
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

    def _wage_lines(self, slip):
        # Split rounded cumulative totals, so the final cent is assigned once.
        cost = slip.gross + slip.employer_contribution
        hours = defaultdict(float)
        for row in slip.attendance_ids:
            hours[row.mep_site_id.project_id] += row.worked_hours
        total = sum(hours.values())
        if not total:
            # Leave-only or unassigned staff remain company overhead.
            if cost:
                yield Command.create(
                    dict(
                        name=f"Wages / overhead / {slip.id}",
                        account_id=self.wage_expense_account_id.id,
                        debit=cost,
                    )
                )
            return
        assigned = cumulative = 0
        for project, h in sorted(hours.items(), key=lambda item: item[0].id):
            account = project.account_id
            if (
                not account.active
                or account.company_id
                and account.company_id != self.company_id
            ):
                raise ValidationError(
                    "Missing or incompatible project analytic account."
                )
            cumulative += h
            target = self.currency_id.round(cost * cumulative / total)
            debit = self.currency_id.round(target - assigned)
            assigned = target
            if debit:
                yield Command.create(
                    dict(
                        name=f"Wages / {project.name} / {slip.id}",
                        account_id=self.wage_expense_account_id.id,
                        debit=debit,
                        analytic_distribution={str(account.id): 100.0},
                        mep_payroll_slip_id=slip.id,
                    )
                )

    def _post_payroll_move(self, payslips):
        self.ensure_one()
        currency = self.company_id.currency_id
        lines = [line for slip in payslips for line in self._wage_lines(slip)]
        if not lines:
            raise ValidationError("Cannot post a zero-value payroll batch.")
        deduction_accounts = (
            (
                "employer_contribution",
                self.employer_liability_account_id,
                "Employer contribution",
            ),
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
        move = self.env["account.move"].create(
            {
                "move_type": "entry",
                "company_id": self.company_id.id,
                "journal_id": self.journal_id.id,
                "date": self.end,
                "ref": f"Payroll {self.name}",
                "line_ids": lines,
            }
        )
        move.action_post()
        if move.state != "posted" or move.date != self.end:
            raise ValidationError("Check the accounting lock date and posting status.")
        for line in move.line_ids.filtered("mep_payroll_slip_id"):
            if len(line.analytic_line_ids) != 1 or not currency.is_zero(
                line.debit + line.analytic_line_ids.amount
            ):
                raise ValidationError("Project cost failed to reconcile.")
        return move

    def action_approve(self):
        self.ensure_one()
        self._ensure_payroll_manager()
        self.check_access("write")
        if not self.env.su and not any(
            self.env.user.has_group(g)
            for g in ("account.group_account_user", "account.group_account_manager")
        ):
            raise AccessError("Accounting posting rights required.")
        if (
            self.company_id != self.env.company
            or self.journal_id.company_id != self.company_id
            or self.journal_id.type != "general"
        ):
            raise ValidationError("Use the active company's general journal.")
        if self.end >= fields.Date.today():
            raise ValidationError("Only completed periods can be posted.")
        if self.locked or self.state != "draft":
            raise ValidationError("This payroll batch has already been approved.")
        self.env.cr.execute(
            f"SELECT id FROM {self._table} WHERE id = %s FOR UPDATE", [self.id]
        )
        attendance = self._period_attendance()
        employees = (
            self.env["hr.employee"]
            .sudo()
            .search(
                [
                    ("company_id", "=", self.company_id.id),
                    ("active", "=", True),
                    "|",
                    ("mep_monthly_salary", ">", 0),
                    ("mep_hourly_rate", ">", 0),
                ]
            )
        )
        if self.project_id:
            employees = employees & attendance.employee_id
        serialize(employees)
        leaves = self._period_leaves(employees)
        eligible = employees.filtered(
            lambda employee: (
                employee.mep_pay_structure == "monthly"
                or employee in attendance.employee_id
                or employee in leaves.employee_id
            )
        )
        if not eligible:
            raise ValidationError(
                "No compensated employees have attendance or paid leave."
            )

        slips = self.env["mep.payslip"].sudo()
        if slips.search_count(
            [
                ("company_id", "=", self.company_id.id),
                ("employee_id", "in", eligible.ids),
                ("period_id.start", "<=", self.end),
                ("period_id.end", ">=", self.start),
            ]
        ):
            raise ValidationError(
                "An employee already has payroll covering these dates."
            )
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

        move = self._post_payroll_move(slips)
        return super().write({"locked": True, "state": "approved", "move_id": move.id})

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
        self._bank_csv()
        return dict(
            type="ir.actions.act_url",
            url=f"/fieldhub/payroll/{self.id}/download",
            target="download",
        )

    def _bank_csv(self):
        self.ensure_one()
        self._ensure_payroll_manager()
        self.check_access("read")
        if not self.env.su and not any(
            self.env.user.has_group(g)
            for g in ("account.group_account_user", "account.group_account_manager")
        ):
            raise AccessError(
                "Accounting rights required to download payment instructions."
            )
        if (
            self.company_id != self.env.company
            or self.state != "approved"
            or not self.locked
            or self.move_id.state != "posted"
            or self.move_id.reversal_move_ids.filtered(lambda m: m.state == "posted")
        ):
            raise UserError(
                "Select an approved payroll with a posted, unreversed journal."
            )
        buffer = io.StringIO(newline="")
        writer = csv.writer(buffer)
        writer.writerow(
            [
                "employee",
                "account_holder",
                "account_number",
                "currency",
                "amount",
                "bic",
                "reference",
            ]
        )
        invalid = []
        total = 0.0
        for slip in self.payslip_ids.sorted("id"):
            employee = slip.employee_id.sudo()
            bank = employee._payment_bank()
            try:
                if (
                    not bank
                    or not bank.active
                    or not bank.allow_out_payment
                    or bank.partner_id != employee.work_contact_id
                    or (bank.company_id and bank.company_id != self.company_id)
                    or (bank.currency_id and bank.currency_id != self.currency_id)
                    or slip.bank_snapshot != employee._payment_key()
                    or slip.net <= 0
                ):
                    raise ValidationError("Review beneficiary")
                validate_iban(bank.sanitized_acc_number)
                bic = bank.bank_id.bic or ""
                if bic and not re.fullmatch(r"[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?", bic):
                    raise ValidationError("Check bank identifier")
                names = [employee.name, bank.partner_id.name or employee.name]
                if any(
                    n.strip().startswith(("=", "+", "-", "@"))
                    or any(ord(c) < 32 for c in n)
                    for n in names
                ):
                    raise ValidationError("Invalid payment text")
            except ValidationError:
                invalid.append(employee.name)
                continue
            total += slip.net
            writer.writerow(
                names
                + [
                    bank.sanitized_acc_number,
                    self.currency_id.name,
                    f"{slip.net:.{self.currency_id.decimal_places}f}",
                    bic,
                    f"PAY-{self.id}-{slip.id}",
                ]
            )
        if invalid:
            raise UserError(
                "Review trusted IBAN, ownership, approval and payment amount for "
                + ", ".join(invalid)
            )
        payable = sum(
            self.move_id.line_ids.filtered(
                lambda l: l.account_id == self.salary_payable_account_id
            ).mapped("credit")
        )
        if not total or not self.currency_id.is_zero(total - payable):
            raise UserError(
                "Payment total does not reconcile to the salary payable account."
            )
        return buffer.getvalue().encode("utf-8")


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
        related="period_id.company_id", store=True, precompute=True, readonly=True, index=True
    )
    currency_id = fields.Many2one(related="company_id.currency_id", readonly=True)
    attendance_ids = fields.Many2many("hr.attendance", readonly=True)
    leave_ids = fields.Many2many("hr.leave", readonly=True)
    bank_snapshot = fields.Char(
        groups="mep_core.group_Admin", readonly=True, copy=False
    )
    employer_contribution = fields.Monetary(readonly=True)
    date_start = fields.Date(related="period_id.start", store=True, precompute=True)
    date_stop = fields.Date(related="period_id.end", store=True, precompute=True)

    def init(self):
        # Backfill existing rows before installing a concurrent-safe constraint.
        cr = self.env.cr
        cr.execute("""UPDATE mep_payslip s SET date_start=p.start,date_stop=p."end"
                      FROM mep_period p WHERE p.id=s.period_id AND (s.date_start IS NULL OR s.date_stop IS NULL)""")
        cr.execute(
            """SELECT 1 FROM pg_constraint WHERE conrelid='mep_payslip'::regclass AND conname='mep_payroll_no_overlap'"""
        )
        if not cr.fetchone():
            cr.execute("""SELECT a.id,b.id FROM mep_payslip a JOIN mep_payslip b ON
                a.id<b.id AND a.employee_id=b.employee_id AND a.company_id=b.company_id
                AND a.date_start<=b.date_stop AND b.date_start<=a.date_stop LIMIT 1""")
            pair = cr.fetchone()
            if pair:
                raise ValidationError(
                    f"Existing overlapping payslips {pair}. Reconcile before upgrading."
                )
            cr.execute("""ALTER TABLE mep_payslip ADD CONSTRAINT mep_payroll_no_overlap
                EXCLUDE USING gist (int8range(employee_id::bigint,employee_id::bigint,'[]') WITH &&,
                int8range(company_id::bigint,company_id::bigint,'[]') WITH &&,
                daterange(date_start,date_stop,'[]') WITH &&)""")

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


class WageLine(models.Model):
    _inherit = "account.move.line"

    mep_payroll_slip_id = fields.Many2one(
        "mep.payslip", readonly=True, copy=False, ondelete="restrict"
    )

    def _prepare_analytic_distribution_line(
        self, distribution, account_ids, distribution_on_each_plan
    ):
        values = super()._prepare_analytic_distribution_line(
            distribution, account_ids, distribution_on_each_plan
        )
        if self.mep_payroll_slip_id:
            values["mep_payslip_id"] = self.mep_payroll_slip_id.id
        return values
