from odoo import http
from odoo.http import request


class ClientRegister(http.Controller):
    @http.route("/my/fieldhub", auth="user", type="http", methods=["GET"])
    def register(self, **kw):
        rows = []
        for model in ("mep.document", "mep.change.order"):
            if model in request.env and request.env[model].has_access("read"):
                rows.extend(
                    request.env[model].search(
                        [("visibility", "=", "client")], limit=200
                    )
                )
        return request.render("mep_core.register", {"rows": rows})
