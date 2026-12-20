# FieldHub restoration inventory

The original 1.6.2 tree at 0a73037 and PR 64 at 6fa9499 have identical src/ trees. PR 63 at 47830e3 predates the Windows preview. The validation branch at e98636d runs a QWeb register page. The old server entry point deliberately refuses SQLite startup.

See [screens](docs/screens.txt), [control locations](docs/controls.txt), [route candidates](docs/routes.txt) and [policy definitions](docs/policy.txt). Static matches include component definitions and may miss dynamic controls, mounted paths and reports. They do not prove behavioral parity.

|Feature|Original FieldHub|Odoo equivalent|Current status|Final implementation|Verification|
|---|---|---|---|---|---|
|Home|dashboard|project.task|Partial|Live task filters|Admin browser|
|Projects|projects|project.project|Partial register|List, search and detail, create|Admin page and ORM read, QA create and read|
|Work Packages|work-packages|Mapping pending|Source retained|ORM workflow pending|Pending|
|BOQ & Costs|boq|mep.boq.item|Partial register|List, search and detail|Admin page and ORM read|
|Selections & Allowances|selections|Mapping pending|Source retained|ORM workflow pending|Pending|
|Material Orders|procurement|purchase.order|Partial register|List, search and detail|Admin page and ORM read|
|Business ERP|erp|Mapping pending|Source retained|ORM workflow pending|Pending|
|Warehouse|warehouse|stock.warehouse|Partial register|List, search and detail|Admin page and ORM read|
|Inventory|inventory|stock.quant|Partial register|List, search and detail|Admin page and ORM read|
|Delivery Risks|procurement-risk|Mapping pending|Source retained|ORM workflow pending|Pending|
|Variations & Claims|change_orders|mep.change.order|Partial register|List, search and detail|Admin page and ORM read|
|Payroll & Timesheets|payroll|mep.period|Partial register|List, search and detail|Admin page and ORM read|
|Schedule|tasks|project.task|Partial register|List, search and detail, create|Admin page and ORM read, QA create and read|
|Messages|messages|mail.message|Source retained|ORM workflow pending|Pending|
|Attendance|workforce|hr.employee|Source retained|ORM workflow pending|Pending|
|Employees|workers|hr.employee|Partial register|List, search and detail|Admin page and ORM read|
|Assignments|worker-assignments|project.task|Source retained|ORM workflow pending|Pending|
|Site Instructions|site-instructions|mep.instruction|Partial register|List, search and detail|Admin page and ORM read|
|Clock In / Out|punch-clock|hr.attendance|Source retained|ORM workflow pending|Pending|
|Attendance Exceptions|attendance-exceptions|Mapping pending|Source retained|ORM workflow pending|Pending|
|Shifts|shift-templates|Mapping pending|Source retained|ORM workflow pending|Pending|
|Leave|leave|hr.leave|Source retained|ORM workflow pending|Pending|
|Leave Approvals|leave-approvals|hr.leave|Source retained|ORM workflow pending|Pending|
|Daily Logs|updates|mep.dailylog|Partial register|List, search and detail, create|Admin page and ORM read, QA create and read|
|Progress|progress|project.task|Source retained|ORM workflow pending|Pending|
|Sites|sites|mep.site|Partial register|List, search and detail|Admin page and ORM read|
|Equipment|equipment|maintenance.equipment|Partial register|List, search and detail|Admin page and ORM read|
|Inbox|octo-inbox|Mapping pending|Source retained|ORM workflow pending|Pending|
|Drawings & Documents|documents|mep.document|Partial register|List, search and detail|Admin page and ORM read|
|Submittals|submittals|mep.submittal|Partial register|List, search and detail|Admin page and ORM read|
|RFIs|rfis|mep.rfi|Partial register|List, search and detail, create|Admin page and ORM read, QA create and read|
|Inspections|inspections|Inspection mapping required|Source retained|ORM workflow pending|Pending|
|Non-Conformances|ncrs|mep.ncr|Partial register|List, search and detail|Admin page and ORM read|
|Field Notes|field-notes|Mapping pending|Source retained|ORM workflow pending|Pending|
|Snags|punchlist|mep.snag|Partial register|List, search and detail, create|Admin page and ORM read, QA create and read|
|Commissioning|commissioning|mep.commissioning|Partial register|List, search and detail|Admin page and ORM read|
|Handover|handover|mep.handover|Partial register|List, search and detail|Admin page and ORM read|
|Risks|risks|mep.risk|Partial register|List, search and detail|Admin page and ORM read|
|Actions|actions|mail.activity|Source retained|ORM workflow pending|Pending|
|Decisions|decisions|Mapping pending|Source retained|ORM workflow pending|Pending|
|Profile|admin-profile|res.users|Source retained|ORM workflow pending|Pending|
|Setup|setup-checklist|Mapping pending|Source retained|ORM workflow pending|Pending|
|Companies|companies|res.company|Source retained|ORM workflow pending|Pending|
|Users|users|res.users|Source retained|ORM workflow pending|Pending|
|Activity History|audit|Mapping pending|Source retained|ORM workflow pending|Pending|
|Calendar|calendar|project.task|Partial|Paged task deadlines and timeline|Admin browser|
|Reports|reports|mep.workbook|Partial register|List, search and detail|Admin page and ORM read|
|Safety incidents|incidents|mep.incident|Partial register|List, search and detail, create|Admin page and ORM read, QA create and read|
