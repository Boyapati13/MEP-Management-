# SPDX-License-Identifier: LGPL-3.0-only
from .exchange import contact_import, excel
import logging
import math
from datetime import date

from odoo import Command, fields, models
from odoo.exceptions import AccessError, ValidationError
from odoo.http import Controller, request, route


_logger = logging.getLogger(__name__)
# There is intentionally no arbitrary model, domain or method endpoint.
VIEWS = {
    "customers": ("res.partner", "name email phone", [("customer_rank", ">", 0)]),
    "vendors": ("res.partner", "name email phone", [("supplier_rank", ">", 0)]),
    "pipeline": (
        "crm.lead",
        "name partner_id expected_revenue stage_id date_deadline",
        [("type", "=", "opportunity")],
    ),
    "quotes": (
        "sale.order",
        "name partner_id date_order state amount_total currency_id opportunity_id invoice_status write_date",
        [],
    ),
    "products": ("product.product", "name default_code list_price currency_id", []),
    "orders": (
        "purchase.order",
        "name partner_id date_order state amount_total currency_id",
        [],
    ),
    "invoices": (
        "account.move",
        "name partner_id invoice_date state amount_total amount_residual currency_id",
        [("move_type", "=", "out_invoice")],
    ),
    "bills": (
        "account.move",
        "name partner_id invoice_date state amount_total amount_residual currency_id",
        [("move_type", "=", "in_invoice")],
    ),
    "inventory": (
        "stock.quant",
        "product_id location_id quantity reserved_quantity",
        [("location_id.usage", "=", "internal")],
    ),
    "transfers": ("stock.picking", "name partner_id scheduled_date state", []),
    "projects": ("project.project", "name partner_id", []),
    "tasks": ("project.task", "name project_id stage_id date_deadline state", []),
    "people": ("hr.employee", "name department_id job_id work_email", []),
    "leave": ("hr.leave", "employee_id date_from date_to state", []),
    "attendance": ("hr.attendance", "employee_id check_in check_out worked_hours", []),
    "timesheets": (
        "account.analytic.line",
        "name employee_id project_id date unit_amount",
        [("project_id", "!=", False)],
    ),
    "expenses": ("hr.expense", "name employee_id total_amount currency_id state", []),
    "manufacturing": (
        "mrp.production",
        "name product_id product_qty date_start state",
        [],
    ),
}


def text(data, field, optional=False):
    value = data.get(field, "")
    if (
        not isinstance(value, str)
        or len(value) > 160
        or (not optional and not value.strip())
    ):
        raise ValidationError("Invalid " + field)
    return value.strip()


def number(data, field):
    try:
        value = float(data.get(field))
    except (TypeError, ValueError):
        raise ValidationError("Invalid number")
    if not math.isfinite(value) or not 0 <= value <= 1e9:
        raise ValidationError("Invalid amount")
    return value


def scope(env, model):
    if model == "hr.attendance":
        return [("employee_id.company_id", "=", env.company.id)]
    if "company_id" in env[model]._fields:
        return [("company_id", "in", [False, env.company.id])]
    return []


def linked(env, model, key):
    if not str(key).isdigit():
        raise ValidationError("Select a record")
    record = env[model].search(scope(env, model) + [("id", "=", int(key))], limit=1)
    if not record:
        raise AccessError("Unavailable record")
    return record


def write_record(env, action, data):
    company = env.company.id
    if action in ("customers", "vendors"):
        return env["res.partner"].create(
            {
                "name": text(data, "name"),
                "is_company": True,
                "company_id": company,
                "email": text(data, "email", True),
                "phone": text(data, "phone", True),
                ("customer_rank" if action == "customers" else "supplier_rank"): 1,
            }
        )
    if action == "products":
        return env["product.product"].create(
            {
                "company_id": company,
                "name": text(data, "name"),
                "list_price": number(data, "price"),
                "type": "service" if data.get("kind") == "service" else "consu",
                "is_storable": data.get("kind") == "goods",
            }
        )
    if action == "pipeline":
        partner = linked(env, "res.partner", data.get("partner"))
        return env["crm.lead"].create(
            {
                "name": text(data, "name"),
                "partner_id": partner.id,
                "company_id": company,
                "expected_revenue": number(data, "amount"),
                "type": "opportunity",
                "date_deadline": date.fromisoformat(data["due"])
                if data.get("due")
                else False,
            }
        )
    if action in ("confirm_quote", "invoice_order"):
        if (
            not env.user.has_group("sales_team.group_sale_manager")
            or data.get("confirmed") is not True
        ):
            raise AccessError("Manager confirmation required")
        order = linked(env, "sale.order", data.get("id"))
        order.check_access("write")
        if (
            fields.Datetime.to_string(order.write_date) != data.get("version")
            or order.company_id != env.company
        ):
            raise ValidationError("Order changed")
        if action == "confirm_quote":
            if order.state not in ("draft", "sent"):
                raise ValidationError("Already confirmed")
            order.action_confirm()
            return order
        if order.state != "sale" or order.invoice_status != "to invoice":
            raise ValidationError("Nothing to invoice")
        env["account.move"].check_access("create")
        invoices = order._create_invoices()
        invoices.ensure_one()
        invoices.check_access("read")
        return invoices
    if action == "move":
        lead = linked(env, "crm.lead", data.get("id"))
        stage = linked(env, "crm.stage", data.get("stage"))
        if stage.team_ids and lead.team_id not in stage.team_ids:
            raise ValidationError("Invalid sales team")
        lead.write({"stage_id": stage.id})
        return lead
    if action in ("quotes", "orders", "invoices", "bills"):
        partner = linked(env, "res.partner", data.get("partner"))
        product = linked(env, "product.product", data.get("product"))
        qty = number(data, "qty")
        if qty <= 0:
            raise ValidationError("Enter quantity")
        line = {"product_id": product.id, "price_unit": number(data, "price")}
        vals = {"partner_id": partner.id, "company_id": company}
        if action in ("invoices", "bills"):
            line.update(quantity=qty)
            return env["account.move"].create(
                dict(
                    vals,
                    move_type="out_invoice" if action == "invoices" else "in_invoice",
                    invoice_line_ids=[Command.create(line)],
                )
            )
        if action == "orders":
            line.update(product_qty=qty)
            return env["purchase.order"].create(
                dict(vals, order_line=[Command.create(line)])
            )
        if data.get("lead"):
            lead = linked(env, "crm.lead", data["lead"])
            if lead.partner_id != partner:
                raise ValidationError("Customer mismatch")
            vals["opportunity_id"] = lead.id
        line.update(product_uom_qty=qty)
        return env["sale.order"].create(dict(vals, order_line=[Command.create(line)]))
    if action == "projects":
        ref = text(data, "ref")
        projects = env["project.project"]
        existing = projects.search(
            [("company_id", "=", company), ("fieldhub_ref", "=", ref)], limit=1
        )
        if existing:
            return existing
        return projects.create(
            {
                "fieldhub_ref": ref,
                "name": text(data, "name"),
                "company_id": company,
                "partner_id": linked(env, "res.partner", data.get("partner")).id,
            }
        )
    if action == "tasks":
        return env["project.task"].create(
            {
                "name": text(data, "name"),
                "project_id": linked(env, "project.project", data.get("project")).id,
                "date_deadline": date.fromisoformat(data["due"])
                if data.get("due")
                else False,
            }
        )
    raise ValidationError("Unknown operation")


class Project(models.Model):
    _inherit = "project.project"

    fieldhub_ref = fields.Char(copy=False, readonly=True)
    _unique_fieldhub_ref = models.Constraint(
        "UNIQUE(company_id, fieldhub_ref)",
        "This FieldHub project is already connected.",
    )


class Workspace(Controller):
    @route(
        "/fieldhub/work",
        type="jsonrpc",
        auth="bearer",
        bearer_scope="fieldhub",
        methods=["POST"],
        save_session=False,
    )
    def work(self, action, database, actor, company, data=None):
        env = request.env
        if (
            not request.httprequest.headers.get("Authorization", "").startswith(
                "Bearer "
            )
            or database != env.cr.dbname
            or env.su
            or env.uid != actor
            or not env.user.active
            or not env.user._is_internal()
            or type(company) is not int
            or company not in env.user.company_ids.ids
        ):
            raise AccessError("Invalid FieldHub binding")
        cid = company
        env = env(context=dict(env.context, allowed_company_ids=[cid]))
        if action == "import_customers":
            env["res.partner"].check_access("create")
            result = contact_import(env, data)
            if "created" in result:
                _logger.info(
                    "orbit.import user=%s company=%s customers=%s",
                    env.uid,
                    cid,
                    result["created"],
                )
            return result
        if action == "excel":
            key = data.get("view")
            if not isinstance(key, str) or key not in VIEWS:
                raise ValidationError("Unknown register")
            model, columns, domain = VIEWS[key]
            rows = env[model].search_read(
                scope(env, model) + domain, columns.split(), limit=200, order="id desc"
            )
            return excel(rows, columns.split())
        if action == "read":
            result = {}
            writable = []
            for key, (model, fields, domain) in VIEWS.items():
                records = env[model]
                if not records.has_access("read"):
                    continue
                try:
                    result[key] = records.search_read(
                        scope(env, model) + domain,
                        fields.split(),
                        limit=200,
                        order="id desc",
                    )
                    if records.has_access("create"):
                        writable.append(key)
                except AccessError:
                    continue
            stages = (
                env["crm.stage"].search_read(
                    [], ["name", "is_won"], order="sequence,id"
                )
                if "pipeline" in result
                else []
            )
            return {
                "sales_manager": env.user.has_group("sales_team.group_sale_manager"),
                "user": env.user.name,
                "company": cid,
                "companies": env.company.read(["name"]),
                "currency": env.company.currency_id.name,
                "stages": stages,
                "views": result,
                "writable": writable,
            }
        if not isinstance(data, dict):
            raise ValidationError("Invalid data")
        record = write_record(env, action, data)
        _logger.info(
            "orbit.write user=%s company=%s model=%s id=%s",
            env.uid,
            cid,
            record._name,
            record.id,
        )
        return {"id": record.id}
