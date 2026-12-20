"""Run once via odoo-bin shell on a fresh isolated database with mep_suite."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from datetime import datetime
import os

from odoo import api, Command
from odoo.exceptions import ValidationError
from psycopg2.errors import SerializationFailure, ExclusionViolation

if os.getenv("FIELDHUB_TEST_DISPOSABLE") != "1" or not env.cr.dbname.startswith(
    "fh_test_"
):
    raise RuntimeError("Only for a fresh test database")
if env["mep.period"].search_count([]):
    raise RuntimeError("Expected an empty payroll database")
groups = [
    env.ref("mep_core.group_Admin").id,
    env.ref("account.group_account_manager").id,
    env.ref("hr.group_hr_user").id,
]
approvers = (
    env["res.users"]
    .with_context(no_reset_password=True)
    .create(
        [
            dict(name=n, login=n, groups_id=[Command.set(groups)])
            for n in ("qa_approve_a", "qa_approve_b")
        ]
    )
)
worker = env["hr.employee"].create(dict(name="Race test", mep_hourly_rate=25))
project = env["project.project"].create(
    dict(name="Race project", company_id=env.company.id)
)
if not project.account_id:
    project._create_analytic_account()
site = env["mep.site"].create(
    dict(name="Race site", project_id=project.id, latitude=35.9, longitude=14.5)
)
env["hr.attendance"].create(
    dict(
        employee_id=worker.id,
        check_in=datetime(2025, 2, 3, 7),
        check_out=datetime(2025, 2, 3, 11),
        mep_site_id=site.id,
        mep_latitude=35.9,
        mep_longitude=14.5,
        mep_out_latitude=35.9,
        mep_out_longitude=14.5,
    )
)
journal = env["account.journal"].create(dict(name="Race", type="general", code="ZRC"))
expense, payable = env["account.account"].create(
    [
        dict(name=n, code=f"FH97{i}", account_type=n)
        for i, n in enumerate(("expense", "liability_current"))
    ]
)
env.user.write({"groups_id": [Command.link(groups[0])]})
periods = env["mep.period"].create(
    [
        dict(
            name=n,
            start="2025-02-01",
            end="2025-02-28",
            journal_id=journal.id,
            wage_expense_account_id=expense.id,
            salary_payable_account_id=payable.id,
        )
        for n in ("Batch A", "Batch B")
    ]
)
tasks = list(zip(approvers.ids, periods.ids))
env.cr.commit()
gate = Barrier(2)
registry = env.registry


def approve(pair):
    uid, batch = pair
    with registry.cursor() as cr:
        cr.execute("SET LOCAL lock_timeout='10s'")
        actor = api.Environment(cr, uid, {})
        period = actor["mep.period"].browse(batch)
        assert not actor.su and period.state == "draft"
        gate.wait(timeout=10)
        try:
            period.action_approve()
            cr.commit()
            return "posted"
        except (SerializationFailure, ExclusionViolation, ValidationError) as err:
            cr.rollback()
            return type(err).__name__


with ThreadPoolExecutor(max_workers=2) as pool:
    results = list(pool.map(approve, tasks))
env.cr.rollback()
env.invalidate_all()
print("Approval results", results)
assert results.count("posted") == 1
assert len(periods.payslip_ids) == 1 and periods.payslip_ids.net == 100
assert len(periods.move_id) == 1 and periods.move_id.state == "posted"
assert periods.payslip_ids.analytic_line_ids.amount == -100
print("PASS one payslip, one posted journal, one project expense")
