from odoo import models


class IrAttachment(models.Model):
    _inherit = "ir.attachment"

    def validate_access(self, access_token):
        for attachment in self:
            if attachment.res_model == "mep.workbook" and attachment.res_id:
                self.env["mep.workbook"].browse(
                    attachment.res_id
                )._check_company_access("read")
        return super().validate_access(access_token)
