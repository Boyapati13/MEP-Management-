# Buildertrend workflow coverage for MEP FieldHub

The [Buildertrend Help Articles index](https://buildertrend.com/help-articles/) lists 170 articles across 15 categories. The target covers documented workflow behavior. Screenshots are outside the acceptance scope.

The [article inventory](docs/buildertrend-article-inventory.csv) contains one row per category slot. It identifies 166 article links representing 162 distinct URLs. The Mobile, Payment Processing, and Project Management archives each exposed one fewer entry than the index listed. A fourth slot is named in the Payment Processing archive and has an unresolved article URL. A linked article still requires workflow analysis and verification in FieldHub.

The supplied *Buildertrend Complete Support & Feature Guide* is the source for the workflows below. Its category counts add up to 170. The guide also mentions 164 indexed articles and 172 total resources. This tracker uses the 170-item category breakdown while individual article coverage remains unverified.

| Category | Target | FieldHub starting point |
|---|---:|---|
| Project Management | 21 | Tasks, dependencies, programme, daily logs, RFIs, selections, documents and snags |
| Financial Management | 26 | BOQ, job costing, variations, material requests and purchase orders |
| Takeoff | 31 | Drawing takeoff measures calibrated lengths and areas, counts points and exports quantities to the BOQ. Six article rows have partial coverage. |
| Setup & Customization | 12 | Admin setup, role permissions, project membership and appearance |
| Mobile | 15 | Worker mobile shell and Capacitor projects for Android and iOS |
| Client Help Center | 6 | Client portal and explicit publishing of selected project records |
| Subcontractor Help Center | 8 | Assigned projects and work packages, clarifications and progress submissions |
| Sales Management | 4 | No dedicated sales pipeline located |
| Reporting | 1 | Control Tower, progress publications and exports |
| Payment Processing | 17 | Commercial claims, certification and payment status. No payment processing integration located |
| QuickBooks | 9 | No connector located |
| Xero | 4 | No connector located |
| Sage Intacct | 2 | No connector located |
| Additional Resources and Marketplace | 11 | Octo and Odoo-related functionality. Marketplace coverage requires source review |
| Product Improvements | 3 | Awaiting source review |
| **Total** | **170** | **166 links located. No complete articles independently verified.** |

For each article, record its official URL and revision date when available. Capture who can perform the workflow, how they start it, what information they enter, which settings and permissions apply, and what happens at each step. Include documented paths for editing, approval, cancellation and error recovery. Link the FieldHub UI, API, database relationships and cross-module behavior. Record evidence for project isolation, validation, errors, mobile behavior and automated tests before marking the article verified.

Retain MEP regression coverage for BOQ-based scheduling, Excel import, inventory, material deliveries, engineering drawings, employee management and Octo. The project lifecycle, data-flow, migration and Octo suites provide regression evidence. Browser and native mobile verification remain separate checks.

## Workflows from the supplied guide

| Area | Workflows to reconcile with FieldHub | First findings |
|---|---|---|
| Administration | MFA enrollment and policy, branding, global and project permissions, cost-code import and catalog pricing, OCR expense inbox | Compare existing profile and role controls. Determine how cost codes should link to BOQ and procurement before adding imports. |
| Takeoff and sales | Transfer estimate and contact context, measure scaled drawings, map parts to cost codes, sync revisions, import from Excel, delete drawings independently, convert estimates to proposals and collect signatures | Open takeoff from the drawing register to calibrate a page, save or edit measurements, export CSV or add a measured quantity to the BOQ. Estimate and proposal integration, assemblies and proposal acceptance remain open. |
| Schedule and field work | Copy recurring schedule items, filter other calendar items, record workday exceptions, change the default workweek, save daily-log photos, retain original and flattened markup versions | The Programme Calendar supports copying a task once or on a daily, weekly, or monthly cadence. The [Project Management FAQs](https://buildertrend.com/help-article/project-management-faqs/) remains partially covered. Existing calendar overlays cover POs, inspections, selection deadlines, RFIs and daily logs. The other item types and workday rules remain open. |
| Selections and mobile | Individual and shared allowances, copy selections between projects, split unapproved shifts by cost code, mobile activity feed, quick add and search | Compare Selections Manager and workforce allocation with the guide's approval and costing steps. |
| Client and subcontractor portals | Publish schedules and logs, approve selections and changes, file RFIs, manage insurance certificates, switch builders, track payments | Verify each action by role, project and organization. The portals provide existing entry points. |
| Messaging | Direct chat, record comments, per-job email forwarding and notification delivery history | Compare Messages with the guide's record associations and delivery audit. |
| Finance and payments | Estimate-to-actual costing, bids, bills, invoices, WIP and budget reporting, payment collection, ACH and reconciliation | Keep accounting status and provider-confirmed payments distinct. Verify provider behavior in a sandbox when integration is implemented. |
| Accounting | QuickBooks Desktop Web Connector and entity linking, QuickBooks Online sync triggers and edit conflicts, Xero contact and tax mapping with payment sync, Sage Intacct entity mapping | The guide is a functional reference. Verify supported editions, provider APIs, mappings and conflict rules before claiming live interoperability. |
| Marketplace and support | MyLowe's PRO linkage and reconciliation, other partner resources, release notes, learning and onboarding | Establish which entries are application workflows and which are informational resources. |
