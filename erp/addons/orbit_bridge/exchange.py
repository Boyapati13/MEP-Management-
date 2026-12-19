# SPDX-License-Identifier: LGPL-3.0-only
import base64
import csv
import hashlib
import io
import re
from openpyxl import Workbook
from odoo.exceptions import ValidationError
from .duplicates import reserve


def contact_import(env, data):
    raw = data.get("csv", "")
    if not isinstance(raw, str) or not raw or len(raw) > 12000:
        raise ValidationError("Invalid CSV length")
    rows = csv.reader(io.StringIO(raw.lstrip("\ufeff")), strict=True)
    if [v.lower().strip() for v in next(rows)] != ["name", "email", "phone"]:
        raise ValidationError("Expected name, email, phone")
    contacts = []
    seen = set()
    for row in rows:
        if not row:
            continue
        if len(row) != 3 or max(map(len, row)) > 160:
            raise ValidationError("Invalid columns")
        name, email, phone = (v.strip() for v in row)
        email = email.lower()
        if (
            not name
            or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)
            or email in seen
        ):
            raise ValidationError("Check names and email addresses")
        seen.add(email)
        contacts.append(
            dict(
                name=name,
                email=email,
                phone=phone,
                customer_rank=1,
                company_id=env.company.id,
                is_company=True,
            )
        )
    if not 1 <= len(contacts) <= 100:
        raise ValidationError("Import 1 to 100 rows")
    partners = env["res.partner"].with_context(active_test=False)
    if partners.search_count([("email_normalized", "in", list(seen))]):
        raise ValidationError("Email already in use")
    token = hashlib.sha256(f"{env.uid}:{env.company.id}:{raw}".encode()).hexdigest()
    if data.get("confirm") is None:
        return {"preview": contacts, "token": token}
    if token != data["confirm"]:
        raise ValidationError("Preview changed")
    for row in contacts:
        reserve(env, "customers", row)
    return {"created": len(partners.create(contacts))}


def excel(rows, columns):
    book = Workbook(write_only=True)
    sheet = book.create_sheet("Register")
    sheet.append(columns)
    for record in rows:
        values = []
        for key in columns:
            value = record.get(key)
            if isinstance(value, (list, tuple)):
                value = value[1] if len(value) == 2 else ""
            if value is False:
                value = None
            if isinstance(value, str) and value.lstrip().startswith(
                ("=", "+", "-", "@")
            ):
                value = "'" + value
            values.append(value)
        sheet.append(values)
    out = io.BytesIO()
    book.save(out)
    return {"file": base64.b64encode(out.getvalue()).decode()}
