from odoo import http
from odoo.http import request


class ClientRegister(http.Controller):
    @http.route("/my/fieldhub", website=True, auth="user", type="http", methods=["GET"])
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


class Workspace(http.Controller):
    @http.route("/fieldhub", auth="user", type="http", methods=["GET"])
    def home(self, **kw):
        env = request.env
        if env.user.share:
            return request.redirect("/my/fieldhub")
        if not env.user.has_group("mep_core.group_member"):
            return request.redirect("/odoo")
        menus = env["ir.ui.menu"]
        visible = menus.browse(menus._visible_menu_ids())
        actions = {
            menu.action.id
            for menu in visible
            if menu.action and menu.action._name == "ir.actions.act_window"
        }
        sections = []
        for label, action in (
            ("Projects", "project.open_view_project_all"),
            ("Daily logs", "mep_execution.mep_dailylog_action"),
            ("Site instructions", "mep_workforce.mep_instruction_action"),
            ("Documents", "mep_core.mep_document_action"),
            ("Snags", "mep_execution.mep_snag_action"),
            ("Safety incidents", "mep_execution.mep_incident_action"),
            ("BOQ items", "mep_commercial.mep_boq_item_action"),
            ("Variations", "mep_commercial.mep_change_order_action"),
            ("Payroll batches", "mep_workforce.mep_period_action"),
            ("Reports", "mep_business_apps.workbook_action"),
        ):
            target = env.ref(action, raise_if_not_found=False)
            if not target or target.id not in actions:
                continue
            model = env[target._get_action_dict()["res_model"]]
            if not model.has_access("read") or "company_id" not in model._fields:
                continue
            count = model.search_count([("company_id", "=", env.company.id)])
            sections.append((label, count, "/odoo/action-%d" % target.id))
        return request.render(
            "mep_core.workspace",
            {"sections": sections},
            headers=[
                ("Cache-Control", "private, no-store"),
            ],
        )
