# SPDX-License-Identifier: LGPL-3.0-only
from odoo import fields, models


class Campaign(models.Model):
    _inherit = "mailing.mailing"

    fieldhub_company_id = fields.Many2one(
        "res.company", default=lambda self: self.env.company, copy=False, index=True
    )


class Survey(models.Model):
    _inherit = "survey.survey"

    fieldhub_company_id = fields.Many2one(
        "res.company", default=lambda self: self.env.company, copy=False, index=True
    )


class WarehouseProduct(models.Model):
    _inherit = "product.product"

    fieldhub_item_key = fields.Char(copy=False, readonly=True, index=True)
    _sql_constraints = [
        (
            "unique_fieldhub_item_key",
            "UNIQUE(fieldhub_item_key)",
            "This warehouse item is already linked.",
        ),
    ]
