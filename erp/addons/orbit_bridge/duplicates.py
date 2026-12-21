# SPDX-License-Identifier: LGPL-3.0-only
"""Atomic company-scoped protection for FieldHub submissions."""

import hashlib
import json

from odoo import fields, models
from odoo.exceptions import ValidationError


class DuplicateEntry(ValidationError):
    """Stable error type for the FieldHub API."""


class CreationKey(models.Model):
    _name = "fieldhub.creation.key"
    _description = "Private FieldHub creation identities"
    _log_access = False
    _rec_name = "digest"

    digest = fields.Char(required=True)
    _sql_constraints = [
        ("unique_digest", "UNIQUE(digest)", "Duplicate FieldHub entry"),
    ]


def clean(value):
    return " ".join(str(value or "").casefold().split())


def reserve(env, action, data):
    """Only business fields participate. A failed ORM operation rolls back the claim."""
    name = clean(data.get("name"))
    email = clean(data.get("email"))
    ref = clean(data.get("reference"))
    today = fields.Date.today().isoformat()

    def relation(key):
        return int(data[key]) if data.get(key) else 0

    def amount(key):
        return float(data[key]) or 0

    if action == "contract_file":
        identity = [ref]
    elif action == "workspace_submission":
        identity = [env.uid, ref]
    elif action in ("customers", "vendors"):
        identity = [email] if email else [name, clean(data.get("phone"))]
    elif action == "products":
        identity = [clean(data.get("kind")), name]
    elif action in ("orders", "quotes", "invoices", "bills"):
        identity = [relation("partner")]
        if ref:
            identity += ["reference", ref]
        else:
            identity += [
                "draft",
                today,
                relation("product"),
                amount("qty"),
                amount("price"),
                relation("lead") if action == "quotes" else 0,
            ]
    elif action == "manufacturing":
        identity = (
            ["batch", ref]
            if ref
            else [today, relation("bom"), relation("product"), amount("qty")]
        )
    elif action in ("boms", "centres", "equipment"):
        identity = [
            clean(data.get("serial" if action == "equipment" else "code")) or name
        ]
    elif action in ("departments", "jobs", "surveys", "maintenance", "pipeline"):
        identity = [name]
        parent = {
            "jobs": "department",
            "maintenance": "equipment",
            "pipeline": "partner",
        }.get(action)
        if parent:
            identity.append(relation(parent))
        if action in ("maintenance", "pipeline", "surveys"):
            identity += [today, ref]
    else:
        return
    digest = hashlib.sha256(
        json.dumps([env.company.id, action, identity]).encode()
    ).hexdigest()
    # No business data or user ACLs on this private table. The unique constraint
    # covers concurrent requests, including different FieldHub operators.
    env.cr.execute(
        "INSERT INTO fieldhub_creation_key (digest) VALUES (%s) ON CONFLICT (digest) DO NOTHING RETURNING id",
        [digest],
    )
    if not env.cr.fetchone():
        raise DuplicateEntry("Duplicate FieldHub entry")
