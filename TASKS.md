# FieldHub ERP 2.0.0 candidate

Baseline 0a73037. Release blocked. Do not publish, migrate customer data or treat the launcher as an installer.

## Runtime decisions
- Production runs Odoo 18 with PostgreSQL 16. The 1.x Node entry point fails before loading SQLite. The archived compatibility fixture is for disposable CI databases only.
- Browser, desktop and Android open the same Odoo workspace. Android uses the external HTTPS browser so remote pages never receive a Capacitor bridge. This does not establish REST or native capability parity.
- Project order links use native project_id with a compatibility alias. Conflicting old IDs halt migration. Standard purchase approval permissions remain mandatory. Project approval also requires CommercialManager or Admin at the configured company threshold. ProjectManager can approve below it. Configure two-step validation and assign native purchasing permissions.
- Internal inventory transfers do not generate costs. Enable analytic costs on the consumption operation and configure the project account. Reconcile stocked purchase invoices separately until double counting has been ruled out.

## Verified on isolated Linux
- 208 modules installed on PostgreSQL 16.2. Upgrade suite passed 28 tests including live HTTP navigation for 11 roles. Earlier clean installation passed 27 tests including order approval, warehouse receipt, internal transfer, site consumption and return.
- XML-RPC six-table fixture replay returned the original batch. PostgreSQL custom dump restore matched all 944 table counts and the copied filestore. This run preceded the final purchasing changes.
- Four offline migration guard tests, client build, retired entry point, TypeScript and legacy fixture build passed.

## Release blockers
- [ ] Complete mappings for inventory, employees, financial records and other populated legacy tables. Validate field-level reconciliation and recovery with a representative offline snapshot. Legacy users remain inactive until reviewed.
- [x] Install the 1.x baseline, reject conflicting purchase links and verify preserved sales and purchasing links after reconciliation.
- [ ] Complete material request routing, cost attribution, financial reconciliation, signatures, document storage, AI, payroll jurisdiction checks, scheduled jobs and all 11 role dashboards. Run one continuous lifecycle test.
- [ ] Complete native Android parity and test real phones. Verify browser accessibility, white-label assets, session behavior and company isolation.
- [ ] Assemble and sign offline runtime payload, validate PostgreSQL setup, service permissions, automatic migration, QWeb headers/footers, scheduled backup, restore and rollback on clean Windows. Scripts currently require staged dependencies.
- [ ] Verify Docker from scratch. Review dependencies, installer licences, secrets and deployment hardening before release.
- [ ] Retire the archived 1.x fixture and obsolete scripts only after parity. Retain historical test evidence.

## Historical 1.x work below (superseded)

# FieldHub 2.0 development tracker

## FieldHub 1.6.0 built-in workflows

- [x] Run CRM, quotations, purchase requests, supplier bill drafts and sales order to draft invoice in FieldHub SQLite with no external service.
- [x] Verify company isolation, CSV preview, Excel export, manual VAT, duplicate invoice prevention and browser access.
- [x] Verify pre-upgrade SQLite snapshot on a disposable database. Use the existing company registers for projects, tasks, employees, attendance and stock.
- [ ] Extend the current single-line drafts to support multiple products and formal accounting.

## Optional external engine tested locally

- [x] Commercial → Business ERP in the existing React application. One browser login with a scoped personal credential held by the FieldHub server.
- [x] Private Community 18 engine, PostgreSQL and Malta demo company. Verify active FieldHub company, mapped administrator, Odoo identity and allowed company. Reject client, wrong company, wrong actor and unassigned project.
- [x] Link a company project, repeat safely and view FieldHub tasks. The company and FieldHub project ID form the unique key.
- [x] Create and reload a customer in Chromium, including a narrow viewport. Exercise customer CSV preview and confirmation and quotation Excel download through the API.
- [x] Opportunity to quotation, manager confirmation, draft invoice and duplicate rejection. Supplier RFQ creation. FieldHub warehouse and drawing regression checks.

## Implementation decisions

Keep one existing FieldHub shell. Use a private engine behind Express with a scoped action list. Keep the existing SQLite site data and separate PostgreSQL ERP records. Use a dedicated stack per organisation. The external engine is disabled by default.

## Pending before production

- [ ] Validate Compose on a Docker host, exercise backup and coordinated restore, add automated secret rotation and a real engine CI job. The local integration used native processes. No Docker daemon was available.
- [ ] Enrol company accounts and agree which database owns each register. Reconcile existing project, warehouse and employee IDs before enabling any data sync.
- [ ] Two-way project updates and task sync, stock movement reconciliation, payroll exchange validation and financial sign-off. The current link is one way and does not update the name or customer when repeated.
- [ ] Expand permission coverage beyond enrolled company administrators. Verify mobile installers, accessibility, translation, reporting beyond the 200-row window, and device-specific layouts.
- [ ] Finish the wider SaaS work including onboarding, entitlements, billing, SSO, assistant permissions, remaining ERP modules and security and licence review. No production approval is implied by these tests.

See [installation and API notes](erp/README.md) and [real service tests](tests/erp_integration.py).

## Native finance, manufacturing and payroll development

- [x] Company administrators can post native EUR invoices and bills, record partial or final payments, inspect double-entry lines and export a trial balance.
- [x] Complete a batch from multiple component quantities, protect reservations, update weighted material cost and create the warehouse and financial entries in one SQLite transaction.
- [x] Preview monthly pay from hours, rates and manual adjustments, require a matching review before posting, prevent duplicate worker-month postings and export an employee breakdown.
- [x] Run build, typecheck, FieldHub regression tests, native API tests and Chromium checks using disposable records.
- [ ] Accounting still needs opening balances, corrections and credit notes, configurable chart, bank reconciliation, statutory reporting, tax review, period locks and multi-currency accounting.
- [ ] Manufacturing still needs reusable bills of materials, work centres, routing, scheduling, labour and overhead costing, scrap, lot tracking and work in progress.
- [ ] Payroll still needs jurisdiction-specific statutory validation, correction runs, filings, payment controls and independent review.
- [ ] Complete segregation of duties, restore testing and production approval. Existing ERP documents and warehouse movements are not back-posted. The journal includes only transactions recorded through the new controls.

## Warehouse to project inventory

- [x] Warehouse → Stock → Assign to project starts an order with the selected SKU. Choose a job, delivery location and receiving employee. Verify quantities and submit to get a WH-year-sequence number.
- [x] Warehouse acceptance reserves available units. Only quantities signed for by the assigned employee move into the selected project. Partial deliveries retain the same order number and separate receipt IDs.
- [x] Record each issue and project receipt atomically. Match the project SKU, material and unit, preserve existing bin locations and average the cost. Block ambiguous SKUs and currency mismatches. No automatic currency conversion.
- [x] Test partial receipts, rollback, duplicate rejection and a browser assignment. Existing historical receipts are not replayed. Reconcile past physical counts before considering historical imports.

## Project returns to the main warehouse

- [x] Inventory → Return to warehouse lets the project team choose a signed delivery, quantity and reason. A numbered RTN record and outbound movement remove that amount from site stock. The separate Return to site action continues to receive unused materials back from field crews.
- [x] Warehouse → Returns lists transfers in transit. Confirm physical receipt to credit the main warehouse and reduce the originating job cost. Cancel only after confirming the goods are back on site. Cancellation restores site stock.
- [x] Check access, match quantities to the original receipt and available stock, reject repeat submissions and test both directions in Chromium. Each dispatch covers one item from one receipt. A receipt can be returned in multiple parts.
- [ ] Reconcile historical or manually imported stock without paired warehouse and site movement IDs before enabling returns for those records. No historical balances have been changed.

## Community 18 integration · 18 December 2026

- [x] Pin upstream 3c13df3f, install the Operations extension with the existing bridge in a disposable PostgreSQL database and verify the Malta chart and EUR. Exercise the explicit ORM upgrade. Inventory 658 Community add-ons and 16 core directories. Test installation contains 216 Community modules, base and two FieldHub extensions.
- [x] Expose 29 more scoped registers for a total of 47. Validate their presence through the API and browser. New order reviews use manager checks, a digest of current order details and explicit confirmation.
- [x] Exercise warehouse product preview, rollback, repeat protection, unchanged balances, equipment and maintenance, departments, recruitment positions, employees, timesheets, surveys, work centres, recipes, manufacturing and purchase confirmations. Test stale and duplicate rejection. Verify two-company isolation on equipment, surveys and departments, and restricted user denial on manager actions.
- [x] TypeScript checks, production build, Chromium checks in both modes and panel/warehouse regressions passed locally. Tests ran against native processes. No laptop or hosted deployment.
- [ ] Continue transactional POS, web publishing and checkout, campaign delivery, accounting settlement and reconciliation, manufacturing completion and stock valuation. Build and verify the migration and reconciliation of existing company data before changing modes. No automatic two-way employee, payroll or stock posting.
- [ ] Validate Compose, coordinated restore, upgrades from a real existing tenant copy, non-admin workflows, the signed Windows package and mobile clients. Review other add-ons by business need and country. Do not enable test fixtures or incompatible localisations indiscriminately.

## Duplicate prevention review · 19 December 2026

- [x] Add company-scoped ERP write protection, including normalized identities and a unique reservation inside the business transaction. Test concurrent submissions and restart protection in both modes.
- [x] Block conflicting project codes, repeated manual task creation with matching assignment and schedule, project employee numbers, account relinking, stock SKUs, PO numbers and overlapping payroll dates. Store payroll locks and job costs atomically.
- [x] Reject repeated material-request conversions before changing project costs. Share the receipt stock update between purchase orders and requests. Check partial receipts across screens, case-insensitive references, stock conflicts and partial crew returns. Check role permissions and rollback on invalid movements.
- [x] Run production build, TypeScript, migration (87), workforce (84), control tower (48), project master (68), lifecycle (66), panel and stock, BOQ generation, native ERP and Community ERP browser and API tests with disposable records.
- [ ] Reconcile historical records with an authorised company backup before any merge or removal of business data. The migration keeps every old row. External ERP and project books still have separate transaction histories. Unreferenced business entries are harder to distinguish across dates.
- [ ] Verify cloud service availability, complete CI and production restore rehearsal, validate the Windows and mobile packages, and approve a staged rollout. The hosted readiness endpoint returned 404 during this check. Do not equate development test results with production certification.

## FieldHub 1.6.1 shared dashboard and operational records

- [x] Use the existing FieldHub session and dashboard for administrator company totals, register navigation and return to project work. Retain the sales analysis inside Pipeline and built-in postings under Accounting and payroll.
- [x] Read projects, tasks, employees, attendance, time, leave, warehouse balances, transfers, project stock, project orders and project bills from FieldHub in both modes. Keep accessible engine counterparts read-only and outside combined search and totals.
- [x] Test native and Community 18 in Chromium on disposable databases. Verify project links, time entry and duplicate rejection, company scope, Excel, catalogue imports, warehouse issue and return.
- [ ] Reconcile historical commercial records and supplier documents before switching engines. FieldHub project orders and bills have no automatic link to supplier RFQs or vendor bills. No historic data was migrated.
- [ ] Validate the production volume, backup and backend health before relying on live business data.

## 1.6.2 consolidation candidate

New business modules are on hold. FieldHub provides the interface and session. The private Community engine remains optional.

- [x] Use FieldHub task and package IDs for allocations and crew issues. Link an unambiguous workday to attendance and reject inconsistent references.
- [x] Compare active transfer orders, signed receipt quantities and warehouse and project postings. Rebuild only derived reservations. Block ambiguous evidence. Keep cancelled dispatch reversals separate from crew returns.
- [x] Test one request, commercial review and project order flow in Chromium in native and connected modes. Carry net order value into stock at receipt and cap linked quantity-based supplier approvals by receipts. Display crew usage separately from forecast costs.
- [x] Exercise packaged SQLite backup, corruption rejection, session invalidation and recovery on disposable files.
- [x] Compile and start the native x64 executable on a Windows runner with its own runtime and a disposable database. Exercise task selection in browser time entry in both configurations and verify the average value of crew returns after later price changes.
- [ ] Verify upgrade on a copy of the specific company database and test its external file recovery. No automatic migration between databases.
- [ ] Resolve remaining independent business identities, historic duplicate and unlinked supplier records, non-project RFQs and order approvals, native ledger and external posting paths. Historical warehouse balances and externally posted documents need reconciliation with the company source. Do not infer identity by name alone.
- [ ] Test recovery of actual company backups, including external PostgreSQL and attachments, with access to the environment. The hosted backend remains offline following trial expiry.

## 1.6.2 account administration and first login

- [x] Tested all 11 roles on a disposable production-mode server and standalone desktop payload. Verified username and email sign-in, forced password rotation, stale session rejection, suspension, reactivation, reset and administrator-only provisioning.
- [x] Tested Settings → Users → Create user in Chromium. Selected Site Supervisor, changed the temporary password at mobile width, signed in by email and exercised reset, suspend and activate from the user table.
- [x] Rechecked native workflows and optional Odoo workflows against disposable databases. Verified local desktop backup and recovery. No business records or production settings changed.
- [ ] Review existing duplicate identities and legacy accounts manually before rollout. These changes apply on creation or reset. Existing passwords are not rotated automatically.
- [ ] Test a signed Windows installation on the target laptop and run a recovery drill with an approved off-device backup before production use.
- [x] Tested employee register and organisation administrator onboarding in the extracted payload. The enterprise suite passed 119/119 after adding explicit session expiry and fresh login checks on company changes.

## 1.6.2 application-wide release checks

- [x] Run the drawing, BOQ, task, message and client selection suites on a disposable seeded database. These checks cover sample data only. The new runner isolates legacy seed scripts in a temporary working directory.
- [x] Verify rejection of unreviewed and repeated orders, reviewed BOQ specifications and exactly one EUR 170,000 commitment on the sample dashboard. All 43 data-flow assertions passed locally. Added these checks to CI alongside the theme and seeded suites.
- [x] Run the separate staging load simulation on a local test server. 479 requests completed without request or SQLite busy errors.
- [x] Disable inbound Octo messages when OCTO_INGEST_TOKEN is missing. Test the disabled and configured paths with disposable credentials. The bridge and server need the same configured secret.
- [ ] Verify real devices, customer backups, external messaging delivery and production service availability independently from the test fixtures.
- [x] Verified the first local administrator reaches the dashboard, can open licensing from Settings > Profile and return. FIELDHUB_TEST_NAVIGATION=1 covered 45 administrator screens in Chromium on an empty test project.
- [x] Rechecked the merged real-time client and server after completing first-login rotation for the six users. All 19 client checks and 18 live-server checks passed locally.

## 2026-12-19 · FieldHub Community 18 port

- [x] Added mep_suite and six custom addons, migration CLI, local PDF assets and operating instructions under custom_addons. Target Odoo Community 18.0 at 270ca7910a473bba2769a0ae1916f7eae42d4096. Existing TypeScript runtime remains unchanged.
- [x] Scope confidential XLSX reports to permitted companies, enforce parent access for direct linked-attachment downloads and escape formula-like spreadsheet text. Schema-preserving upgrade; isolated Odoo 18 regression tests passed 6 post-test methods with 0 failures and 0 errors. Existing company assignments and attachment records are retained.
- [x] Disposable PostgreSQL clean install and upgrade tests each passed 8/8. Verified XML-RPC sample import and identical replay, mobile sign-in, read, publication, edit withdrawal, snag creation and logout. Chromium saved a marked PDF sheet through OWL.
- [ ] Reconcile all legacy fields, stage rules, AI features and Capacitor endpoints against the TypeScript service. Test Gemini with approved credentials and device builds with MFA. Expand first-sheet markup to multipage editing.
- [ ] Audit native screens and branding, each role/action pair, company boundaries, inherited access, private file access and concurrent period locking. Review practical payroll rules and accounting integration. ORM ir.rule is distinct from database RLS.
- [ ] Rehearse a full-volume SQLite cutover and verified restore, including external attachments, legacy data outside the six mapped tables and reconciliation of record totals. No production data was imported. Do not switch live traffic until these checks pass.

## 2026-12-20 · PR 63 recovery after 8225e2b

- [x] Rebuilt missing sandbox and payroll changes on the verified PR head. Admin and CommercialManager preview as ordinary users. Outbox ACLs remain read-only. Bad recipients defer independently.
- [x] Real local Odoo 18 cron worker processed a due preview, kept the future job pending and retried a corrected recipient across restart without duplicating an existing receipt.
- [x] Fresh mep_suite and OCA dependency installation loaded 156 modules. All 23 focused tests passed. Bootstrap ran with Malta and EUR. Two independent accounting users raced overlapping approvals. One posted and PostgreSQL rejected the other, leaving one payslip, one journal and one analytic cost.
- [x] Reconciled 1,000 gross, 100 employer expense, 850 net and 250 liabilities to project expenses of 660 and 440. Tested invalid and changed beneficiaries and stable download references, without making payments.
- [ ] Verify container image and upgrade on a production-like copy, historical records, bank-specific CSV, jurisdictional payroll rules, overnight boundary handling, backup/restore, Windows and Android runtime and GitHub checks. Keep deployment and merging pending.
- [x] Consecutive payroll regression. Stored company and date fields must be precomputed before the PostgreSQL exclusion check. The next month posted on the restored disposable database. Compared the filestore, 843 attachment records by count, payroll and journal totals and analytic amount. Verified a separate authorised validator could trust the synthetic beneficiary and the accountant could download the reconciled bank CSV over loopback HTTP. Upgrade regression run passed all 24 focused tests.

## 2026-12-20 · Original interface restoration

- [x] 7137859 inventoried the original navigation and control candidates across retained source. See FIELDHUB_ODOO_PARITY_MATRIX.md for partial mappings.
- [x] 707de91 serves a React and Tailwind workspace from the Odoo session, with scoped register reads, dashboard filters and six create workflows. Backup and QA restoration preceded the primary upgrade.
- [x] 30acc9c starts existing local containers without changing Windows execution policy.
- [x] 5f02e1b extends the 11-role HTTP matrix and browser exercises. See END_TO_END_TEST_RESULTS.md.
- [ ] Verify remaining workflows and controls against the original app, implement missing role screens and edit paths, and qualify the 33-step scenario.
- [ ] Resolve the migration source, native Android transport and device, off-device recovery and jurisdictional payroll blockers in RELEASE_READINESS.md. Keep PR 64 open.
- [x] 6fd2214 added per-form replay guards and assigned task completion. Two concurrent requests returned one success and one conflict, with one stored task.

## 1.6.2 menu reconciliation
See [the option inventory](FIELDHUB_1_6_2_OPTIONS.md) for all 45 routes and 53 ERP entries. Close the gaps and verify write permissions, posting and reversals separately before release.

## Project setup and navigation
- [x] Put New project on Home for permitted users. Show Upload documents, file limits, selected filenames and Clear documents before project details. Keep manual setup available.
- [x] Group business registers by workflow, place Settings after them and group permitted Odoo apps with local search.
- [x] Verified two-file preview, private attachments and task creation in the isolated Odoo suite. Tested app grouping and search with Node.
- [ ] Run the updated browser scenarios on desktop and mobile, then verify the installed laptop build loads the revised assets.
