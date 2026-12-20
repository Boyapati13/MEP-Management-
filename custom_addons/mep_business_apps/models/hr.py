from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError


class EmployeeAppraisal(models.Model):
    _name = "mep.employee.appraisal"
    _description = "FieldHub employee appraisal"
    _inherit = ["mail.thread", "mail.activity.mixin"]
    _order = "period_end desc, id desc"

    name = fields.Char(required=True, tracking=True)
    employee_id = fields.Many2one("hr.employee", required=True, index=True)
    reviewer_id = fields.Many2one(
        "res.users", required=True, default=lambda self: self.env.user
    )
    period_start = fields.Date(required=True)
    period_end = fields.Date(required=True)
    state = fields.Selection(
        [
            ("draft", "Draft"),
            ("self_review", "Self assessment"),
            ("manager_review", "Manager review"),
            ("done", "Completed"),
        ],
        required=True,
        default="draft",
        readonly=True,
        tracking=True,
        index=True,
    )
    self_rating = fields.Selection(
        [(str(value), str(value)) for value in range(1, 6)]
    )
    self_summary = fields.Text()
    manager_rating = fields.Selection(
        [(str(value), str(value)) for value in range(1, 6)],
        groups="mep_business_apps.group_hr_manager,mep_core.group_Admin",
    )
    manager_summary = fields.Text(
        groups="mep_business_apps.group_hr_manager,mep_core.group_Admin"
    )

    @api.constrains("period_start", "period_end")
    def _check_period(self):
        if any(row.period_start > row.period_end for row in self):
            raise ValidationError("The appraisal end date must follow its start date.")

    def _is_hr_manager(self):
        return self.env.user.has_group("mep_business_apps.group_hr_manager") or self.env.user.has_group(
            "mep_core.group_Admin"
        )

    @api.model_create_multi
    def create(self, vals_list):
        if not self._is_hr_manager():
            raise AccessError("Only HR managers can create appraisal cycles.")
        return super().create([dict(values, state="draft") for values in vals_list])

    def write(self, vals):
        if "state" in vals:
            raise ValidationError("Use the appraisal action buttons to change state.")
        for appraisal in self:
            if appraisal.state == "done":
                raise ValidationError("Completed appraisals are immutable.")
            if appraisal.state == "self_review" and set(vals) - {
                "self_rating",
                "self_summary",
            } and not appraisal._is_hr_manager():
                raise AccessError("Employees may edit only their self-assessment.")
            if appraisal.state == "manager_review" and not appraisal._is_hr_manager():
                raise AccessError("Only HR may edit a manager review.")
        return super().write(vals)

    def action_open_self_review(self):
        for appraisal in self:
            if not appraisal._is_hr_manager():
                raise AccessError("Only HR managers can open an appraisal cycle.")
            if appraisal.state != "draft":
                raise ValidationError("Only draft appraisals can be opened.")
            super(EmployeeAppraisal, appraisal).write({"state": "self_review"})
        return True

    def action_submit_self_review(self):
        for appraisal in self:
            is_employee = appraisal.employee_id.user_id == self.env.user
            if not (is_employee or appraisal._is_hr_manager()):
                raise AccessError("Only the employee or HR can submit a self-assessment.")
            if appraisal.state != "self_review":
                raise ValidationError("This appraisal is not open for self-assessment.")
            if not appraisal.self_rating or not appraisal.self_summary:
                raise ValidationError("Add a rating and self-assessment before submitting.")
            super(EmployeeAppraisal, appraisal).write({"state": "manager_review"})
        return True

    def action_complete(self):
        for appraisal in self:
            if not appraisal._is_hr_manager():
                raise AccessError("Only HR can complete a review.")
            if appraisal.state != "manager_review":
                raise ValidationError("The appraisal is not ready for manager review.")
            if not appraisal.manager_rating or not appraisal.manager_summary:
                raise ValidationError("Add a manager rating and review before completion.")
            super(EmployeeAppraisal, appraisal).write({"state": "done"})
        return True


class EmployeeReferral(models.Model):
    _name = "mep.employee.referral"
    _description = "FieldHub employee referral"
    _inherit = ["mail.thread", "mail.activity.mixin"]
    _order = "create_date desc, id desc"

    name = fields.Char(required=True, string="Candidate")
    email = fields.Char(required=True, tracking=True)
    email_key = fields.Char(required=True, readonly=True, index=True)
    job_id = fields.Many2one("hr.job", required=True, tracking=True)
    referrer_id = fields.Many2one(
        "hr.employee",
        required=True,
        default=lambda self: self.env["hr.employee"].search(
            [("user_id", "=", self.env.uid)], limit=1
        ),
        index=True,
    )
    state = fields.Selection(
        [
            ("draft", "Draft"),
            ("submitted", "Submitted"),
            ("screening", "Screening"),
            ("interview", "Interview"),
            ("hired", "Hired"),
            ("rejected", "Rejected"),
        ],
        default="draft",
        required=True,
        readonly=True,
        tracking=True,
        index=True,
    )
    notes = fields.Text()
    reward_amount = fields.Monetary(currency_field="currency_id", readonly=True)
    currency_id = fields.Many2one(
        related="job_id.company_id.currency_id", readonly=True
    )

    _sql_constraints = [
        (
            "unique_referral_candidate_job",
            "UNIQUE(job_id, email_key)",
            "This candidate has already been referred for this position.",
        ),
    ]

    @api.model_create_multi
    def create(self, vals_list):
        is_hr = self.env.user.has_group("mep_business_apps.group_hr_manager")
        for values in vals_list:
            values["email_key"] = (values.get("email") or "").strip().casefold()
            if not values.get("referrer_id"):
                employee = self.env["hr.employee"].search(
                    [("user_id", "=", self.env.uid)], limit=1
                )
                values["referrer_id"] = employee.id
            if not values.get("referrer_id"):
                raise ValidationError("Select the employee who made the referral.")
            if (
                not is_hr
                and self.env["hr.employee"].browse(values["referrer_id"]).user_id
                != self.env.user
            ):
                raise AccessError("Employees can create referrals only for themselves.")
            if self.search_count(
                [
                    ("job_id", "=", values.get("job_id")),
                    ("email_key", "=", values["email_key"]),
                ]
            ):
                raise ValidationError(
                    "This candidate has already been referred for this position."
                )
        return super().create([dict(values, state="draft") for values in vals_list])

    def write(self, vals):
        if "state" in vals or "email_key" in vals or "reward_amount" in vals:
            raise ValidationError("Use referral actions to update protected fields.")
        if any(row.state in ("hired", "rejected") for row in self):
            raise ValidationError("Closed referrals are immutable.")
        is_hr = self.env.user.has_group("mep_business_apps.group_hr_manager") or self.env.user.has_group(
            "mep_core.group_Admin"
        )
        if any(row.state != "draft" for row in self) and not is_hr:
            raise AccessError("Only HR may edit a submitted referral.")
        if "email" in vals:
            vals = dict(vals, email_key=(vals["email"] or "").strip().casefold())
        return super().write(vals)

    def _require_hr(self):
        if not self.env.user.has_group("mep_business_apps.group_hr_manager") and not self.env.user.has_group(
            "mep_core.group_Admin"
        ):
            raise AccessError("Only HR can review employee referrals.")

    def action_submit(self):
        for referral in self:
            if referral.referrer_id.user_id != self.env.user:
                referral._require_hr()
            if referral.state != "draft":
                raise ValidationError("Only draft referrals can be submitted.")
            super(EmployeeReferral, referral).write({"state": "submitted"})
        return True

    def _set_review_state(self, state):
        self.ensure_one()
        self._require_hr()
        if self.state not in ("submitted", "screening", "interview"):
            raise ValidationError("This referral is not open for HR review.")
        super(EmployeeReferral, self).write({"state": state})
        return True

    def action_start_screening(self):
        return self._set_review_state("screening")

    def action_schedule_interview(self):
        return self._set_review_state("interview")

    def action_hire(self):
        self.ensure_one()
        self._require_hr()
        if self.state not in ("submitted", "screening", "interview"):
            raise ValidationError("Only active referrals can be hired.")
        reward = self.job_id.referral_reward or 0
        super(EmployeeReferral, self).write(
            {"state": "hired", "reward_amount": reward}
        )
        return True

    def action_reject(self):
        self.ensure_one()
        self._require_hr()
        if self.state not in ("submitted", "screening", "interview"):
            raise ValidationError("Only active referrals can be rejected.")
        super(EmployeeReferral, self).write({"state": "rejected"})
        return True


class Job(models.Model):
    _inherit = "hr.job"

    referral_reward = fields.Monetary(
        currency_field="company_currency_id",
        groups="mep_business_apps.group_hr_manager,mep_core.group_Admin",
    )
    company_currency_id = fields.Many2one(
        related="company_id.currency_id", readonly=True
    )
