# Access boundaries

707de91 checks group membership, share status, model access, fields and Odoo record rules under the logged-in user. See [policy inventory](docs/policy.txt). The following are upper bounds. Native permissions may narrow them.

|Role|Workspace|Additional commercial register eligibility|
|---|---|---|
|Admin|Internal|All six|
|ProjectManager|Internal|BOQ, variations, warehouse, inventory, purchasing|
|CommercialManager|Internal|All six|
|SiteEngineer|Internal|Inventory and purchasing|
|QAQC|Internal|None|
|SafetyOfficer|Internal|None|
|SiteSupervisor|Internal|None|
|Worker|Internal|None|
|Subcontractor|Published records|None|
|Consultant|Published records|None|
|Client|Published records|None|

The sixth commercial register is payroll batches. No posting or approval authority is granted by a visible link. Admin views were browser-tested. Complete API and write checks for every non-admin role, group combinations and cross-company membership are pending.

At 5f02e1b the extended test verified 96 authorised register requests across eight internal identities. All three portal users received HTTP 403 from the internal workspace API. Follow-up work includes dedicated self-service views, including Worker payslips, and project-specific write and approval tests.
