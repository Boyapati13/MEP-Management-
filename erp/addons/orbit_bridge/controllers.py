# SPDX-License-Identifier: LGPL-3.0-only
import hashlib
import logging
import math
from datetime import date

from odoo import Command, fields, models
from odoo.exceptions import AccessError, ValidationError
from odoo.http import Controller, request, route

from .duplicates import DuplicateEntry, reserve
from .exchange import contact_import, excel
from .operations import available
from .warehouse import can_import, catalogue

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
        "name partner_id client_order_ref date_order state amount_total currency_id opportunity_id invoice_status write_date",
        [],
    ),
    "products": (
        "product.product",
        "name default_code list_price currency_id is_storable",
        [],
    ),
    "orders": (
        "purchase.order",
        "name partner_id partner_ref date_order state amount_total currency_id",
        [],
    ),
    "invoices": (
        "account.move",
        "name partner_id ref invoice_date state amount_total amount_residual currency_id",
        [("move_type", "=", "out_invoice")],
    ),
    "bills": (
        "account.move",
        "name partner_id ref invoice_date state amount_total amount_residual currency_id",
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
    if isinstance(data.get(field), bool):
        raise ValidationError("Invalid number")
    try:
        value = float(data.get(field))
    except (TypeError, ValueError):
        raise ValidationError("Invalid number")
    if not math.isfinite(value) or not 0 <= value <= 1e9:
        raise ValidationError("Invalid amount")
    return value


def scope(env, model):
    if model in ("survey.survey", "mailing.mailing"):
        return [("fieldhub_company_id", "=", env.company.id)]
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


def review_order(env, data, confirmed):
    purchase = data.get("register") == "orders"
    if not purchase and data.get("register") != "manufacturing":
        raise ValidationError("Unsupported register")
    group = "purchase.group_purchase_manager" if purchase else "mrp.group_mrp_manager"
    if not env.user.has_group(group):
        raise AccessError("Manager required")
    record = linked(
        env, "purchase.order" if purchase else "mrp.production", data.get("id")
    )
    record.check_access("write")
    if record.company_id != env.company or record.state not in (
        ("draft", "sent") if purchase else ("draft",)
    ):
        raise ValidationError("This order is no longer available")
    if purchase:
        title = f"Purchase {record.name} from {record.partner_id.display_name} · {record.amount_total} {record.currency_id.name}"
        lines = [
            (
                line.id,
                line.product_id.id,
                line.name,
                line.product_qty,
                line.uom_id.name,
                line.price_unit,
            )
            for line in record.order_line
            if not line.display_type
        ]
    else:
        title = f"Produce {record.product_qty} {record.uom_id.name} of {record.product_id.display_name} · {record.name}"
        lines = [
            (
                line.id,
                line.product_id.id,
                line.product_id.display_name,
                line.product_uom_qty,
                line.uom_id.name,
                None,
            )
            for line in record.move_raw_ids
        ]
    if not lines or len(lines) > 100:
        raise ValidationError("Review order lines in the engine")
    digest = hashlib.sha256(
        repr(
            (
                env.uid,
                env.company.id,
                record._name,
                record.id,
                record.write_date,
                title,
                lines,
            )
        ).encode()
    ).hexdigest()
    if not confirmed:
        details = [
            f"{qty} {unit} · {name}" + (f" @ {price}" if purchase else "")
            for _, _, name, qty, unit, price in lines
        ]
        return {"summary": "\n".join([title, *details]), "digest": digest}
    if data.get("confirmed") is not True:
        raise AccessError("Explicit confirmation required")
    if data.get("digest") != digest:
        raise ValidationError("Order changed since review")
    if purchase:
        record.button_confirm()
    else:
        record.action_confirm()
    _logger.info(
        "fieldhub.confirm user=%s company=%s model=%s id=%s",
        env.uid,
        env.company.id,
        record._name,
        record.id,
    )
    return {"id": record.id, "state": record.state}


def check_existing(env, model, domain):
    if (
        env[model]
        .with_context(active_test=False)
        .search_count(scope(env, model) + domain, limit=1)
    ):
        raise DuplicateEntry("Existing business record")


def exact(value):
    return (
        value.replace(chr(92), chr(92) * 2)
        .replace("%", chr(92) + "%")
        .replace("_", chr(92) + "_")
    )


def write_record(env, action, data, views):
    reference = text(data, "reference", True)
    if action in views and action != "projects":
        env[views[action][0]].check_access("create")
        reserve(env, action, data)
    company = env.company.id
    if action in (
        "equipment",
        "maintenance",
        "departments",
        "jobs",
        "people",
        "centres",
        "surveys",
    ):
        model = views[action][0]
        vals = {"company_id": company, "name": text(data, "name")}
        if action == "surveys":
            vals = {"fieldhub_company_id": company, "title": text(data, "name")}
        if action == "equipment":
            vals["serial_no"] = text(data, "serial", True) or False
        if action == "maintenance":
            vals["equipment_id"] = linked(
                env, "maintenance.equipment", data.get("equipment")
            ).id
        if action in ("people", "jobs") and data.get("department"):
            vals["department_id"] = linked(env, "hr.department", data["department"]).id
        if action == "people":
            vals["work_email"] = text(data, "email", True).lower() or False
            if vals["work_email"]:
                check_existing(
                    env, model, [("work_email", "=ilike", exact(vals["work_email"]))]
                )
        if action == "centres":
            vals["code"] = text(data, "code", True) or False
        return env[model].create(vals)
    if action in ("boms", "manufacturing"):
        product = linked(env, "product.product", data.get("product"))
        qty = number(data, "qty")
        if not product.is_storable or qty <= 0:
            raise ValidationError("Select stocked goods and positive quantity")
        values = {
            "company_id": company,
            "product_id": product.id,
            "product_qty": qty,
            "uom_id": product.uom_id.id,
        }
        if action == "boms":
            lines = data.get("components")
            if not isinstance(lines, list) or not 1 <= len(lines) <= 100:
                raise ValidationError("Add 1 to 100 components")
            seen = {product.id}
            commands = []
            for line in lines:
                if not isinstance(line, dict):
                    raise ValidationError("Invalid component")
                part = linked(env, "product.product", line.get("product"))
                amount = number(line, "qty")
                if not part.is_storable or part.id in seen or amount <= 0:
                    raise ValidationError("Invalid or repeated component")
                seen.add(part.id)
                commands.append(
                    Command.create(
                        {
                            "product_id": part.id,
                            "product_qty": amount,
                            "uom_id": part.uom_id.id,
                        }
                    )
                )
            return env["mrp.bom"].create(
                dict(
                    values,
                    product_tmpl_id=product.product_tmpl_id.id,
                    code=text(data, "code"),
                    bom_line_ids=commands,
                )
            )
        bom = linked(env, "mrp.bom", data.get("bom"))
        if (
            bom.type != "normal"
            or bom.product_tmpl_id != product.product_tmpl_id
            or (bom.product_id and bom.product_id != product)
            or not bom.bom_line_ids
        ):
            raise ValidationError(
                "Select an applicable manufacturing bill of materials"
            )
        return env["mrp.production"].create(dict(values, bom_id=bom.id))
    if action == "timesheets":
        worker = linked(env, "hr.employee", data.get("employee"))
        job = linked(env, "project.project", data.get("project"))
        hours = number(data, "hours")
        if (
            not 0 < hours <= 24
            or not job.allow_timesheets
            or env.company.project_time_mode_id != env.ref("uom.product_uom_hour")
            or job.company_id != env.company
        ):
            raise ValidationError("Invalid hours or project")
        return env["account.analytic.line"].create(
            {
                "company_id": company,
                "name": text(data, "name"),
                "employee_id": worker.id,
                "project_id": job.id,
                "date": date.fromisoformat(text(data, "date")),
                "unit_amount": hours,
            }
        )
    if action in ("customers", "vendors"):
        email = text(data, "email", True).lower()
        rank = "customer_rank" if action == "customers" else "supplier_rank"
        where = (
            [("email", "=ilike", exact(email))]
            if email
            else [
                ("name", "=ilike", exact(text(data, "name"))),
                ("phone", "=", text(data, "phone", True) or False),
                ("is_company", "=", True),
            ]
        )
        check_existing(env, "res.partner", [(rank, ">", 0), *where])
        return env["res.partner"].create(
            {
                "name": text(data, "name"),
                "is_company": True,
                "company_id": company,
                "email": email,
                "phone": text(data, "phone", True),
                ("customer_rank" if action == "customers" else "supplier_rank"): 1,
            }
        )
    if action == "products":
        if data.get("kind") not in ("service", "goods"):
            raise ValidationError("Select goods or service")
        check_existing(
            env,
            "product.product",
            [
                ("name", "=ilike", exact(text(data, "name"))),
                ("type", "=", "service" if data["kind"] == "service" else "consu"),
            ],
        )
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
        if reference:
            field = {"quotes": "client_order_ref", "orders": "partner_ref"}.get(
                action, "ref"
            )
            model, _, domain = views[action]
            check_existing(
                env,
                model,
                [
                    *domain,
                    ("partner_id", "=", partner.id),
                    (field, "=ilike", exact(reference)),
                ],
            )
            vals[field] = reference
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
        if action == "warehouse_catalogue":
            return catalogue(env, data)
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
        views = {**VIEWS, **dict(available(env))}
        if action == "excel":
            key = data.get("view")
            if not isinstance(key, str) or key not in views:
                raise ValidationError("Unknown register")
            model, columns, domain = views[key]
            rows = env[model].search_read(
                scope(env, model) + domain, columns.split(), limit=200, order="id desc"
            )
            return excel(rows, columns.split())
        if action == "read":
            result = {}
            writable = []
            for key, (model, columns, domain) in views.items():
                records = env[model]
                if not records.has_access("read"):
                    continue
                try:
                    result[key] = records.search_read(
                        scope(env, model) + domain,
                        columns.split(),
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
                "warehouse_import": can_import(env),
                "purchase_manager": env.user.has_group(
                    "purchase.group_purchase_manager"
                ),
                "production_manager": env.user.has_group("mrp.group_mrp_manager"),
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
        if action in ("review_order", "approve_order"):
            return review_order(env, data, action == "approve_order")
        if action not in views and action not in (
            "move",
            "invoice_order",
            "confirm_quote",
        ):
            raise ValidationError("Unavailable action")
        record = write_record(env, action, data, views)
        _logger.info(
            "orbit.write user=%s company=%s model=%s id=%s",
            env.uid,
            cid,
            record._name,
            record.id,
        )
        return {"id": record.id}
