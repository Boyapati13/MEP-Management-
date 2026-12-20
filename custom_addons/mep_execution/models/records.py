from odoo import fields, models


class Dailylog(models.Model):
    _name = "mep.dailylog"
    _description = "Daily logs"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    date = fields.Date(tracking=True)
    weather = fields.Char(tracking=True)
    crew = fields.Integer(tracking=True)


class Snag(models.Model):
    _name = "mep.snag"
    _description = "Snags"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    location = fields.Char(tracking=True)
    priority = fields.Char(tracking=True)
    photo = fields.Image()


class Rfi(models.Model):
    _name = "mep.rfi"
    _description = "RFIs"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    due_date = fields.Date(tracking=True)


class Submittal(models.Model):
    _name = "mep.submittal"
    _description = "Submittals"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    due_date = fields.Date(tracking=True)


class Ncr(models.Model):
    _name = "mep.ncr"
    _description = "Nonconformances"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    location = fields.Char(tracking=True)
    due_date = fields.Date(tracking=True)


class Incident(models.Model):
    _name = "mep.incident"
    _description = "Safety incidents"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    location = fields.Char(tracking=True)
    date = fields.Date(tracking=True)


class Risk(models.Model):
    _name = "mep.risk"
    _description = "Risk register"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    priority = fields.Char(tracking=True)
    due_date = fields.Date(tracking=True)


class Commissioning(models.Model):
    _name = "mep.commissioning"
    _description = "Commissioning"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    location = fields.Char(tracking=True)
    ready = fields.Boolean(tracking=True)


class Handover(models.Model):
    _name = "mep.handover"
    _description = "Handover packages"
    _inherit = ["mep.scoped", "mail.thread", "mail.activity.mixin"]

    stage = fields.Selection(
        [("open", "Open"), ("review", "Review"), ("done", "Done")],
        default="open",
        tracking=True,
        required=True,
    )
    due_date = fields.Date(tracking=True)
    document_id = fields.Many2one("mep.document", check_company=True, tracking=True)
