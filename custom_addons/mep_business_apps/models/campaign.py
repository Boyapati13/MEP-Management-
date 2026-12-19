from odoo import api, fields, models
from odoo.exceptions import AccessError, UserError, ValidationError


class Campaign(models.Model):
    _name = "mep.campaign"
    _description = "FieldHub multi-channel campaign"
    _inherit = ["mail.thread", "mail.activity.mixin"]
    _order = "run_at desc, id desc"

    name = fields.Char(required=True, tracking=True)
    channel = fields.Selection(
        [
            ("email", "Email"),
            ("sms", "SMS"),
            ("whatsapp", "WhatsApp"),
            ("social", "Social media"),
        ],
        required=True,
        default="email",
        tracking=True,
    )
    transport = fields.Selection(
        [("sandbox", "Sandbox test transport")],
        required=True,
        default="sandbox",
        readonly=True,
    )
    trigger = fields.Selection(
        [
            ("manual", "Manual"),
            ("scheduled", "Scheduled"),
        ],
        default="manual",
        required=True,
    )
    run_at = fields.Datetime()
    partner_ids = fields.Many2many(
        "res.partner", string="Audience", domain="[('active', '=', True)]"
    )
    body = fields.Text(required=True)
    state = fields.Selection(
        [
            ("draft", "Draft"),
            ("ready", "Ready"),
            ("done", "Sandbox completed"),
            ("cancelled", "Cancelled"),
        ],
        default="draft",
        required=True,
        readonly=True,
        tracking=True,
        index=True,
    )
    outbox_count = fields.Integer(compute="_compute_outbox_count")

    @api.depends("outbox_ids")
    def _compute_outbox_count(self):
        for campaign in self:
            campaign.outbox_count = len(campaign.outbox_ids)

    outbox_ids = fields.One2many("mep.message.outbox", "campaign_id")

    @api.constrains("trigger", "run_at")
    def _check_schedule(self):
        if any(campaign.trigger == "scheduled" and not campaign.run_at for campaign in self):
            raise ValidationError("Scheduled campaigns need a send date and time.")

    def _require_marketer(self):
        if not (
            self.env.user.has_group("mep_core.group_Admin")
            or self.env.user.has_group("mep_core.group_CommercialManager")
        ):
            raise AccessError("A FieldHub commercial manager must manage campaigns.")

    @api.model_create_multi
    def create(self, vals_list):
        self._require_marketer()
        return super().create([dict(values, state="draft") for values in vals_list])

    def write(self, vals):
        if "state" in vals:
            raise ValidationError("Use campaign actions to change state.")
        if any(row.state != "draft" for row in self):
            raise ValidationError("Prepared campaigns cannot be edited.")
        return super().write(vals)

    def action_prepare(self):
        for campaign in self:
            campaign._require_marketer()
            if campaign.state != "draft":
                raise ValidationError("Only draft campaigns can be prepared.")
            if not campaign.partner_ids:
                raise ValidationError("Select at least one recipient.")
            if not campaign.body:
                raise ValidationError("Write campaign content before preparation.")
            if campaign.trigger == "scheduled" and not campaign.run_at:
                raise ValidationError("Choose a send date and time.")
            super(Campaign, campaign).write({"state": "ready"})
        return True

    def action_send_test(self):
        for campaign in self:
            campaign._require_marketer()
            if campaign.state != "ready":
                raise ValidationError("Prepare the campaign before sending.")
            if campaign.trigger == "scheduled" and campaign.run_at > fields.Datetime.now():
                raise ValidationError("This campaign is scheduled for a future time.")
            messages = []
            adapter = self.env["mep.message.transport.sandbox"]
            for partner in campaign.partner_ids:
                recipient = (
                    partner.email
                    if campaign.channel == "email"
                    else partner.mobile or partner.phone
                )
                if not recipient:
                    raise ValidationError(
                        f"{partner.display_name} has no address for {campaign.channel}."
                    )
                delivery = adapter.deliver(
                    campaign.channel, recipient, campaign.body
                )
                messages.append(
                    dict(
                        delivery,
                        campaign_id=campaign.id,
                        partner_id=partner.id,
                        channel=campaign.channel,
                        recipient=recipient,
                        body=campaign.body,
                    )
                )
            self.env["mep.message.outbox"].create(messages)
            super(Campaign, campaign).write({"state": "done"})
        return True

    def action_cancel(self):
        for campaign in self:
            campaign._require_marketer()
            if campaign.state not in ("draft", "ready"):
                raise ValidationError("Only unsent campaigns can be cancelled.")
            super(Campaign, campaign).write({"state": "cancelled"})
        return True

    @api.model
    def process_scheduled_campaigns(self):
        due = self.search(
            [
                ("state", "=", "ready"),
                ("trigger", "=", "scheduled"),
                ("run_at", "<=", fields.Datetime.now()),
            ]
        )
        for campaign in due:
            campaign.action_send_test()
        return len(due)


class MessageTransport(models.AbstractModel):
    _name = "mep.message.transport"
    _description = "Provider-neutral FieldHub message transport"

    @api.model
    def deliver(self, channel, recipient, body):
        raise UserError("No delivery provider is configured.")


class SandboxMessageTransport(models.AbstractModel):
    _name = "mep.message.transport.sandbox"
    _inherit = "mep.message.transport"
    _description = "Non-delivering campaign test transport"

    @api.model
    def deliver(self, channel, recipient, body):
        return {
            "state": "test_delivered",
            "provider_reference": "sandbox",
        }


class MessageOutbox(models.Model):
    _name = "mep.message.outbox"
    _description = "FieldHub provider-neutral message outbox"
    _order = "create_date desc, id desc"

    campaign_id = fields.Many2one(
        "mep.campaign", required=True, ondelete="cascade", index=True
    )
    partner_id = fields.Many2one("res.partner", required=True, index=True)
    channel = fields.Selection(
        related="campaign_id.channel", store=True, readonly=True
    )
    recipient = fields.Char(required=True, readonly=True)
    body = fields.Text(required=True, readonly=True)
    state = fields.Selection(
        [
            ("test_delivered", "Sandbox delivered"),
            ("failed", "Failed"),
        ],
        required=True,
        readonly=True,
        default="test_delivered",
    )
    provider_reference = fields.Char(
        readonly=True, default="sandbox", help="No external provider is contacted."
    )

    _sql_constraints = [
        (
            "unique_campaign_recipient",
            "UNIQUE(campaign_id, partner_id)",
            "A recipient can appear only once in a campaign.",
        ),
    ]
