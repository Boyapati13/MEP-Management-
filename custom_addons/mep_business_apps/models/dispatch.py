from odoo import Command, api, fields, models
from odoo.exceptions import AccessError, ValidationError


MANAGER_GROUPS = (
    "mep_core.group_Admin",
    "mep_core.group_ProjectManager",
    "mep_core.group_SiteSupervisor",
)


class ServiceDispatch(models.Model):
    _name = "mep.service.dispatch"
    _description = "FieldHub appointment and field-service dispatch"
    _inherit = ["mail.thread", "mail.activity.mixin"]
    _order = "date_start desc, id desc"
    _check_company_auto = True

    name = fields.Char(required=True, tracking=True)
    kind = fields.Selection(
        [
            ("appointment", "Customer appointment"),
            ("field_service", "Field-service visit"),
            ("project_work", "Project resource assignment"),
        ],
        required=True,
        default="field_service",
        index=True,
        tracking=True,
    )
    company_id = fields.Many2one(
        "res.company", required=True, default=lambda self: self.env.company
    )
    partner_id = fields.Many2one("res.partner", check_company=True, tracking=True)
    project_id = fields.Many2one("project.project", check_company=True, tracking=True)
    task_id = fields.Many2one("project.task", check_company=True, tracking=True)
    site_id = fields.Many2one("mep.site", check_company=True, tracking=True)
    helpdesk_ticket_id = fields.Many2one(
        "helpdesk.ticket", check_company=True, tracking=True
    )
    calendar_event_id = fields.Many2one(
        "calendar.event", readonly=True, copy=False, ondelete="set null"
    )
    employee_id = fields.Many2one(
        "hr.employee", required=True, check_company=True, tracking=True
    )
    date_start = fields.Datetime(required=True, tracking=True, index=True)
    date_end = fields.Datetime(required=True, tracking=True, index=True)
    address = fields.Char()
    description = fields.Text()
    state = fields.Selection(
        [
            ("draft", "Draft"),
            ("scheduled", "Scheduled"),
            ("in_progress", "In progress"),
            ("done", "Completed"),
            ("cancelled", "Cancelled"),
        ],
        default="draft",
        required=True,
        readonly=True,
        tracking=True,
        index=True,
    )

    @api.constrains(
        "date_start",
        "date_end",
        "kind",
        "partner_id",
        "project_id",
        "task_id",
        "site_id",
        "helpdesk_ticket_id",
    )
    def _check_dispatch_values(self):
        for dispatch in self:
            if dispatch.date_start and dispatch.date_end and dispatch.date_start >= dispatch.date_end:
                raise ValidationError("The scheduled end must be after the start.")
            if dispatch.kind in ("appointment", "field_service") and not dispatch.partner_id:
                raise ValidationError("Customer-facing work requires a contact.")
            if dispatch.kind == "project_work" and not dispatch.project_id:
                raise ValidationError("Project assignments require a project.")
            if dispatch.task_id and dispatch.task_id.project_id != dispatch.project_id:
                raise ValidationError("The task must belong to the selected project.")
            if (
                dispatch.site_id
                and dispatch.project_id
                and dispatch.site_id.project_id != dispatch.project_id
            ):
                raise ValidationError("The site must belong to the selected project.")
            if (
                dispatch.helpdesk_ticket_id
                and dispatch.kind != "field_service"
            ):
                raise ValidationError("Helpdesk tickets can link only to field-service visits.")

    def _is_manager(self):
        return any(self.env.user.has_group(group) for group in MANAGER_GROUPS)

    def _require_manager(self):
        if not self._is_manager():
            raise AccessError("A FieldHub manager must manage the schedule.")

    @api.model_create_multi
    def create(self, vals_list):
        if not self._is_manager():
            raise AccessError("Only FieldHub managers can create scheduled work.")
        return super().create(
            [dict(values, state="draft") for values in vals_list]
        )

    def write(self, vals):
        if "state" in vals:
            raise ValidationError("Use the dispatch action buttons to change state.")
        schedule_fields = {
            "kind",
            "partner_id",
            "project_id",
            "task_id",
            "site_id",
            "helpdesk_ticket_id",
            "employee_id",
            "date_start",
            "date_end",
            "company_id",
            "address",
        }
        if schedule_fields.intersection(vals) and any(
            record.state != "draft" for record in self
        ):
            raise ValidationError("Scheduled dispatch details cannot be changed.")
        if any(record.state == "done" for record in self):
            raise ValidationError("Completed dispatches are immutable.")
        return super().write(vals)

    @api.ondelete(at_uninstall=False)
    def _protect_active_dispatch(self):
        if any(record.state in ("scheduled", "in_progress", "done") for record in self):
            raise ValidationError("Cancel active work before deleting it.")

    def _check_overlap(self):
        self.ensure_one()
        if self.employee_id.company_id and self.employee_id.company_id != self.company_id:
            raise ValidationError("The assigned employee belongs to another company.")
        self.env.cr.execute(
            "SELECT id FROM hr_employee WHERE id = %s FOR UPDATE",
            [self.employee_id.id],
        )
        conflict = self.search(
            [
                ("id", "!=", self.id),
                ("employee_id", "=", self.employee_id.id),
                ("state", "in", ("scheduled", "in_progress")),
                ("date_start", "<", self.date_end),
                ("date_end", ">", self.date_start),
            ],
            limit=1,
        )
        if conflict:
            raise ValidationError(
                f"{self.employee_id.name} already has overlapping work: {conflict.name}."
            )

    def action_schedule(self):
        for dispatch in self:
            dispatch._require_manager()
            if dispatch.state != "draft":
                raise ValidationError("Only draft work can be scheduled.")
            dispatch._check_overlap()
            values = {"state": "scheduled"}
            employee_user = dispatch.employee_id.user_id
            if employee_user:
                event = (
                    self.env["calendar.event"]
                    .sudo()
                    .create(
                        {
                            "name": dispatch.name,
                            "start": dispatch.date_start,
                            "stop": dispatch.date_end,
                            "user_id": employee_user.id,
                            "partner_ids": (
                                [Command.set([dispatch.partner_id.id])]
                                if dispatch.partner_id
                                else False
                            ),
                            "location": dispatch.address or False,
                            "description": dispatch.description or False,
                            "privacy": "private",
                        }
                    )
                )
                values["calendar_event_id"] = event.id
            super(ServiceDispatch, dispatch).write(values)
        return True

    def _require_assignee_or_manager(self):
        self.ensure_one()
        if self._is_manager():
            return
        if self.employee_id.user_id != self.env.user:
            raise AccessError("Only the assigned employee or a FieldHub manager may act.")

    def action_start(self):
        for dispatch in self:
            dispatch._require_assignee_or_manager()
            if dispatch.state != "scheduled":
                raise ValidationError("Only scheduled work can be started.")
            super(ServiceDispatch, dispatch).write({"state": "in_progress"})
        return True

    def action_complete(self):
        for dispatch in self:
            dispatch._require_assignee_or_manager()
            if dispatch.state != "in_progress":
                raise ValidationError("Only work in progress can be completed.")
            super(ServiceDispatch, dispatch).write({"state": "done"})
        return True

    def action_cancel(self):
        for dispatch in self:
            dispatch._require_manager()
            if dispatch.state not in ("draft", "scheduled", "in_progress"):
                raise ValidationError("Only open work can be cancelled.")
            if dispatch.calendar_event_id:
                dispatch.calendar_event_id.sudo().unlink()
            super(ServiceDispatch, dispatch).write({"state": "cancelled"})
        return True


class HelpdeskTicket(models.Model):
    _inherit = "helpdesk.ticket"

    fieldhub_dispatch_ids = fields.One2many(
        "mep.service.dispatch", "helpdesk_ticket_id", string="Field service visits"
    )
