# SPDX-License-Identifier: LGPL-3.0-only
"""Copy reviewed product identities only. FieldHub remains the stock ledger."""

import hashlib

from odoo.exceptions import AccessError, ValidationError

UNITS = {
    "pc": "unit",
    "pcs": "unit",
    "ea": "unit",
    "each": "unit",
    "unit": "unit",
    "units": "unit",
    "m": "meter",
    "mm": "millimeter",
    "cm": "cm",
    "m2": "square_meter",
    "m²": "square_meter",
    "m3": "cubic_meter",
    "m³": "cubic_meter",
    "kg": "kgm",
    "g": "gram",
    "l": "litre",
    "ml": "milliliter",
}


def can_import(env):
    return (
        "fieldhub_item_key" in env["product.product"]._fields
        and env.user.has_group("stock.group_stock_manager")
        and env["product.product"].has_access("create")
    )


def catalogue(env, data):
    if not can_import(env) or data.get("confirmed") is not True:
        raise AccessError("Warehouse manager confirmation required")
    items = data.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 100:
        raise ValidationError("Select 1–100 products")
    products = env["product.product"].with_context(active_test=False)
    created = 0
    for item in items:
        if not isinstance(item, dict) or not all(
            isinstance(item.get(k), str) and 0 < len(item[k].strip()) <= 160
            for k in ("id", "sku", "material", "unit")
        ):
            raise ValidationError("Invalid warehouse product")
        sku, name = item["sku"].strip(), item["material"].strip()
        unit = UNITS.get(item["unit"].strip().lower())
        if not unit:
            raise ValidationError("Unsupported unit")
        uom = env.ref("uom.product_uom_" + unit)
        key = hashlib.sha256(f"{env.company.id}:{item['id']}".encode()).hexdigest()
        existing = products.search(
            [
                ("company_id", "in", [False, env.company.id]),
                "|",
                ("fieldhub_item_key", "=", key),
                (
                    "default_code",
                    "=ilike",
                    sku.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_"),
                ),
            ],
            limit=2,
        )
        if existing:
            if (
                len(existing) != 1
                or existing.fieldhub_item_key != key
                or existing.company_id != env.company
                or existing.default_code != sku
                or existing.name != name
                or existing.uom_id != uom
                or not existing.is_storable
                or not existing.active
            ):
                raise ValidationError("Resolve product conflict before import")
            continue
        products.create(
            {
                "fieldhub_item_key": key,
                "default_code": sku,
                "company_id": env.company.id,
                "name": name,
                "type": "consu",
                "is_storable": True,
                "uom_id": uom.id,
                "list_price": 0,
            }
        )
        created += 1
    return {"created": created, "unchanged": len(items) - created}
