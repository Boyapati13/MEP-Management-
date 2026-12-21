# FieldHub 1.6.2 options and specifications

## Source comparison

* [PR 63](https://github.com/Boyapati13/MEP-Management-/pull/63) at 47830e3 introduced the Odoo suite, payroll, scheduling and report isolation. Main includes it via cdb6ea6. The original interface and optional SQLite migration path remained in the source.
* Main at 0a73037 declares 1.6.2 in package.json. Its routes and ERP sections define the inventory below.
* [PR 64](https://github.com/Boyapati13/MEP-Management-/pull/64) at 6fa9499 had identical src files to 0a73037. The Windows startup, authentication and active UI changed. The original screens still existed in Git. The updated integration branch serves React at /fieldhub using the Odoo 18 session and PostgreSQL 16. Android connectivity needs a reachable HTTPS server and device validation.

## Scope of verification

A local administrator opened Home, Calendar and 63 register endpoints on the isolated Windows preview. A read confirms a successful endpoint response, including empty results. It does not certify edit, approval, posting, reversal or offline behavior. A gap means the original option still needs a dedicated working path in this interface. Shared destinations are counted in both source lists.

The workspace includes five appearance themes, grid toggle, three contrast settings, two densities, command search and current-page CSV export. Schedule includes board and Gantt views. Gantt uses recorded dates on the current page. Project documents support PDF upload, paginated preview and original download. Additional registers include incidents and reports.

## Application routes

45 source entries, including 20 gaps.

| Group | Original label | Key | Destination | Verified scope |
|---|---|---|---|---|
| dashboard | Home | dashboard | dashboard | Home |
| dashboard | Projects | projects | projects | Read and create |
| dashboard | Work Packages | work-packages | - | Gap |
| commercial | BOQ & Costs | boq | boq | Read |
| commercial | Selections & Allowances | selections | - | Gap |
| commercial | Material Orders | procurement | procurement | Read |
| commercial | Business ERP | erp | - | Grouped navigation |
| commercial | Warehouse | warehouse | warehouse | Read |
| commercial | Inventory | inventory | inventory | Read |
| commercial | Delivery Risks | procurement-risk | - | Gap |
| commercial | Variations & Claims | change_orders | change_orders | Read |
| commercial | Payroll & Timesheets | payroll | payroll | Read |
| delivery | Schedule | tasks | tasks | Read, create and complete |
| delivery | Messages | messages | - | Gap |
| delivery | Attendance | workforce | workforce | Read |
| delivery | Employees | workers | workers | Read |
| delivery | Assignments | worker-assignments | - | Gap |
| delivery | Site Instructions | site-instructions | site-instructions | Read |
| delivery | Clock In / Out | punch-clock | - | Gap |
| delivery | Attendance Exceptions | attendance-exceptions | - | Gap |
| delivery | Shifts | shift-templates | - | Gap |
| delivery | Leave | leave | leave | Read |
| delivery | Leave Approvals | leave-approvals | - | Gap |
| delivery | Daily Logs | updates | updates | Read and create |
| delivery | Progress | progress | - | Gap |
| delivery | Sites | sites | sites | Read |
| delivery | Equipment | equipment | equipment | Read |
| delivery | Inbox | octo-inbox | - | Gap |
| technical | Drawings & Documents | documents | documents | Read and PDF upload |
| technical | Submittals | submittals | submittals | Read |
| technical | RFIs | rfis | rfis | Read and create |
| technical | Inspections | inspections | - | Gap |
| technical | Non-Conformances | ncrs | ncrs | Read |
| technical | Field Notes | field-notes | - | Gap |
| technical | Snags | punchlist | punchlist | Read and create |
| technical | Commissioning | commissioning | commissioning | Read |
| technical | Handover | handover | handover | Read |
| controls | Risks | risks | risks | Read |
| controls | Actions | actions | - | Gap |
| controls | Decisions | decisions | - | Gap |
| settings | Profile | admin-profile | - | Gap |
| settings | Setup | setup-checklist | - | Gap |
| settings | Companies | companies | - | Gap |
| settings | Users | users | - | Gap |
| settings | Activity History | audit | - | Gap |

## ERP options

53 source entries, including 4 gaps.

| Group | Original label | Key | Destination | Verified scope |
|---|---|---|---|---|
| Workspace | Accounting and payroll | postings | - | Gap |
| Workspace | Calendar | calendar | calendar | Calendar |
| Workspace | Pipeline | pipeline | pipeline | Read |
| Workspace | Customers | customers | customers | Read |
| Workspace | Quotations | quotes | quotes | Read |
| Operations | Products | products | products | Read |
| Operations | Vendors | vendors | vendors | Read |
| Operations | Supplier RFQs | orders | procurement | Read |
| Operations | Warehouse stock | inventory | inventory | Read |
| Operations | Project stock | projectStock | - | Gap |
| Operations | Project orders | projectOrders | procurement | Read with project filter |
| Operations | Project bills | projectBills | - | Gap |
| Operations | Transfers | transfers | transfers | Read |
| Operations | Manufacturing | manufacturing | manufacturing | Read |
| Warehouse | Warehouses | warehouses | warehouse | Read |
| Warehouse | Lots and serials | lots | lots | Read |
| Warehouse | Reordering rules | reorder | reorder | Read |
| Warehouse | Scrap movements | scrap | scrap | Read |
| Warehouse | Landed costs | landed | landed | Read |
| Warehouse | Purchase agreements | agreements | agreements | Read |
| Production | Bills of materials | boms | boms | Read |
| Production | Work centres | centres | centres | Read |
| Production | Work orders | workorders | workorders | Read |
| Production | Equipment | equipment | equipment | Read |
| Production | Maintenance requests | maintenance | maintenance | Read |
| Production | Repairs | repairs | repairs | Read |
| Production | Fleet | fleet | fleet | Read |
| Production | Vehicle services | services | services | Read |
| Recruitment | Departments | departments | departments | Read |
| Recruitment | Job positions | jobs | jobs | Read |
| Recruitment | Applicants | applicants | applicants | Read |
| Accounting | Journals | journals | journals | Read |
| Accounting | Journal entries | entries | entries | Read |
| Accounting | Payments | payments | payments | Read |
| Accounting | Credit notes | creditnotes | creditnotes | Read |
| Commerce | Point of sale orders | pos | pos | Read |
| Commerce | POS sessions | sessions | sessions | Read |
| Commerce | Points of sale | stores | stores | Read |
| Commerce | Websites | websites | websites | Read |
| Commerce | Online orders | weborders | weborders | Read |
| Outreach | Events | events | events | Read |
| Outreach | Email campaigns | campaigns | campaigns | Read |
| Outreach | Surveys | surveys | surveys | Read |
| Finance | Invoices | invoices | invoices | Read |
| Finance | Vendor bills | bills | bills | Read |
| Finance | Expenses | expenses | expenses | Read |
| Delivery | Projects | projects | projects | Read and create |
| Delivery | Tasks | tasks | tasks | Read, create and complete |
| Delivery | Work packages | packages | - | Gap |
| Delivery | Employees | people | workers | Read |
| Delivery | Leave | leave | leave | Read |
| Delivery | Attendance | attendance | workforce | Read |
| Delivery | Timesheets | timesheets | timesheets | Read |
