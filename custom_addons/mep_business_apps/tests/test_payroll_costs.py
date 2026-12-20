import base64
import io
from datetime import datetime
import openpyxl
from odoo import Command
from odoo.exceptions import ValidationError, AccessError, UserError
from odoo.tests import TransactionCase, tagged


@tagged("post_install", "-at_install")
class TestPayrollCost(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        env = cls.env
        env.user.write(
            dict(groups_id=[Command.link(env.ref("mep_core.group_Admin").id)])
        )
        cls.worker = env["hr.employee"].create(
            dict(
                name="Installer QA",
                mep_hourly_rate=100,
                mep_employer_rate=10,
                mep_tds_rate=15,
            )
        )
        cls.projects = env["project.project"].create(
            [dict(name=n, company_id=env.company.id) for n in ("A", "B")]
        )
        cls.projects.filtered(lambda p: not p.account_id)._create_analytic_account()
        cls.sites = env["mep.site"].create(
            [
                dict(
                    project_id=p.id,
                    name=p.name,
                    latitude=35.9,
                    longitude=14.5,
                    radius=100,
                )
                for p in cls.projects
            ]
        )
        cls.accts = env["account.account"].create(
            [
                dict(
                    code=f"FH991{i}",
                    name=n,
                    account_type="liability_current" if i else "expense",
                )
                for i, n in enumerate(["Wage", "Statutory", "Payable"])
            ]
        )
        cls.journal = env["account.journal"].create(
            dict(name="Labour QA", type="general", code="QALAB")
        )
        cls.values = dict(
            name="QA month",
            start="2025-02-01",
            end="2025-02-28",
            journal_id=cls.journal.id,
            wage_expense_account_id=cls.accts[0].id,
            tds_liability_account_id=cls.accts[1].id,
            employer_liability_account_id=cls.accts[1].id,
            salary_payable_account_id=cls.accts[2].id,
        )
        cls.period = env["mep.period"].create(cls.values)

    def punch(self, site, day, start, end, out=True):
        row = self.env["hr.attendance"].create(
            dict(
                employee_id=self.worker.id,
                check_in=datetime(2025, 2, day, start),
                mep_site_id=site.id,
                mep_latitude=35.9,
                mep_longitude=14.5,
            )
        )
        vals = dict(check_out=datetime(2025, 2, day, end))
        if out:
            vals.update(mep_out_latitude=35.9, mep_out_longitude=14.5)
        row.write(vals)
        return row

    def test_reconcile(self):
        self.punch(self.sites[0], 3, 6, 12)
        self.punch(self.sites[1], 4, 7, 11)
        self.period.project_id = self.projects[0]
        self.period.action_approve()
        slip = self.period.payslip_ids
        self.assertEqual(
            (slip.gross, slip.net, slip.employer_contribution), (1000, 850, 100)
        )
        lines = self.period.move_id.line_ids
        self.assertEqual(
            [
                sum(lines.filtered(lambda l: l.account_id == a).mapped("balance"))
                for a in self.accts
            ],
            [1100, -250, -850],
        )
        self.assertEqual(sorted(slip.analytic_line_ids.mapped("amount")), [-660, -440])
        self.assertEqual(len(lines.analytic_line_ids), 2)
        report = self.env["mep.workbook"].create(
            dict(
                name="Profit",
                source="project_profitability",
                date_start=self.period.start,
                date_end=self.period.end,
                project_id=self.projects[0].id,
            )
        )
        report.action_generate()
        sheet = openpyxl.load_workbook(
            io.BytesIO(base64.b64decode(report.file_data))
        ).active
        self.assertEqual(sheet["D3"].value, -660)
        for changes in (
            {},
            {"project_id": self.projects[1].id},
            {"start": "2025-02-03", "end": "2025-03-01"},
        ):
            second = self.env["mep.period"].create(dict(self.values, **changes))
            with self.assertRaises(ValidationError), self.env.cr.savepoint():
                second.action_approve()
            self.assertFalse(second.move_id)
        self.assertEqual(len(slip.attendance_ids), 2)

    def test_two_point_shift_and_daily_ot(self):
        row = self.punch(self.sites[0], 3, 6, 11, False)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self.period.action_approve()
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            row.write(
                dict(
                    check_out=row.check_out, mep_out_latitude=37, mep_out_longitude=14.5
                )
            )
        row.write(
            dict(check_out=row.check_out, mep_out_latitude=35.9, mep_out_longitude=14.5)
        )
        self.punch(self.sites[1], 3, 13, 18)
        self.period.action_approve()
        self.assertEqual(self.period.payslip_ids.overtime_hours, 2)
        self.assertEqual(self.period.payslip_ids.gross, 1100)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            row.unlink()

    def test_posting_rollback(self):
        self.punch(self.sites[0], 3, 7, 11)
        self.period.employer_liability_account_id = False
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self.period.action_approve()
        self.assertFalse(self.period.payslip_ids)
        self.assertFalse(self.period.move_id)

    def test_payment_ownership_and_stable_reference(self):
        self.punch(self.sites[0], 3, 7, 11)
        bank = self.env["res.partner.bank"].create(
            dict(
                partner_id=self.worker.work_contact_id.id,
                acc_number="BE68539007547034",
                allow_out_payment=True,
            )
        )
        self.worker.mep_bank_account_id = bank
        with self.assertRaises(UserError):
            self.period.action_export_bank_csv()
        self.period.action_approve()
        data = self.period._bank_csv()
        self.assertIn(b"340.00", data)
        self.assertEqual(self.period._bank_csv(), data)
        self.assertIn(b"PAY-", data)
        self.worker.mep_bank_account_id = self.env["res.partner.bank"].create(
            dict(
                partner_id=self.env.company.partner_id.id,
                acc_number="GB82WEST12345698765432",
                allow_out_payment=True,
            )
        )
        with self.assertRaises(UserError):
            self.period.action_export_bank_csv()
        self.worker.mep_bank_account_id = False
        with self.assertRaises(UserError):
            self.period.action_export_bank_csv()

    def test_invalid_bank_blocks_whole_export(self):
        self.punch(self.sites[0], 3, 7, 11)
        self.worker.mep_bank_account_id = self.env["res.partner.bank"].create(
            dict(
                partner_id=self.worker.work_contact_id.id,
                acc_number="12345",
                allow_out_payment=True,
            )
        )
        self.period.action_approve()
        with self.assertRaisesRegex(UserError, "Installer QA"):
            self.period.action_export_bank_csv()

    def test_payroll_requires_posting_rights(self):
        admin = (
            self.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                dict(
                    name="Payroll reader",
                    login="pay-unauth",
                    groups_id=[Command.set([self.env.ref("mep_core.group_Admin").id])],
                )
            )
        )
        with self.assertRaises(AccessError):
            self.period.with_user(admin).action_approve()
        self.assertFalse(self.period.move_id)

    def test_paid_and_unpaid_leave_frozen(self):
        self.punch(self.sites[0], 3, 7, 11)
        leaves = self.env["hr.leave"]
        for day, unpaid in [(4, False), (5, True)]:
            kind = self.env["hr.leave.type"].create(
                dict(
                    name="QA leave",
                    unpaid=unpaid,
                    requires_allocation="no",
                    leave_validation_type="no_validation",
                )
            )
            value = datetime(2025, 2, day).date()
            leaves |= leaves.create(
                dict(
                    employee_id=self.worker.id,
                    holiday_status_id=kind.id,
                    request_date_from=value,
                    request_date_to=value,
                )
            )
        self.assertEqual(leaves.mapped("state"), ["validate", "validate"])
        self.worker.write(dict(mep_pay_structure="monthly", mep_monthly_salary=1600))
        calendar = self.worker.resource_calendar_id
        scheduled = calendar.get_work_hours_count(
            datetime(2025, 2, 1), datetime(2025, 3, 1)
        )
        self.period.action_approve()
        slip = self.period.payslip_ids
        self.assertEqual(slip.paid_leave_hours, leaves[0].number_of_hours)
        self.assertEqual(
            slip.base_pay,
            self.period.currency_id.round(
                1600 * (1 - leaves[1].number_of_hours / scheduled)
            ),
        )
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            leaves[0].action_refuse()

    def test_consecutive_periods_post_independently(self):
        self.punch(self.sites[0], 3, 7, 11)
        self.period.action_approve()
        self.env["hr.attendance"].create(
            dict(
                employee_id=self.worker.id,
                mep_site_id=self.sites[0].id,
                check_in=datetime(2025, 3, 3, 7),
                check_out=datetime(2025, 3, 3, 11),
                mep_latitude=35.9,
                mep_longitude=14.5,
                mep_out_latitude=35.9,
                mep_out_longitude=14.5,
            )
        )
        march = self.period.copy(dict(name="March", start="2025-03-01", end="2025-03-31"))
        march.action_approve()
        self.assertEqual(march.move_id.state, "posted")
        self.assertNotEqual(march.move_id, self.period.move_id)
        self.assertEqual(march.payslip_ids.net, 340)
        self.assertEqual(march.payslip_ids.date_start, march.start)
        self.assertEqual(march.payslip_ids.company_id, self.env.company)
