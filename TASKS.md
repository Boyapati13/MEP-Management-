# FieldHub 2.0 development tracker

## FieldHub 1.6.0 built-in workflows

- [x] Run CRM, quotations, purchase requests, supplier bill drafts and sales order to draft invoice in FieldHub SQLite with no external service.
- [x] Verify company isolation, CSV preview, Excel export, manual VAT, duplicate invoice prevention and browser access.
- [x] Verify pre-upgrade SQLite snapshot on a disposable database. Use the existing company registers for projects, tasks, employees, attendance and stock.
- [ ] Extend the current single-line drafts to support multiple products and formal accounting. Keep Talexio for payroll.

## Optional external engine tested locally

- [x] Commercial → Business ERP in the existing React application. One browser login with a scoped personal credential held by the FieldHub server.
- [x] Private Community 20 engine, PostgreSQL and Malta demo company. Verify active FieldHub company, mapped administrator, Odoo identity and allowed company. Reject client, wrong company, wrong actor and unassigned project.
- [x] Link a company project, repeat safely and create an ERP task. The company and FieldHub project ID form the unique key.
- [x] Create and reload a customer in Chromium, including a narrow viewport. Exercise customer CSV preview and confirmation and quotation Excel download through the API.
- [x] Opportunity to quotation, manager confirmation, draft invoice and duplicate rejection. Supplier RFQ creation. FieldHub warehouse and drawing regression checks.

## Implementation decisions

Keep one existing FieldHub shell. Use a private engine behind Express with a scoped action list. Keep the existing SQLite site data and separate PostgreSQL ERP records. Use a dedicated stack per organisation. Keep Talexio for payroll and spreadsheet exchange for now. The external engine is disabled by default.

## Pending before production

- [ ] Validate Compose on a Docker host, exercise backup and coordinated restore, add automated secret rotation and a real engine CI job. The local integration used native processes. No Docker daemon was available.
- [ ] Enrol company accounts and agree which database owns each register. Reconcile existing project, warehouse and employee IDs before enabling any data sync.
- [ ] Two-way project updates and task sync, stock movement reconciliation, payroll exchange validation and financial sign-off. The current link is one way and does not update the name or customer when repeated.
- [ ] Expand permission coverage beyond enrolled company administrators. Verify mobile installers, accessibility, translation, reporting beyond the 200-row window, and device-specific layouts.
- [ ] Finish the wider SaaS work including onboarding, entitlements, billing, SSO, assistant permissions, remaining ERP modules and security and licence review. No production approval is implied by these tests.

See [installation and API notes](erp/README.md) and [real service tests](tests/erp_integration.py).
