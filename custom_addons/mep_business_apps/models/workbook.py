import base64
import io
import re
from datetime import datetime, time, timedelta

from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError


class Workbook(models.Model):
    _name = "mep.workbook"
    _description = "FieldHub spreadsheet report"
    _order = "write_date desc, id desc"

    name = fields.Char(required=True)
    source = fields.Selection(
        [
            ("project_profitability", "Project analytic activity"),
            ("payroll_summary", "Payroll summary"),
            ("stock_movements", "Warehouse movements"),
        ],
        required=True,
    )
    company_id = fields.Many2one(
        "res.company", required=True, default=lambda self: self.env.company
    )
    project_id = fields.Many2one("project.project", check_company=True)
    date_start = fields.Date(required=True)
    date_end = fields.Date(required=True)
    file_data = fields.Binary(readonly=True, attachment=True)
    file_name = fields.Char(readonly=True)
    generated_at = fields.Datetime(readonly=True)

    @api.constrains("date_start", "date_end")
    def _check_dates(self):
        if any(row.date_start > row.date_end for row in self):
            raise ValidationError("The report end date must follow its start date.")

    def _require_report_access(self):
        if not self.env.user.has_group("mep_core.group_Admin"):
            raise AccessError("Only FieldHub administrators can export business reports.")

    def _check_company_access(self, operation="read"):
        self.check_access(operation)
        allowed_company_ids = set(self.env.companies.ids)
        company_values = super(Workbook, self).read(["company_id"])
        if any(
            not values["company_id"]
            or values["company_id"][0] not in allowed_company_ids
            for values in company_values
        ):
            raise AccessError("You cannot access reports outside your allowed companies.")

    @api.model_create_multi
    def create(self, vals_list):
        self._require_report_access()
        allowed_company_ids = set(self.env.companies.ids)
        values_list = []
        for values in vals_list:
            values = dict(values)
            company_id = values.get("company_id") or self.env.company.id
            if company_id not in allowed_company_ids:
                raise AccessError("You cannot create reports outside your allowed companies.")
            values["company_id"] = company_id
            values_list.append(values)
        return super().create(values_list)

    def read(self, fields=None, load="_classic_read"):
        if self:
            self._check_company_access("read")
        return super().read(fields=fields, load=load)

    def write(self, vals):
        self._require_report_access()
        if self:
            self._check_company_access("write")
        if "file_data" in vals or "generated_at" in vals:
            raise ValidationError("Use Generate XLSX to replace report output.")
        if "company_id" in vals and vals["company_id"] not in self.env.companies.ids:
            raise AccessError("You cannot move reports outside your allowed companies.")
        return super().write(vals)

    def unlink(self):
        if self:
            self._check_company_access("unlink")
        return super().unlink()

    @staticmethod
    def _safe_spreadsheet_value(value):
        if isinstance(value, str) and value.lstrip(" \t\r\n\v\f\x00")[:1] in "=+-@":
            return "'" + value
        return value

    def _project_rows(self):
        line_model = self.env["account.analytic.line"]
        accounts = []
        projects = self.env["project.project"].search(
            [("company_id", "=", self.company_id.id)]
            + ([("id", "=", self.project_id.id)] if self.project_id else [])
        )
        account_field = next(
            (name for name in ("account_id", "analytic_account_id") if name in projects._fields),
            False,
        )
        if account_field:
            accounts = projects.mapped(account_field)
        if not accounts:
            return []
        lines = line_model.search(
            [
                ("account_id", "in", accounts.ids),
                ("company_id", "=", self.company_id.id),
                ("date", ">=", self.date_start),
                ("date", "<=", self.date_end),
            ],
            order="date, id",
        )
        return [
            [
                line.date,
                line.project_id.display_name
                if "project_id" in line_model._fields and line.project_id
                else line.account_id.display_name,
                line.name,
                line.amount,
            ]
            for line in lines
        ]

    def _payroll_rows(self):
        slips = self.env["mep.payslip"].search(
            [
                ("company_id", "=", self.company_id.id),
                ("period_id.start", ">=", self.date_start),
                ("period_id.end", "<=", self.date_end),
            ],
            order="employee_id, period_id",
        )
        return [
            [
                slip.employee_id.display_name,
                slip.period_id.name,
                slip.gross,
                slip.total_deductions,
                slip.net,
            ]
            for slip in slips
        ]

    def _stock_rows(self):
        start = datetime.combine(self.date_start, time.min)
        end = datetime.combine(self.date_end + timedelta(days=1), time.min)
        pickings = self.env["stock.picking"].search(
            [
                ("company_id", "=", self.company_id.id),
                ("scheduled_date", ">=", start),
                ("scheduled_date", "<", end),
            ],
            order="scheduled_date, id",
        )
        return [
            [
                picking.name,
                picking.picking_type_id.display_name,
                picking.partner_id.display_name,
                picking.scheduled_date,
                picking.state,
            ]
            for picking in pickings
        ]

    def action_generate(self):
        self.ensure_one()
        self._check_company_access("read")
        self._require_report_access()
        from openpyxl import Workbook as XlsxWorkbook
        from openpyxl.styles import Font, PatternFill

        schema = {
            "project_profitability": (
                ["Date", "Project / Analytic account", "Description", "Analytic amount"],
                self._project_rows,
                4,
            ),
            "payroll_summary": (
                ["Employee", "Payroll period", "Gross", "Deductions", "Net"],
                self._payroll_rows,
                3,
            ),
            "stock_movements": (
                ["Transfer", "Operation type", "Contact", "Scheduled at", "Status"],
                self._stock_rows,
                None,
            ),
        }
        headings, row_method, total_column = schema[self.source]
        workbook = XlsxWorkbook()
        sheet = workbook.active
        sheet.title = "FieldHub"
        sheet.append([self._safe_spreadsheet_value(self.name)])
        sheet.append(headings)
        for cell in sheet[2]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="244062")
        for row in row_method():
            sheet.append([self._safe_spreadsheet_value(value) for value in row])
        if total_column and sheet.max_row > 2:
            column = chr(ord("A") + total_column - 1)
            sheet.append([""] * (total_column - 1) + ["Total"])
            sheet.cell(sheet.max_row, total_column).value = (
                f"=SUM({column}3:{column}{sheet.max_row - 1})"
            )
            sheet.cell(sheet.max_row, total_column).font = Font(bold=True)
        sheet.freeze_panes = "A3"
        sheet.auto_filter.ref = f"A2:{chr(ord('A') + len(headings) - 1)}{sheet.max_row}"
        for column_cells in sheet.columns:
            width = min(
                48,
                max(
                    12,
                    max(len(str(cell.value or "")) for cell in column_cells) + 2,
                ),
            )
            sheet.column_dimensions[column_cells[0].column_letter].width = width
        output = io.BytesIO()
        workbook.save(output)
        safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", self.name).strip("_") or "report"
        filename = f"{safe_name}.xlsx"
        super(Workbook, self).write(
            {
                "file_data": base64.b64encode(output.getvalue()),
                "file_name": filename,
                "generated_at": fields.Datetime.now(),
            }
        )
        return {
            "type": "ir.actions.act_url",
            "url": f"/web/content/mep.workbook/{self.id}/file_data?download=true&filename={filename}",
            "target": "self",
        }
