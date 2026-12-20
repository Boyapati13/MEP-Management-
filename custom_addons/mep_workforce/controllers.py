from odoo import http
from odoo.http import request, content_disposition


class PayrollDownload(http.Controller):
    @http.route(
        "/fieldhub/payroll/<int:batch_id>/download",
        auth="user",
        type="http",
        methods=["GET"],
        readonly=False,
    )
    def download(self, batch_id):
        batch = request.env["mep.period"].search([("id", "=", batch_id)], limit=1)
        if not batch:
            return request.not_found()
        payload = batch._bank_csv()
        filename = f"payroll-{batch.start:%Y-%m}-{batch.id}.csv"
        return request.make_response(
            payload,
            headers=[
                ("Content-Type", "text/csv; charset=utf-8"),
                ("Content-Disposition", content_disposition(filename)),
                ("Cache-Control", "private, no-store"),
                ("X-Content-Type-Options", "nosniff"),
            ],
        )
