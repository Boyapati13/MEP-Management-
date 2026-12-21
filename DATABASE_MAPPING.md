# Authoritative records

At 707de91, custom_addons/mep_suite/workspace.py defines the explicit model and field allowlist. See [register mapping](FIELDHUB_ODOO_PARITY_MATRIX.md). Project and task references use project.project and project.task IDs. Site data links through project_id. Documents use mep.document. The standard attachment store and document binary fields both require backup.

Inventory uses internal stock.quant rows with product, location, UoM, on-hand and reserved quantities. No stock adjustment or cost posting is exposed in this screen. Purchase orders belong to purchase.order. Accounting remains account.move. Payroll batches are mep.period, with mep.payslip for individual slips. The UI does not calculate financial totals.

The offline importer maps users, projects, project_memberships, documents, boq_items and dailylogs. Stock, historical payroll, journal and other populated tables still require mapping and reconciliation.
