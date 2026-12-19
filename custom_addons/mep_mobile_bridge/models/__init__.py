import hashlib
import secrets
from datetime import timedelta
from odoo import api, fields, models
from odoo.exceptions import AccessDenied


class Session(models.Model):
    _name = "mep.mobile.session"
    _description = "Private mobile credential"

    digest = fields.Char(index=True, required=True)
    user_id = fields.Many2one("res.users", required=True, ondelete="cascade")
    binding = fields.Char(required=True)
    expires = fields.Datetime(required=True)

    @api.model
    def _issue(self, user):
        token = secrets.token_urlsafe(40)
        self.sudo().create(
            dict(
                digest=hashlib.sha256(token.encode()).hexdigest(),
                binding=user._compute_session_token(token),
                user_id=user.id,
                expires=fields.Datetime.now() + timedelta(hours=8),
            )
        )
        return token

    @api.model
    def _resolve(self, token):
        row = self.sudo().search(
            [
                ("digest", "=", hashlib.sha256(token.encode()).hexdigest()),
                ("expires", ">", fields.Datetime.now()),
            ],
            limit=1,
        )
        if (
            not row
            or not row.user_id.active
            or row.binding != row.user_id._compute_session_token(token)
        ):
            raise AccessDenied()
        return row

    @api.autovacuum
    def _expire(self):
        self.sudo().search([("expires", "<=", fields.Datetime.now())]).unlink()
