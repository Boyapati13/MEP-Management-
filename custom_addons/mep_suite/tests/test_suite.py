import base64
import io
from datetime import datetime
from odoo import Command
from odoo.exceptions import AccessError, ValidationError
from odoo.tests import TransactionCase, tagged


@tagged("post_install", "-at_install")
class TestFieldHub(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env.user.write(
            {"groups_id": [Command.link(cls.env.ref("mep_core.group_Admin").id)]}
        )
        cls.client, cls.engineer = [
            cls.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                dict(
                    name=role,
                    login="test_" + role,
                    groups_id=[Command.set([cls.env.ref("mep_core.group_" + role).id])],
                )
            )
            for role in ("Client", "SiteEngineer")
        ]
        cls.project, cls.other = cls.env["project.project"].create(
            [
                dict(
                    name=title,
                    company_id=cls.env.company.id,
                    mep_members=[Command.set(ids)],
                )
                for title, ids in [
                    ("Site", [cls.client.id, cls.engineer.id]),
                    ("Other", [cls.env.uid]),
                ]
            ]
        )

    def make(self, model, **vals):
        return self.env[model].create(
            dict(name="Sample", project_id=self.project.id, **vals)
        )

    def test_isolation(self):
        for model in ("mep.document", "mep.change.order"):
            doc = self.make(model, visibility="client")
            other = self.env[model].create(
                dict(name="Outside", project_id=self.other.id)
            )
            other.action_publish()
            client = self.env[model].with_user(self.client)
            self.assertFalse(client.search([("id", "in", [doc.id, other.id])]))
            self.assertFalse(
                self.env[model].with_user(self.engineer).search([("id", "=", other.id)])
            )
            with self.assertRaises(AccessError):
                doc.with_user(self.engineer).action_publish()
            doc.action_publish()
            self.assertEqual(
                client.search([("id", "in", [doc.id, other.id])]).ids, [doc.id]
            )
            with self.assertRaises(AccessError):
                doc.with_user(self.client).write({"notes": "no"})
            doc.write({"notes": "revision", "visibility": "client"})
            self.assertFalse(client.search([("id", "=", doc.id)]))
            self.assertFalse(doc.published_at)

    def test_variation(self):
        change = self.make("mep.change.order", state="paid")
        self.assertEqual(change.state, "potential_variation")
        with self.assertRaises(ValidationError):
            change.write({"state": "paid"})
        change.action_next()
        change.action_next()
        with self.assertRaises(ValidationError):
            change.action_next()
        order = self.env["purchase.order"].create(
            dict(
                partner_id=self.env.company.partner_id.id,
                mep_project_id=self.project.id,
            )
        )
        order.button_confirm()
        change.write({"purchase_id": order.id})
        for stage in ("po", "execution", "claim", "certified", "paid"):
            change.action_next()
            self.assertEqual(change.state, stage)
        with self.assertRaises(ValidationError):
            change.action_next()

    def test_operations(self):
        for model in (
            "snag",
            "rfi",
            "submittal",
            "dailylog",
            "risk",
            "incident",
            "ncr",
            "commissioning",
            "handover",
        ):
            rec = self.make("mep." + model)
            rec.stage = "review"
            self.assertEqual(rec.stage, "review")
        worker = self.env["hr.employee"].create({"name": "Installer"})
        row = self.make("mep.instruction", assigned_worker_id=worker.id)
        for stage in (
            "assigned",
            "acknowledged",
            "in_progress",
            "ready_for_verification",
            "verified",
            "closed",
        ):
            row.action_next()
            self.assertEqual(row.state, stage)

    def test_gps_lock(self):
        site = self.make("mep.site", latitude=35.9, longitude=14.5, radius=100)
        employee = self.env["hr.employee"].create({"name": "Field engineer"})
        vals = dict(
            employee_id=employee.id,
            mep_site_id=site.id,
            mep_latitude=35.9,
            mep_longitude=14.5,
            mep_out_latitude=35.9,
            mep_out_longitude=14.5,
            check_in=datetime(2026, 1, 1, 7),
            check_out=datetime(2026, 1, 1, 17),
        )
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self.env["hr.attendance"].create(dict(vals, mep_latitude=37.1))
        row = self.env["hr.attendance"].create(vals)
        employee.mep_hourly_rate = 10
        plan = self.env["account.analytic.plan"].create(
            {"name": "FieldHub payroll test"}
        )
        analytic = self.env["account.analytic.account"].create(
            {
                "name": "Site payroll test",
                "plan_id": plan.id,
                "company_id": self.env.company.id,
            }
        )
        self.project.account_id = analytic
        expense = self.env["account.account"].create(
            {
                "name": "Payroll wages test",
                "code": "FH6000",
                "account_type": "expense",
                "company_ids": [Command.set([self.env.company.id])],
            }
        )
        payable = self.env["account.account"].create(
            {
                "name": "Payroll payable test",
                "code": "FH2100",
                "account_type": "liability_current",
                "company_ids": [Command.set([self.env.company.id])],
            }
        )
        journal = self.env["account.journal"].create(
            {
                "name": "Payroll test",
                "code": "FHPAY",
                "type": "general",
                "company_id": self.env.company.id,
            }
        )
        period = self.env["mep.period"].create(
            dict(
                name="Company payroll",
                locked=True,
                start="2026-01-01",
                end="2026-01-31",
                journal_id=journal.id,
                wage_expense_account_id=expense.id,
                salary_payable_account_id=payable.id,
            )
        )
        self.assertEqual(row.worked_hours, 9)
        self.assertEqual(employee.mep_hourly_rate, 10)
        self.env["hr.employee"].create(
            {
                "name": "Payroll peer",
                "company_id": self.env.company.id,
                "mep_pay_structure": "monthly",
                "mep_monthly_salary": 500,
            }
        )
        self.assertEqual(
            period._make_payslip(
                employee, period._period_attendance(), self.env["hr.leave"]
            )["gross"],
            95,
        )
        self.assertFalse(period.locked)
        period.action_lock()
        self.assertTrue(period.locked)
        self.assertEqual(period.state, "approved")
        self.assertEqual(len(period.payslip_ids), 2)
        payslip = period.payslip_ids.filtered(
            lambda record: record.employee_id == employee
        )
        self.assertEqual(len(payslip), 1)
        self.assertEqual(payslip.gross, 95)
        self.assertEqual(payslip.net, 95)
        self.assertEqual(payslip.move_id.state, "posted")
        self.assertEqual(sum(payslip.move_id.line_ids.mapped("debit")), 595)
        self.assertEqual(sum(payslip.move_id.line_ids.mapped("credit")), 595)
        self.assertEqual(sum(payslip.analytic_line_ids.mapped("amount")), -95)
        report_html, _ = self.env["ir.actions.report"]._render_qweb_html(
            "mep_workforce.report_mep_payslip", payslip.ids
        )
        if isinstance(report_html, bytes):
            report_html = report_html.decode()
        self.assertIn("Employee Payslip", report_html)
        worker_user = (
            self.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                {
                    "name": "Payroll worker",
                    "login": "payroll_worker",
                    "groups_id": [
                        Command.set([self.env.ref("mep_core.group_Worker").id])
                    ],
                }
            )
        )
        employee.user_id = worker_user
        worker_slips = (
            self.env["mep.payslip"]
            .with_user(worker_user)
            .search([("id", "=", payslip.id)])
        )
        self.assertEqual(worker_slips.ids, payslip.ids)
        self.assertEqual(
            self.env["mep.period"]
            .with_user(worker_user)
            .search([("id", "=", period.id)])
            .ids,
            period.ids,
        )
        with self.assertRaises(ValidationError):
            row.write({"check_out": False})
        with self.assertRaises(ValidationError):
            row.unlink()

    def test_quantities(self):
        import openpyxl

        book = openpyxl.Workbook()
        book.active.append(
            ["item_number", "description", "tender_quantity", "tender_rate"]
        )
        book.active.append(["B", "Valve", 2, 3])
        out = io.BytesIO()
        book.save(out)
        for ext, raw in [
            ("csv", b"item_number,description,tender_quantity,tender_rate\nA,Pipe,2,3"),
            ("xlsx", out.getvalue()),
        ]:
            self.env["mep.boq.import"].create(
                dict(
                    project_id=self.project.id,
                    filename="q." + ext,
                    upload=base64.b64encode(raw),
                )
            ).action_load()
        self.assertEqual(sum(self.project.mep_boq_ids.mapped("tender_amount")), 12)

    def test_brain(self):
        snag = self.make("mep.snag", notes="Cable tray sag")
        action = snag.action_fix()
        answer = self.env["mep.advisor"].browse(action["res_id"]).answer
        self.assertIn("Engineering draft", answer)
        doc = self.make(
            "mep.document",
            attachment_name="plan.csv",
            attachment_data=base64.b64encode(b"Install duct\nCheck fan"),
        )
        plan = self.env["mep.plan"].browse(doc.action_plan()["res_id"])
        self.assertEqual(len(plan.line_ids), 2)
        plan.line_ids[0].selected = True
        plan.action_create_tasks()
        task = self.env["project.task"].search([("mep_source", "=", doc.id)])
        self.assertIn("Install duct", task.mep_excerpt)

    def test_role_matrix(self):
        from odoo.addons.mep_core.models.migration import ROLES

        internal = self.make("mep.document")
        published = self.make("mep.document")
        published.action_publish()
        for role in ROLES:
            u = (
                self.env["res.users"]
                .with_context(no_reset_password=True)
                .create(
                    dict(
                        name=role,
                        login="matrix" + role,
                        groups_id=[
                            Command.set([self.env.ref("mep_core.group_" + role).id])
                        ],
                    )
                )
            )
            self.project.write({"mep_members": [Command.link(u.id)]})
            docs = self.env["mep.document"].with_user(u)
            self.assertTrue(docs.search_count([("id", "=", published.id)]), role)
            external = role in ("Client", "Consultant", "Subcontractor")
            self.assertEqual(
                bool(docs.search_count([("id", "=", internal.id)])), not external, role
            )
            if external:
                self.assertFalse(docs.has_access("write"), role)
            if role != "Admin":
                with self.assertRaises(AccessError):
                    self.env["mep.import.batch"].with_user(u).import_snapshot(
                        "test", {}
                    )

    def test_document_types(self):
        from docx import Document
        from reportlab.pdfgen.canvas import Canvas

        pdf, word = io.BytesIO(), io.BytesIO()
        canvas = Canvas(pdf)
        canvas.drawString(40, 700, "Inspect lights")
        canvas.showPage()
        canvas.save()
        book = Document()
        book.add_paragraph("Inspect lights")
        book.save(word)
        for ext, raw in [("docx", word), ("pdf", pdf)]:
            doc = self.make(
                "mep.document",
                attachment_name="scope." + ext,
                attachment_data=base64.b64encode(raw.getvalue()),
            )
            preview = self.env["mep.plan"].browse(doc.action_plan()["res_id"])
            self.assertIn("Inspect lights", preview.line_ids[0].excerpt)

    def test_import_identity_reconciliation(self):
        batch = self.env["mep.import.batch"]
        rows = dict(
            projects=[dict(id=11, name="Plant room")],
            users=[dict(id=15, username="legacy.site", role="SiteEngineer")],
            project_memberships=[dict(project_id=11, user_id=15, active=1)],
            documents=[dict(id=21, project_id=11, name="Layout")],
            boq_items=[
                dict(id=33, project_id=11, description="Valve", source_document_id=21)
            ],
            dailylogs=[dict(id=42, project_id=11, date="2026-01-01")],
        )
        result = batch.import_snapshot("test_v2", rows)
        self.assertEqual(result["counts"], dict.fromkeys(rows, 1))
        again = batch.import_snapshot("test_v2", rows)
        self.assertEqual(result["batch"], again["batch"])
        self.assertEqual(result["counts"], again["counts"])
        record = batch.browse(result["batch"])
        xml = self.env["ir.model.data"].search(
            [
                ("module", "=", "fieldhub_import"),
                ("model", "=", "project.project"),
                ("res_id", "=", record.mapping["projects"]["11"]),
            ]
        )
        self.assertEqual(len(xml), 1)
        with self.assertRaises(ValidationError):
            batch.import_snapshot("test_v2", dict(rows, dailylogs=[]))
        xml.res_id = self.project.id
        with self.assertRaises(ValidationError):
            batch.import_snapshot("test_v2", rows)

    def test_boq_purchase_receipt(self):
        item = self.make("mep.boq.item", item_number="F-101")
        product = self.env["product.product"].create(
            dict(name="Isolation valve", is_storable=True, standard_price=12)
        )
        order = self.env["purchase.order"].create(
            dict(
                partner_id=self.env.company.partner_id.id,
                project_id=self.project.id,
            )
        )
        self.assertEqual(order.mep_project_id, self.project)
        line = self.env["purchase.order.line"].create(
            dict(
                order_id=order.id,
                product_id=product.id,
                product_qty=4,
                price_unit=12,
                mep_boq_id=item.id,
            )
        )
        self.assertIn(str(self.project.account_id.id), line.analytic_distribution)
        with self.assertRaises(ValidationError):
            order.project_id = self.other
        order.button_confirm()
        picking = order.picking_ids
        self.assertEqual(picking.move_ids.mep_boq_id, item)
        picking.move_ids.quantity = 4
        picking.move_ids.picked = True
        picking.button_validate()
        self.assertEqual(picking.state, "done")
        self.assertEqual(
            self.env["stock.quant"]._get_available_quantity(
                product, picking.location_dest_id
            ),
            4,
        )

        self.assertEqual(picking.project_id, self.project)
        warehouse = picking.picking_type_id.warehouse_id
        stock = picking.location_dest_id
        site = self.env["stock.location"].create(
            dict(
                name="Plant room",
                usage="internal",
                location_id=warehouse.view_location_id.id,
                company_id=self.env.company.id,
            )
        )
        consumption = warehouse.out_type_id
        consumption.analytic_costs = True

        def transfer(operation, src, dest, qty):
            move = self.env["stock.picking"].create(
                dict(
                    project_id=self.project.id,
                    picking_type_id=operation.id,
                    location_id=src.id,
                    location_dest_id=dest.id,
                    move_ids=[
                        Command.create(
                            dict(
                                name=item.name,
                                product_id=product.id,
                                product_uom=product.uom_id.id,
                                product_uom_qty=qty,
                                location_id=src.id,
                                location_dest_id=dest.id,
                            )
                        )
                    ],
                )
            )
            move.action_confirm()
            move.action_assign()
            self.assertEqual(move.state, "assigned")
            move.move_ids.picked = True
            move.button_validate()
            self.assertEqual(move.state, "done")
            return move.move_ids.analytic_account_line_ids

        self.assertFalse(transfer(warehouse.int_type_id, stock, site, 3))
        charge = transfer(
            consumption, site, self.env.ref("stock.stock_location_customers"), 2
        )
        self.assertEqual(charge.account_id, self.project.account_id)
        self.assertEqual(charge.amount, -24)
        self.assertFalse(transfer(warehouse.int_type_id, site, stock, 1))
        self.assertEqual(
            self.env["stock.quant"]._get_available_quantity(product, site), 0
        )
        self.assertEqual(
            self.env["stock.quant"]._get_available_quantity(product, stock), 2
        )

    def test_project_purchase_tiers(self):
        company = self.env.company
        company.write(
            {"po_double_validation": "two_step", "po_double_validation_amount": 100}
        )
        product = self.env["product.product"].create(
            dict(name="Pump", supplier_taxes_id=False)
        )
        users = {}
        for role in ["SiteEngineer", "ProjectManager", "CommercialManager"]:
            users[role] = (
                self.env["res.users"]
                .with_context(no_reset_password=True)
                .create(
                    dict(
                        login="approver." + role,
                        name=role,
                        groups_id=[
                            Command.set(
                                [
                                    self.env.ref("mep_core.group_" + role).id,
                                    self.env.ref("purchase.group_purchase_manager").id,
                                ]
                            )
                        ],
                    )
                )
            )
            self.project.write({"mep_members": [Command.link(users[role].id)]})
        order = self.env["purchase.order"].create(
            dict(
                partner_id=company.partner_id.id,
                project_id=self.project.id,
                order_line=[
                    Command.create(
                        dict(
                            product_id=product.id,
                            product_qty=1,
                            price_unit=99,
                            taxes_id=False,
                        )
                    )
                ],
            )
        )
        self.assertFalse(order.with_user(users["SiteEngineer"])._approval_allowed())
        self.assertTrue(order.with_user(users["ProjectManager"])._approval_allowed())
        order.order_line.price_unit = 100
        self.assertFalse(order.with_user(users["ProjectManager"])._approval_allowed())
        self.assertTrue(order.with_user(users["CommercialManager"])._approval_allowed())
        order.with_user(users["SiteEngineer"]).button_confirm()
        self.assertEqual(order.state, "to approve")
        order.with_user(users["ProjectManager"]).button_approve()
        self.assertEqual(order.state, "to approve")
        order.with_user(users["CommercialManager"]).button_approve()
        self.assertEqual(order.state, "purchase")
