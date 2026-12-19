# SPDX-License-Identifier: LGPL-3.0-only
"""Explicit business registers. Never accept model or field names from callers."""

REGISTERS = {
    "warehouses": ("stock.warehouse", "name code partner_id"),
    "lots": ("stock.lot", "name product_id ref"),
    "reorder": (
        "stock.warehouse.orderpoint",
        "product_id location_id product_min_qty product_max_qty qty_to_order",
    ),
    "scrap": ("stock.move", "reference product_id quantity date state"),
    "landed": ("stock.landed.cost", "name date amount_total state"),
    "agreements": ("purchase.requisition", "name vendor_id date_start date_end state"),
    "boms": ("mrp.bom", "display_name code product_tmpl_id product_qty type"),
    "centres": ("mrp.workcenter", "name code time_efficiency"),
    "workorders": (
        "mrp.workorder",
        "name production_id workcenter_id date_start duration_expected state",
    ),
    "equipment": (
        "maintenance.equipment",
        "name serial_no category_id technician_user_id",
    ),
    "maintenance": (
        "maintenance.request",
        "name equipment_id schedule_date stage_id priority",
    ),
    "repairs": ("repair.order", "name product_id product_qty partner_id state"),
    "fleet": ("fleet.vehicle", "name license_plate model_id driver_id state_id"),
    "services": (
        "fleet.vehicle.log.services",
        "description vehicle_id date_from amount state",
    ),
    "departments": ("hr.department", "name manager_id parent_id"),
    "jobs": ("hr.job", "name department_id no_of_recruitment"),
    "applicants": ("hr.applicant", "partner_name job_id stage_id create_date"),
    "journals": ("account.journal", "name code type currency_id"),
    "entries": (
        "account.move",
        "name date journal_id ref state amount_total currency_id",
    ),
    "payments": ("account.payment", "name partner_id date amount currency_id state"),
    "creditnotes": (
        "account.move",
        "name partner_id invoice_date amount_total amount_residual currency_id state",
    ),
    "pos": ("pos.order", "name date_order partner_id amount_total state"),
    "sessions": ("pos.session", "name config_id start_at stop_at state"),
    "stores": ("pos.config", "name currency_id"),
    "websites": ("website", "name domain company_id"),
    "weborders": (
        "sale.order",
        "name website_id partner_id date_order state amount_total currency_id",
    ),
    "events": ("event.event", "name date_begin date_end seats_taken"),
    "campaigns": ("mailing.mailing", "subject mailing_type schedule_date state"),
    "surveys": ("survey.survey", "title survey_type active"),
}

DOMAINS = {
    "scrap": [("is_scrap", "=", True)],
    "entries": [("move_type", "=", "entry")],
    "creditnotes": [("move_type", "in", ["out_refund", "in_refund"])],
    "weborders": [("website_id", "!=", False)],
}


# Only expose optional modules actually installed in this registry.
def available(env):
    for key, (model, columns) in REGISTERS.items():
        if key in ("campaigns", "surveys") and (
            model not in env or "fieldhub_company_id" not in env[model]._fields
        ):
            continue
        if model in env and all(
            field in env[model]._fields for field in columns.split()
        ):
            yield key, (model, columns, DOMAINS.get(key, []))
