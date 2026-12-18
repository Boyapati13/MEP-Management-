"""Issue a short-lived personal credential in an offline administrator shell."""

import json
import os
from datetime import datetime, timedelta

login = os.environ["ERP_LOGIN"]
actor = env["res.users"].search([("login", "=", login)], limit=1)
company = int(os.environ["ERP_COMPANY_ID"])
if (
    not actor
    or actor.id == 1
    or not actor._is_internal()
    or company not in actor.company_ids.ids
):
    raise ValueError("Select an active internal account and a permitted company")
user = os.environ["FIELDHUB_USER_ID"].strip()
org = os.environ["FIELDHUB_COMPANY_ID"].strip()
if not user or not org:
    raise ValueError("Missing FieldHub identifiers")
key = (
    env["res.users.apikeys"]
    .with_user(actor)
    ._generate("fieldhub", "FieldHub " + user, datetime.utcnow() + timedelta(days=7))
)
env.cr.commit()
print(
    json.dumps(
        [dict(user=user, organisation=org, actor=actor.id, company=company, key=key)]
    )
)
