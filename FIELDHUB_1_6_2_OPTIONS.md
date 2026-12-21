# FieldHub 1.6.2 options and specifications

## Source comparison

* [PR 63](https://github.com/Boyapati13/MEP-Management-/pull/63) at 47830e3 introduced the Odoo suite, payroll, scheduling and report isolation. Main includes it via cdb6ea6. The original interface and optional SQLite migration path remained in the source.
* Main at 0a73037 declares 1.6.2 in package.json. Its routes and ERP sections define the inventory below.
* [PR 64](https://github.com/Boyapati13/MEP-Management-/pull/64) at 6fa9499 had identical src files to 0a73037. The Windows startup, authentication and active UI changed. The original screens still existed in Git. The updated integration branch serves React at /fieldhub using the Odoo 18 session and PostgreSQL 16. Android connectivity needs a reachable HTTPS server and device validation.

## Scope of verification

The QA administrator has 78 register endpoints. A read includes an empty result. Access depends on role, membership and company. Shared destinations appear in both source lists. Shortcuts and partial replacements are listed separately from working forms. Menu coverage does not certify complete 1.6.2 behavior.

The workspace includes five appearance themes, grid toggle, three contrast settings, two densities, command search and current-page CSV export. Schedule includes board and Gantt views. Gantt uses recorded dates on the current page. Project documents support PDF upload, paginated preview and original download. Additional registers include incidents and reports.

## Application routes

45 source entries.

| Group | Original label | Key | Destination | Verified scope |
|---|---|---|---|---|
| dashboard | Home | dashboard | dashboard | Home |
| dashboard | Projects | projects | projects | Create, contract autofill and customer link |
| dashboard | Work Packages | work-packages | work-packages | Create and review. Resource planning incomplete |
| commercial | BOQ & Costs | boq | boq | Read |
| commercial | Selections & Allowances | selections | selections | Create and review. Allowance and cost difference only |
| commercial | Material Orders | procurement | procurement | Read |
| commercial | Business ERP | erp | - | Grouped navigation |
| commercial | Warehouse | warehouse | warehouse | Read |
| commercial | Inventory | inventory | inventory | Read |
| commercial | Delivery Risks | procurement-risk | procurement-risk | Late purchase receipts only |
| commercial | Variations & Claims | change_orders | change_orders | Read |
| commercial | Payroll & Timesheets | payroll | payroll | Read |
| delivery | Schedule | tasks | tasks | Read, create and complete |
| delivery | Messages | messages | Odoo | Native project chatter or Discuss |
| delivery | Attendance | workforce | workforce | Read |
| delivery | Employees | workers | workers | Read |
| delivery | Assignments | worker-assignments | worker-assignments | Site rosters, edit in Odoo |
| delivery | Site Instructions | site-instructions | site-instructions | Create draft and read |
| delivery | Clock In / Out | punch-clock | punch-clock | Assigned-site GPS controls. Physical device test pending |
| delivery | Attendance Exceptions | attendance-exceptions | attendance-exceptions | Open punches and positive overtime only |
| delivery | Shifts | shift-templates | shift-templates | Working calendars |
| delivery | Leave | leave | leave | Read |
| delivery | Leave Approvals | leave-approvals | leave-approvals | Pending requests, native approval form |
| delivery | Daily Logs | updates | updates | Read and create |
| delivery | Progress | progress | progress | Project task counts and dates |
| delivery | Sites | sites | sites | Read |
| delivery | Equipment | equipment | equipment | Read |
| delivery | Inbox | octo-inbox | Odoo | Native Discuss shortcut. Original Octo triage missing |
| technical | Drawings & Documents | documents | documents | Read and PDF upload |
| technical | Submittals | submittals | submittals | Create, read and send for review |
| technical | RFIs | rfis | rfis | Read and create |
| technical | Inspections | inspections | inspections | Create, photo, result and review |
| technical | Non-Conformances | ncrs | ncrs | Create, read and send for review |
| technical | Field Notes | field-notes | field-notes | Create, photo and review |
| technical | Snags | punchlist | punchlist | Create, photo, PDF and review |
| technical | Commissioning | commissioning | commissioning | Create, read and send for review |
| technical | Handover | handover | handover | Create, read and send for review |
| controls | Risks | risks | risks | Create, read and send for review |
| controls | Actions | actions | actions | Create and review |
| controls | Decisions | decisions | decisions | Create and review |
| settings | Profile | admin-profile | Odoo | Native user form shortcut |
| settings | Setup | setup-checklist | setup-checklist | Setup navigation only |
| settings | Companies | companies | Odoo | Native company settings shortcut |
| settings | Users | users | users | Current company users |
| settings | Activity History | audit | audit | Latest 100 project messages only |

## ERP options

53 source entries.

| Group | Original label | Key | Destination | Verified scope |
|---|---|---|---|---|
| Workspace | Accounting and payroll | postings | postings | Navigation to payroll, journal entries and payments |
| Workspace | Calendar | calendar | calendar | Calendar |
| Workspace | Pipeline | pipeline | pipeline | Read |
| Workspace | Customers | customers | customers | Read |
| Workspace | Quotations | quotes | quotes | Read |
| Operations | Products | products | products | Read |
| Operations | Vendors | vendors | vendors | Read |
| Operations | Supplier RFQs | orders | procurement | Read |
| Operations | Warehouse stock | inventory | inventory | Read |
| Operations | Project stock | projectStock | projectStock | Project transfers only, no allocated balance calculation |
| Operations | Project orders | projectOrders | procurement | Read with project filter |
| Operations | Project bills | projectBills | projectBills | Vendor bills and refunds linked via PO lines. Totals cover the whole invoice |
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
| Delivery | Projects | projects | projects | Create, contract autofill and customer link |
| Delivery | Tasks | tasks | tasks | Read, create and complete |
| Delivery | Work packages | packages | work-packages | Shared work package register |
| Delivery | Employees | people | workers | Read |
| Delivery | Leave | leave | leave | Read |
| Delivery | Attendance | attendance | workforce | Read |
| Delivery | Timesheets | timesheets | timesheets | Read |
