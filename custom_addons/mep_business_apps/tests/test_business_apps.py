import base64
import io
from datetime import datetime

from odoo import Command, fields
from odoo.exceptions import AccessError, MissingError, ValidationError
from odoo.tests import TransactionCase, tagged


@tagged("post_install", "-at_install")
class TestFieldHubBusinessApps(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env.user.write(
            {
                "groups_id": [
                    Command.link(cls.env.ref("mep_core.group_Admin").id),
                    Command.link(cls.env.ref("mep_business_apps.group_hr_manager").id),
                ]
            }
        )

    def test_resource_schedule_prevents_overlap(self):
        employee = self.env["hr.employee"].create(
            {"name": "Dispatch worker", "user_id": self.env.uid}
        )
        start = datetime(2026, 12, 1, 9)
        first, overlapping = self.env["mep.service.dispatch"].create(
            [
                {
                    "name": "First service",
                    "kind": "field_service",
                    "partner_id": self.env["res.partner"]
                    .create({"name": "First service customer"})
                    .id,
                    "employee_id": employee.id,
                    "date_start": start,
                    "date_end": datetime(2026, 12, 1, 10),
                },
                {
                    "name": "Overlapping appointment",
                    "kind": "appointment",
                    "partner_id": self.env["res.partner"]
                    .create({"name": "Appointment customer"})
                    .id,
                    "employee_id": employee.id,
                    "date_start": datetime(2026, 12, 1, 9, 30),
                    "date_end": datetime(2026, 12, 1, 10, 30),
                },
            ]
        )
        first.action_schedule()
        self.assertTrue(first.calendar_event_id)
        self.assertEqual(first.calendar_event_id.user_id, employee.user_id)
        with self.assertRaises(ValidationError):
            overlapping.action_schedule()
        self.assertEqual(first.state, "scheduled")
        self.assertEqual(overlapping.state, "draft")

    def test_appraisal_lifecycle_and_referral_deduplication(self):
        employee = self.env["hr.employee"].create(
            {"name": "Review employee", "user_id": self.env.uid}
        )
        appraisal = self.env["mep.employee.appraisal"].create(
            {
                "name": "Annual review",
                "employee_id": employee.id,
                "reviewer_id": self.env.uid,
                "period_start": "2026-01-01",
                "period_end": "2026-12-31",
            }
        )
        appraisal.action_open_self_review()
        appraisal.write({"self_rating": "4", "self_summary": "Completed goals."})
        appraisal.action_submit_self_review()
        appraisal.write({"manager_rating": "5", "manager_summary": "Strong delivery."})
        appraisal.action_complete()
        self.assertEqual(appraisal.state, "done")

        employee_user = self.env["res.users"].create(
            {
                "name": "Appraisal owner",
                "login": "appraisal_owner",
                "groups_id": [Command.set([self.env.ref("mep_core.group_Worker").id])],
            }
        )
        employee.user_id = employee_user
        self.assertEqual(
            self.env["mep.employee.appraisal"]
            .with_user(employee_user)
            .search([("id", "=", appraisal.id)])
            .ids,
            appraisal.ids,
        )
        with self.assertRaises(AccessError):
            appraisal.with_user(employee_user).read(["manager_summary"])
        unrelated_user = self.env["res.users"].create(
            {
                "name": "Unrelated worker",
                "login": "unrelated_worker",
                "groups_id": [Command.set([self.env.ref("mep_core.group_Worker").id])],
            }
        )
        self.assertFalse(
            self.env["mep.employee.appraisal"]
            .with_user(unrelated_user)
            .search([("id", "=", appraisal.id)])
        )

        job = self.env["hr.job"].create(
            {"name": "Referred engineer", "company_id": self.env.company.id}
        )
        referral_model = self.env["mep.employee.referral"]
        referral = referral_model.create(
            {
                "name": "Candidate One",
                "email": "candidate@example.test",
                "job_id": job.id,
                "referrer_id": employee.id,
            }
        )
        self.assertEqual(
            referral_model.with_user(employee_user)
            .search([("id", "=", referral.id)])
            .ids,
            referral.ids,
        )
        with self.assertRaises(ValidationError):
            referral_model.create(
                {
                    "name": "Candidate Duplicate",
                    "email": "CANDIDATE@example.test",
                    "job_id": job.id,
                    "referrer_id": employee.id,
                }
            )
        self.assertFalse(
            referral_model.with_user(unrelated_user).search([("id", "=", referral.id)])
        )

    def test_campaign_uses_only_sandbox_transport(self):
        partner = self.env["res.partner"].create(
            {"name": "Sandbox recipient", "email": "recipient@example.test"}
        )
        campaign = self.env["mep.campaign"].create(
            {
                "name": "Sandbox launch",
                "channel": "email",
                "partner_ids": [Command.set([partner.id])],
                "body": "Preview only",
            }
        )
        campaign.action_prepare()
        campaign.action_send_test()
        self.assertEqual(campaign.state, "done")
        message = campaign.outbox_ids
        self.assertEqual(message.state, "test_delivered")
        self.assertEqual(message.provider_reference, "sandbox")
        scheduled_campaign = self.env["mep.campaign"].create(
            {
                "name": "Scheduled sandbox launch",
                "channel": "email",
                "trigger": "scheduled",
                "run_at": fields.Datetime.subtract(fields.Datetime.now(), minutes=1),
                "partner_ids": [Command.set([partner.id])],
                "body": "Scheduled preview only",
            }
        )
        scheduled_campaign.action_prepare()
        self.assertEqual(self.env["mep.campaign"].process_scheduled_campaigns(), 1)
        self.assertEqual(scheduled_campaign.state, "done")
        self.assertEqual(scheduled_campaign.outbox_ids.state, "test_delivered")

    def test_assigned_employee_can_complete_scheduled_work(self):
        worker = self.env["res.users"].create(
            {
                "name": "Assigned worker",
                "login": "assigned_worker",
                "groups_id": [Command.set([self.env.ref("mep_core.group_Worker").id])],
            }
        )
        employee = self.env["hr.employee"].create(
            {"name": "Assigned worker", "user_id": worker.id}
        )
        dispatch = self.env["mep.service.dispatch"].create(
            {
                "name": "Scheduled visit",
                "kind": "field_service",
                "partner_id": self.env["res.partner"]
                .create({"name": "Visit customer"})
                .id,
                "employee_id": employee.id,
                "date_start": datetime(2026, 12, 2, 9),
                "date_end": datetime(2026, 12, 2, 10),
            }
        )
        dispatch.action_schedule()
        dispatch.with_user(worker).action_start()
        dispatch.with_user(worker).action_complete()
        self.assertEqual(dispatch.state, "done")

    def test_workbook_generates_xlsx(self):
        workbook = self.env["mep.workbook"].create(
            {
                "name": "Warehouse report",
                "source": "stock_movements",
                "company_id": self.env.company.id,
                "date_start": fields.Date.today(),
                "date_end": fields.Date.today(),
            }
        )
        workbook.action_generate()
        content = base64.b64decode(workbook.file_data)
        self.assertTrue(content.startswith(b"PK"))
        from openpyxl import load_workbook

        book = load_workbook(io.BytesIO(content), data_only=False)
        self.assertEqual(book.active["A2"].value, "Transfer")
        self.assertEqual(workbook.file_name, "Warehouse_report.xlsx")

    def test_workbook_company_access_and_formula_injection(self):
        company_a = self.env.company
        company_b = self.env["res.company"].create({"name": "Business Apps Company B"})
        admin_group = self.env.ref("mep_core.group_Admin")
        stock_group = self.env.ref("stock.group_stock_user")

        def make_admin(name, login, companies):
            return self.env["res.users"].create(
                {
                    "name": name,
                    "login": login,
                    "company_id": companies[0].id,
                    "company_ids": [Command.set([company.id for company in companies])],
                    "groups_id": [
                        Command.set(
                            [
                                self.env.ref("base.group_user").id,
                                admin_group.id,
                                stock_group.id,
                            ]
                        )
                    ],
                }
            )

        user_a = make_admin("Company A Admin", "workbook_company_a", [company_a])
        user_b = make_admin("Company B Admin", "workbook_company_b", [company_b])
        multi_company_admin = make_admin(
            "Multi-company Admin", "workbook_multi_company", [company_a, company_b]
        )
        employee = self.env["res.users"].create(
            {
                "name": "Ordinary employee",
                "login": "workbook_employee",
                "company_id": company_a.id,
                "company_ids": [Command.set([company_a.id])],
                "groups_id": [Command.set([self.env.ref("mep_core.group_Worker").id])],
            }
        )

        def assert_denied(operation):
            try:
                operation()
            except (AccessError, MissingError):
                return
            self.fail("An unauthorised report or attachment access was allowed.")

        workbook_a = (
            self.env["mep.workbook"]
            .with_user(user_a)
            .with_context(allowed_company_ids=[company_a.id])
            .create(
                {
                    "name": '=HYPERLINK("https://example.invalid","report")',
                    "source": "stock_movements",
                    "company_id": company_a.id,
                    "date_start": fields.Date.today(),
                    "date_end": fields.Date.today(),
                }
            )
        )
        workbook_a.action_generate()
        workbook_b = (
            self.env["mep.workbook"]
            .with_user(user_b)
            .with_context(allowed_company_ids=[company_b.id])
            .create(
                {
                    "name": "Company B report",
                    "source": "stock_movements",
                    "company_id": company_b.id,
                    "date_start": fields.Date.today(),
                    "date_end": fields.Date.today(),
                }
            )
        )
        workbook_b.action_generate()

        workbook_model_a = self.env["mep.workbook"].with_user(user_a)
        self.assertEqual(
            workbook_model_a.search([("id", "=", workbook_a.id)]).ids, workbook_a.ids
        )
        self.assertFalse(workbook_model_a.search([("id", "=", workbook_b.id)]))
        with self.assertRaises(AccessError):
            workbook_model_a.with_context(allowed_company_ids=[company_a.id]).create(
                {
                    "name": "Forbidden Company B report",
                    "source": "stock_movements",
                    "company_id": company_b.id,
                    "date_start": fields.Date.today(),
                    "date_end": fields.Date.today(),
                }
            )
        self.assertTrue(
            self.env["ir.binary"]
            .with_user(user_a)
            ._find_record(
                res_model="mep.workbook", res_id=workbook_a.id, field="file_data"
            )
        )
        assert_denied(lambda: workbook_b.with_user(user_a).read(["name", "file_data"]))
        assert_denied(
            lambda: (
                self.env["ir.binary"]
                .with_user(user_a)
                ._find_record(
                    res_model="mep.workbook", res_id=workbook_b.id, field="file_data"
                )
            )
        )

        attachment = (
            self.env["ir.attachment"]
            .sudo()
            .search(
                [
                    ("res_model", "=", "mep.workbook"),
                    ("res_id", "=", workbook_b.id),
                    ("res_field", "=", "file_data"),
                ],
                limit=1,
            )
        )
        self.assertTrue(attachment)
        assert_denied(
            lambda: (
                self.env["ir.binary"]
                .with_user(user_a)
                ._find_record(
                    res_model="ir.attachment", res_id=attachment.id, field="raw"
                )
            )
        )
        self.assertTrue(
            self.env["ir.binary"]
            .with_user(multi_company_admin)
            ._find_record(
                res_model="mep.workbook", res_id=workbook_b.id, field="file_data"
            )
        )
        self.assertFalse(
            self.env["mep.workbook"]
            .with_user(multi_company_admin)
            .with_context(allowed_company_ids=[company_a.id])
            .search([("id", "=", workbook_b.id)])
        )
        self.assertTrue(
            self.env["ir.binary"]
            .with_user(user_b)
            ._find_record(res_model="ir.attachment", res_id=attachment.id, field="raw")
        )
        assert_denied(
            lambda: (
                self.env["ir.binary"]
                .with_user(employee)
                ._find_record(
                    res_model="mep.workbook", res_id=workbook_a.id, field="file_data"
                )
            )
        )
        assert_denied(
            lambda: (
                self.env["ir.binary"]
                .with_user(employee)
                ._find_record(
                    res_model="ir.attachment", res_id=attachment.id, field="raw"
                )
            )
        )
        with self.assertRaises(AccessError):
            workbook_b.with_user(user_a).with_context(
                allowed_company_ids=[company_b.id]
            ).read(["name"])

        from openpyxl import load_workbook

        generated = load_workbook(
            io.BytesIO(base64.b64decode(workbook_a.file_data)), data_only=False
        )
        self.assertEqual(generated.active["A1"].data_type, "s")
        self.assertTrue(generated.active["A1"].value.startswith("'="))

    def test_preview_as_real_roles(self):
        recipient = self.env["res.partner"].create(
            dict(name="Test", email="preview@example.test")
        )
        for role in ("Admin", "CommercialManager"):
            user = (
                self.env["res.users"]
                .with_context(no_reset_password=True)
                .create(
                    dict(
                        name=role,
                        login="preview_" + role,
                        groups_id=[
                            Command.set([self.env.ref("mep_core.group_" + role).id])
                        ],
                    )
                )
            )
            campaign = (
                self.env["mep.campaign"]
                .with_user(user)
                .create(
                    dict(
                        name=role,
                        partner_ids=[Command.link(recipient.id)],
                        body="Preview only",
                    )
                )
            )
            self.assertFalse(campaign.env.su)
            campaign.action_prepare()
            campaign.action_send_test()
            self.assertEqual(campaign.outbox_ids.provider_reference, "sandbox")
            with self.assertRaises(AccessError):
                self.env["mep.message.outbox"].with_user(user).create(
                    dict(
                        campaign_id=campaign.id,
                        partner_id=recipient.id,
                        recipient="bad",
                        body="bad",
                    )
                )
            with self.assertRaises(ValidationError):
                campaign.action_send_test()

    def test_deferred_preview_does_not_block_others(self):
        contacts = self.env["res.partner"].create(
            [dict(name="Missing"), dict(name="Ready", email="safe@example.test")]
        )
        jobs = self.env["mep.campaign"].create(
            [
                dict(
                    name=r.name,
                    trigger="scheduled",
                    run_at="2024-01-01",
                    body="Test only",
                    partner_ids=[Command.link(r.id)],
                )
                for r in contacts
            ]
        )
        jobs.action_prepare()
        self.assertEqual(jobs.process_scheduled_campaigns(), 1)
        self.assertTrue(jobs[0].retry_at)
        self.assertEqual(jobs[1].state, "done")
        self.assertEqual(jobs.process_scheduled_campaigns(), 0)
        self.assertEqual(len(jobs.outbox_ids), 1)
