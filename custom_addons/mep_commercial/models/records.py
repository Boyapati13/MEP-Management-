import base64
import csv
import io
import math
from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError


class Project(models.Model):
    _inherit = "project.project"
    mep_boq_ids = fields.One2many("mep.boq.item", "project_id")


class Sale(models.Model):
    _inherit = "sale.order"
    mep_project_id = fields.Many2one(
        related="project_id",
        string="FieldHub project reference",
        readonly=False,
        check_company=True,
    )


class Purchase(models.Model):
    _inherit = "purchase.order"
    mep_project_id = fields.Many2one(
        related="project_id",
        string="FieldHub project reference",
        readonly=False,
        check_company=True,
    )

    def _prepare_picking(self):
        values = super()._prepare_picking()
        if self.project_id:
            values["project_id"] = self.project_id.id
        return values

    def _approval_allowed(self):
        self.ensure_one()
        if not super()._approval_allowed():
            return False
        if not self.project_id:
            return True
        user = self.env.user
        if user.has_group("mep_core.group_Admin"):
            return True
        company = self.company_id
        amount = self.currency_id._convert(
            self.amount_total, company.currency_id, company, self.date_order.date()
        )
        high_value = (
            company.po_double_validation == "two_step"
            and company.currency_id.compare_amounts(
                amount, company.po_double_validation_amount
            )
            >= 0
        )
        return user.has_group("mep_core.group_CommercialManager") or (
            not high_value and user.has_group("mep_core.group_ProjectManager")
        )

    @api.constrains("project_id", "company_id")
    def _check_project(self):
        for order in self:
            if order.project_id:
                order.project_id.check_access("read")
                if order.project_id.company_id != order.company_id:
                    raise ValidationError("Select a project in the purchasing company.")
            order.order_line._check_boq_project()

    def write(self, vals):
        if {
            "project_id",
            "mep_project_id",
            "company_id",
            "currency_id",
            "partner_id",
        } & vals.keys():
            if any(
                order.state in ("purchase", "done") and order.project_id
                for order in self
            ):
                raise ValidationError(
                    "Cancel and resubmit to change an approved project purchase."
                )
        result = super().write(vals)
        if vals.get("state") in ("purchase", "done") or "project_id" in vals:
            self.filtered(
                lambda po: po.project_id and po.state in ("purchase", "done")
            )._check_approval_allowed()
        return result


class PurchaseLine(models.Model):
    _inherit = "purchase.order.line"

    mep_boq_id = fields.Many2one(
        "mep.boq.item", string="BOQ item", ondelete="restrict", check_company=True
    )

    @api.constrains("order_id", "mep_boq_id")
    def _check_boq_project(self):
        for line in self.filtered("mep_boq_id"):
            line.mep_boq_id.check_access("read")
            if line.mep_boq_id.project_id != line.order_id.project_id:
                raise ValidationError(
                    "The BOQ item must belong to this purchase project."
                )

    @api.constrains(
        "product_qty", "price_unit", "taxes_id", "discount", "mep_boq_id", "order_id"
    )
    def _recheck_approved_amount(self):
        self.order_id.filtered(
            lambda po: po.project_id and po.state in ("purchase", "done")
        )._check_approval_allowed()


class ReceiptMove(models.Model):
    _inherit = "stock.move"

    mep_boq_id = fields.Many2one(
        related="purchase_line_id.mep_boq_id", string="BOQ item"
    )


QUANTITIES = (
    "tender_quantity",
    "tender_rate",
    "tender_amount",
    "revised_quantity",
    "installed_quantity",
    "claimed_quantity",
    "certified_quantity",
)


class Quantity(models.Model):
    _name = "mep.boq.item"
    _inherit = "mep.scoped"
    _description = "Bill of quantities"

    item_number = fields.Char(index=True)
    unit = fields.Char()
    tender_quantity = fields.Float()
    tender_rate = fields.Float()
    tender_amount = fields.Float()
    revised_quantity = fields.Float()
    installed_quantity = fields.Float()
    claimed_quantity = fields.Float()
    certified_quantity = fields.Float()
    discipline = fields.Char()
    system = fields.Char()
    building = fields.Char()
    floor = fields.Char()
    area = fields.Char()
    document_id = fields.Many2one("mep.document")
    _sql_constraints = [
        ("item", "unique(project_id,item_number)", "Duplicate project item number.")
    ]

    @api.constrains("document_id", "project_id")
    def _document_project(self):
        for row in self:
            if row.document_id and row.document_id.project_id != row.project_id:
                raise ValidationError("Select a document from this project.")

    def action_import(self):
        self.ensure_one()
        return dict(
            type="ir.actions.act_window",
            res_model="mep.boq.import",
            view_mode="form",
            target="new",
            context={"default_project_id": self.project_id.id},
        )


class Bulk(models.TransientModel):
    _name = "mep.boq.import"
    _description = "Import quantities"

    project_id = fields.Many2one("project.project", required=True)
    upload = fields.Binary(required=True)
    filename = fields.Char()

    def action_load(self):
        self.ensure_one()
        raw = base64.b64decode(self.upload)
        if len(raw) > 8_000_000:
            raise ValidationError("Upload up to 8 MB.")
        if (self.filename or "").lower().endswith(".xlsx"):
            import openpyxl
            from zipfile import ZipFile

            with ZipFile(io.BytesIO(raw)) as archive:
                if sum(i.file_size for i in archive.infolist()) > 50_000_000:
                    raise ValidationError("Workbook is too large.")
            book = openpyxl.load_workbook(
                io.BytesIO(raw), read_only=True, data_only=True
            )
            rows = book.active.values
        else:
            rows = csv.reader(io.StringIO(raw.decode("utf-8-sig")))
        keys = [str(x).strip().lower().replace(" ", "_") for x in next(rows, [])]
        if len(set(keys)) != len(keys) or not {"item_number", "description"} <= set(
            keys
        ):
            raise ValidationError(
                "Use unique headers including item_number and description."
            )
        allowed = {
            "item_number",
            "description",
            "unit",
            "discipline",
            "system",
            "building",
            "floor",
            "area",
            *QUANTITIES,
        }
        if set(keys) - allowed:
            raise ValidationError(
                "Unsupported columns: " + ", ".join(sorted(set(keys) - allowed))
            )
        items = []
        for n, cells in enumerate(rows, 2):
            if not any(x is not None and x != "" for x in cells):
                continue
            row = dict(zip(keys, cells))
            if (
                n > 10001
                or len(keys) != len(cells)
                or not row.get("description")
                or row.get("item_number") in (None, "")
            ):
                raise ValidationError(
                    f"Check row {n} or split the workbook at 10,000 rows."
                )
            row.update(
                project_id=self.project_id.id,
                name=str(row.pop("description")).strip(),
                item_number=str(row["item_number"]).strip(),
            )
            try:
                for key in QUANTITIES:
                    row[key] = float(row.get(key) or 0)
                    if not math.isfinite(row[key]):
                        raise ValueError
            except (TypeError, ValueError):
                raise ValidationError(f"Invalid quantity or rate on row {n}.")
            if "tender_amount" not in keys:
                row["tender_amount"] = row["tender_quantity"] * row["tender_rate"]
            items.append(row)
        if not items:
            raise ValidationError("No line items.")
        self.env["mep.boq.item"].create(items)
        return {"type": "ir.actions.act_window_close"}


STATES = "potential_variation review approved po execution claim certified paid".split()


class Change(models.Model):
    _name = "mep.change.order"
    _description = "Project variation"
    _inherit = "mep.published"

    number = fields.Char()
    cost_impact = fields.Float()
    state = fields.Selection(
        [(s, s.replace("_", " ").title()) for s in STATES],
        required=True,
        default=STATES[0],
        readonly=True,
        copy=False,
    )
    sale_id = fields.Many2one("sale.order", groups="base.group_user")
    purchase_id = fields.Many2one("purchase.order", groups="base.group_user")

    @api.model_create_multi
    def create(self, vals_list):
        return super().create([dict(v, state=STATES[0]) for v in vals_list])

    @api.constrains("sale_id", "purchase_id", "project_id")
    def _orders(self):
        for r in self:
            for order in (r.sale_id, r.purchase_id):
                if order and order.mep_project_id != r.project_id:
                    raise ValidationError("Order must belong to this project.")

    def write(self, vals):
        if "state" in vals:
            raise ValidationError("Use Advance to change stage.")
        for row in self:
            if (
                row.state in STATES[2:]
                and {"cost_impact", "number", "sale_id"} & vals.keys()
            ):
                raise ValidationError("Approved scope is locked.")
            if row.state in STATES[3:] and "purchase_id" in vals:
                raise ValidationError("The issued order is locked.")
        return super().write(vals)

    def action_next(self):
        self.ensure_one()
        self.check_access("write")
        if self.state == "paid":
            raise ValidationError("Already paid.")
        if self.state != STATES[0] and not any(
            self.env.user.has_group("mep_core.group_" + r)
            for r in ("Admin", "CommercialManager", "ProjectManager")
        ):
            raise AccessError("Commercial approval required.")
        if self.state == "approved" and (
            not self.purchase_id or self.purchase_id.state not in ("purchase", "done")
        ):
            raise ValidationError("Confirm the linked purchase order first.")
        return super().write({"state": STATES[STATES.index(self.state) + 1]})
