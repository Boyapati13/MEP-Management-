"""Run in the Odoo shell only against a disposable FieldHub Operations database."""

import secrets

from odoo import Command
from odoo.addons.orbit_bridge.controllers import linked, review_order, scope
from odoo.addons.orbit_bridge.warehouse import catalogue
from odoo.exceptions import AccessError


def denied(fn):
    try:
        fn()
    except AccessError:
        return
    raise AssertionError("Operation was not denied")


def check(root):
    primary = root.ref("base.main_company")
    other = root["res.company"].create({"name": "Second " + secrets.token_hex(4)})
    manager = root.ref("base.user_admin")
    manager.write({"company_ids": [Command.link(other.id)]})
    first = root(
        user=manager.id, su=False, context={"allowed_company_ids": [primary.id]}
    )
    second = root(
        user=manager.id, su=False, context={"allowed_company_ids": [other.id]}
    )
    assert first.company == primary and second.company == other and not first.su
    for model, values in [
        ("maintenance.equipment", {"name": "Site tester", "company_id": other.id}),
        ("hr.department", {"name": "Service", "company_id": other.id}),
        ("survey.survey", {"title": "Feedback", "fieldhub_company_id": other.id}),
    ]:
        record = second[model].create(values)
        assert linked(second, model, record.id) == record
        assert not first[model].search(scope(first, model) + [("id", "=", record.id)])
        denied(lambda model=model, record=record: linked(first, model, record.id))
    user = (
        root["res.users"]
        .with_context(no_reset_password=True)
        .create(
            {
                "name": "Test operator",
                "login": secrets.token_hex(6) + "@example.invalid",
                "company_id": primary.id,
                "company_ids": [Command.set([primary.id])],
                "group_ids": [Command.set([root.ref("base.group_user").id])],
            }
        )
    )
    limited = root(
        user=user.id, su=False, context={"allowed_company_ids": [primary.id]}
    )
    for register in ("orders", "manufacturing"):
        denied(
            lambda register=register: review_order(
                limited, {"register": register}, False
            )
        )
    denied(lambda: catalogue(limited, {"confirmed": True}))
    print("PASS two-company record isolation and restricted manager actions")


try:
    check(env)  # noqa: F821 - provided by the Odoo shell
finally:
    env.cr.rollback()  # noqa: F821
