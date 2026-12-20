"""Feed to odoo-bin shell on a disposable test DB before and after each real worker start."""

import os
from datetime import timedelta
from odoo import fields, Command

if os.getenv("FIELDHUB_TEST_DISPOSABLE") != "1" or not env.cr.dbname.startswith(
    ("workbook", "fh_test_")
):
    raise RuntimeError("Requires an isolated test database")
stage = os.environ["SCHEDULER_STAGE"]
cron = env.ref("mep_business_apps.cron_scheduled_campaigns")
prefix = "Scheduler QA " + os.environ["SCHEDULER_RUN"]
model = env["mep.campaign"]
now = fields.Datetime.now()
if stage == "seed":
    user = (
        env["res.users"]
        .with_context(no_reset_password=True)
        .create(
            dict(
                name=prefix,
                login=prefix,
                groups_id=[
                    Command.set([env.ref("mep_core.group_CommercialManager").id])
                ],
            )
        )
    )
    for suffix in ("missing", "due", "future"):
        contact = env["res.partner"].create(
            dict(
                name=prefix + suffix,
                email=False if suffix == "missing" else "test@example.test",
            )
        )
        model.with_user(user).create(
            dict(
                name=prefix + suffix,
                trigger="scheduled",
                run_at=now + timedelta(days=1 if suffix == "future" else -1),
                partner_ids=[Command.link(contact.id)],
                body="Offline sandbox",
            )
        ).action_prepare()
else:
    missing, due, future = [
        model.search([("name", "=", prefix + k)]) for k in ("missing", "due", "future")
    ]
    assert future.state == "ready" and not future.outbox_ids
    assert (
        due.state == "done"
        and len(due.outbox_ids) == 1
        and due.outbox_ids.provider_reference == "sandbox"
    )
    if stage == "restart":
        assert (
            missing.state == "ready"
            and missing.attempts == 1
            and not missing.outbox_ids
        )
        missing.partner_ids.email = "corrected@example.test"
        env.cr.execute(
            "UPDATE mep_campaign SET retry_at=%s WHERE id=%s",
            [now - timedelta(minutes=1), missing.id],
        )
    else:
        assert (
            stage == "verify"
            and missing.state == "done"
            and len(missing.outbox_ids) == 1
        )
if stage != "verify":
    cron.write({"nextcall": now - timedelta(minutes=1), "active": True})
    env.cr.commit()
print("PASS scheduler " + stage)
