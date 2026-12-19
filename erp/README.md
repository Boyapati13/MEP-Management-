# Business ERP inside MEP FieldHub

## FieldHub 1.6.1

Sign in to FieldHub. Company administrators see totals on the main dashboard across their company projects. Select a total to open its register. Dashboard returns to the site overview. In Business ERP, choose Pipeline for sales analysis or Accounting and payroll for built-in postings. Private accounts only see their own commercial totals.

Both configurations read the same FieldHub operational records. Select the current project in the sidebar before managing its schedule or stock. For time entry choose Timesheets, New time entry, the employee, date and hours. Save creates one pending FieldHub workforce allocation. Repeated identical submissions and totals above 24 hours per employee per day are rejected. Payroll is managed in the native MEP Workforce module.

POST `/api/erp/work` with `{"action":"summary"}` returns authorised full counts. The read and Excel actions show the latest 200 per register. In connected mode update the private bridge together with the FieldHub server. Linked system registers are read-only, excluded from combined search and totals, and exportable under the corresponding `archive_` key. Project orders and project bills are project records. Reconcile them against supplier RFQs and vendor bills before posting. No automatic migration, stock combination or matching by name takes place.

## Built-in mode in FieldHub 1.6.0

Use the usual FieldHub server with ODOO_URL, ORBIT_DATABASE and FIELDHUB_ERP_USERS unset. No extra service or sign-in is needed. Sign in as an administrator and open **Commercial → Business ERP**. A company-linked account shares business records with that company’s administrators. Unlinked administrators have private records only. Linking a company does not move earlier private entries.

- Create or import customers, add a product, then create an opportunity and quotation. Enter the applicable VAT percentage for each draft. Values are in EUR. The current forms support one product per document.
- Confirm a quotation to turn it into a sales order, then generate a draft invoice once. Supplier requests and bills are drafts. No general ledger entry, payment, stock movement or payroll submission occurs.
- Use the existing FieldHub project, task, employee and warehouse screens for edits. Company-linked registers in the business workspace read those records directly. Check that the project is assigned to the correct company.
- Run `python tests/erp_integration.py` from the repository root after building. Set ERP_CHROME for browser coverage.

## Optional external engine

The remaining sections describe the separate, opt-in engine configuration. Do not switch a working installation between modes without a data migration. The two sets of business records do not sync.

This development build keeps the FieldHub React shell, session and commercial navigation. It drops the separate Orbit login, web server and navigation. Only the FieldHub server holds the personal ERP credentials. Use one isolated FieldHub installation, Odoo database and filestore per customer organisation. A shared multi-customer deployment has not been validated.

```mermaid
flowchart TD
  Browser[FieldHub browser or mobile client] --> API[FieldHub Express server]
  API --> SQLite[(Projects, accounts and site stock)]
  API -->|Scoped personal key| Python[Private Community engine]
  Python --> PG[(ERP PostgreSQL)]
  Python --> Files[ERP attachments]
```

## User guide

Sign in with an enrolled company administrator account. The platform owner account opens the licensing screen. Choose **Commercial → Business ERP**. Choose a module from the menu at the top. Search ERP filters the loaded records. Lists show up to 200 accessible records per view. Dashboard figures use that same sample. Excel exports the latest 200 and CSV exports the visible selection. Review currency, tax and supplier details before relying on any draft.

- In Customers, create a customer or preview a UTF-8 CSV with the header `name,email,phone`. Confirm up to 100 rows per batch.
- In Pipeline, create an opportunity. Add a product or service and prepare a quotation. A sales manager can confirm the order and generate a draft invoice when the order is eligible. No payment is sent.
- Select an existing FieldHub project assigned to your company. Under ERP Projects choose **Link FieldHub project** and select its customer. Repeating the operation returns the original ERP project. The link captures the project name and customer once. Manage tasks in FieldHub Schedule. Existing unrelated ERP projects are never matched by name.
- Use FieldHub for stock, employees and project tasks. External stock movements require reconciliation.

## Private development installation

Use a fresh development stack. From this directory copy .env.example to .env with mode 600. Set distinct random passwords with at least 24 alphanumeric characters, the initial ERP administrator login and company name. Keep the empty user array until account setup. Keep .env out of Git and build contexts. Docker Compose v2 is required for these instructions.

```sh
docker compose -p fieldhub-dev up -d --build
```

Open http://127.0.0.1:3100. The Docker configuration exposes only this loopback port. Use the existing FieldHub administration process to create an active company, a company-linked Admin user and a project assigned to that company. The licensing owner alone is insufficient. Verify exact user and company IDs in the FieldHub database. Provision a separate internal ERP user per operator with the minimum necessary permissions in the private engine. Verify the numeric company ID. Avoid sharing the ERP administrator.

To bind one pair, set ERP_LOGIN, ERP_COMPANY_ID, FIELDHUB_USER_ID and FIELDHUB_COMPANY_ID in a protected operator shell. The command writes a credential to a private file outside the repository. Never paste the output in issues or chat.

```sh
umask 077
docker compose -p fieldhub-dev exec -T -e ERP_LOGIN -e ERP_COMPANY_ID \
  -e FIELDHUB_USER_ID -e FIELDHUB_COMPANY_ID engine \
  python /srv/odoo/odoo-bin shell -c /tmp/orbit.conf --no-http \
  < scripts/bind.py > "$HOME/fieldhub-binding.json"
```

Place the JSON array in FIELDHUB_ERP_USERS in .env inside single quotes. For additional operators combine entries into one array with unique users, actors and keys and the same organisation. Remove the temporary credential file and recreate the FieldHub container. The fieldhub-scoped credential expires after seven days. Revoke it in the ERP account when removing access and rotate before expiry. Restart FieldHub after changing bindings. Restrict host and Docker access as environment variables contain secrets.

```sh
docker compose -p fieldhub-dev up -d --force-recreate fieldhub
```

For upgrades, back up SQLite, PostgreSQL and the matching filestore together, stop writers, rebuild the engine and run the engine entrypoint with argument `upgrade` before restarting. The ORM adds project.project.fieldhub_ref and its company-scoped unique constraint. Restore all three stores to the same checkpoint on failure. Rehearse on a copy first. Do not mount live volumes for tests.

## API and verification

POST /api/erp/work takes a FieldHub session bearer token and JSON containing action and data. For example, send `{"action":"read"}` or `{"action":"projects","data":{"ref":"fieldhub-project-id","partner":42}}`. Only actions listed in server/routes/erp.ts are accepted. Identity, organisation, database and ERP company are resolved server-side. The private endpoint /fieldhub/work verifies its own user and company and applies ORM permissions. Responses omit upstream tracebacks. Check access on 403, inputs on 422 and service configuration on 502 or 503. Refresh after a timeout before repeating writes.

Run npm ci, npm run lint, npm run build and node tests/test_panel_chat.mjs from the repository root. To exercise the real bridge against a disposable Malta database with sales manager permissions, export ODOO_URL, ORBIT_DATABASE and ERP_TEST_BINDING (one JSON binding object). Set ERP_CHROME to a Chromium executable for the optional Playwright check. Run python tests/erp_integration.py. This test creates ERP records and confirms a sale. Never target a real tenant.

The engine pins the upstream Community revision in ODOO_REVISION. The bridge is LGPL-3. See legal for upstream notices, licence and requirements. FieldHub dependencies remain in the root lockfile. No Enterprise code or standalone Orbit frontend dependencies are needed.

## Native company posting controls (development)

Open Commercial → Business ERP → Overview with a company-linked administrator. The controls are hidden for personal and external-engine workspaces. Use a disposable company for evaluation. Posting is immediate after confirmation. Corrections and reversals are not yet supported.

- **Accounts** posts draft EUR invoices and bills to a fixed internal journal. Enter a unique bank reference to record a payment already made, including a partial payment. The trial balance covers this journal only. It excludes historical opening balances and other FieldHub ledgers.
- **Manufacturing** takes a unique batch reference, an existing finished SKU and total quantities of existing component SKUs. The posting consumes available stock and receives the output at component cost. The receipt updates the weighted unit cost. Enter quantities in each SKU’s own unit. Labour and overhead are excluded.
- **Payroll** accepts regular and overtime hours and rates, other earnings, tax withheld and employee and employer contributions in EUR. Review configured employee rates and statutory profiles before approval. The MEP Workforce batch creates payslips, project labour costs and a balanced journal entry.
- **Journal** shows the last 200 postings. Expand a payroll entry to download its confidential Excel breakdown. It is not a statutory payslip.

POST /api/erp/postings accepts an authenticated JSON request with action read, preview, payroll, production, post or settle. Writes require confirmed=true. Payroll also requires the serialized preview. The server derives company and operator from the session. Journal amounts are integer cents. Posting tables are created additively on native startup. Test with python tests/erp_integration.py after building. Set ERP_CHROME to run the browser checks as well.

## FieldHub Operations on Community 18

The private engine installs the FieldHub Operations add-on and its dependencies on a fresh database. An existing engine requires the explicit upgrade above. The update adds product links and company tags for new surveys and campaigns. Existing untagged campaigns and surveys require manual ownership review before they can appear. Check the pinned version and run the update first on a disposable restore. Installing an add-on does not expose its full interface. Website publication, sending campaigns, charging cards and POS checkout are outside the FieldHub bridge.

### Using the new controls

- In Products choose **Import warehouse products**, filter by SKU or material, select up to 100 and review before confirming. A stock manager with product creation access is required. The server reads the current company’s warehouse records again on confirmation. Conflicts and unsupported units reject the whole batch. A repeated matching link does nothing. Only the name, SKU and unit are copied. Review the initial zero sales price. Quantities, costs, transfers, returns and historic balances remain in FieldHub. Supported unit aliases are listed in the bridge warehouse.py file.
- In Bills of materials select a stocked finished product and one or more distinct components. Use the products’ own units. Create a Manufacturing draft against the matching recipe, then use **Review order** to check component quantities. Only the manufacturing manager can confirm. Production completion and warehouse reconciliation remain separate.
- A purchasing manager can review a supplier order and confirm it using the same two-step process. Changing the reviewed details invalidates confirmation. Refresh before retrying. This can create a receipt in Odoo. It does not record physical delivery in FieldHub.
- Create departments and job positions in the connected engine. Use Employees and Timesheets in FieldHub for workforce records.
- Register equipment before creating linked maintenance requests. Create work centres or surveys from their respective lists. Making a survey does not publish or distribute it.
- Read and export permitted records for warehouses, lots, replenishment rules, scrap, landed costs, purchasing agreements, work orders, repairs, fleet and services, candidates, accounting journals and entries, payments, credit notes, POS orders and sessions, stores, websites, online orders, events and campaigns. A blank register means no visible rows. Permissions and installed modules govern navigation. The first 200 rows per register are used for search and exports.

### Additional API operations

Use the existing session and POST /api/erp/work. Only the private engine accepts these additional operations.

| Action | Data |
| --- | --- |
| warehouse_catalogue | Send ids, then repeat with the returned digest and confirmed=true. Stale previews return 409. |
| departments, surveys | name |
| jobs | name and optional department ID |
| equipment, maintenance | name, optional serial for equipment, required equipment ID for maintenance |
| centres | name, optional code |
| boms | code, product ID, qty, components array of product and qty pairs |
| manufacturing | product ID, qty, bom ID |
| review_order, approve_order | register of orders or manufacturing and id. Show summary before resubmitting to approve_order with digest and confirmed=true. |

Use FIELDHUB_TEST_OPERATIONS=1 with the integration test above on a **disposable** database with all operations installed and appropriate manager permissions. The test creates and confirms actual orders. For company isolation run the engine shell with standard input from tests/erp_company_isolation.py on the same test stack. The isolation test uses rollback. Use a separate run with all external settings unset to verify built-in mode.

The manifest inventory in legal/addons.csv covers the pinned source and the local test installation. To regenerate it, export the names of installed modules from ir_module_module, one per line without a header. Run python erp/scripts/inventory.py with the upstream checkout path and the exported file path. Manifest licences do not replace bundled library notices or a distribution review.

## Duplicate prevention and upgrade checks

Upgrade the private engine with the documented upgrade command **before** switching FieldHub to this build. The bridge version 18.0.1.2.0 adds a private creation-key table. Include this table with the rest of the PostgreSQL database when restoring. Never clear it to retry a submission. Native mode creates its identity registry and backfills existing source records on startup. If historical records collide, all originals stay in the database with a single reserved identity per scope. Review conflicts against original documents before deciding on corrections.

- Enter the supplier invoice number or another stable business reference on orders, bills, quotations and invoices. Reuse it after a timeout. Matching references are checked within the document type and partner, even when amounts differ. Without a reference, matching line details on the same server date are treated as a repeat. Distinguish genuine repeat orders with different references. A conflict returns HTTP 409. Review saved records before trying again.
- The private engine's reservation table protects new FieldHub submissions. It does not reconstruct every old transaction or protect edits made directly in other software. Certain historical contacts, products and referenced documents are checked separately. Do not post the same purchase to both the project books and the ERP.
- A crew movement reference identifies an issue or return for an item. The form generates one per opening. Keep this value on retries. Older clients that omit the reference cannot reliably identify independent retries. Crew returns are limited by the outstanding quantity across all crews for that item. Project-to-warehouse returns still require the original signed delivery.
- Closing payroll writes the labour cost in the same transaction. Reconcile any overlapping old periods before attempting to approve another one. The batch links the payroll journal and project cost entries.

## Consolidation candidate 1.6.2

FieldHub renders the dashboard and business forms. The server verifies the FieldHub session and controls access to the optional private engine. A project order is created in Material Orders by submitting a request, reviewing it, entering the supplier and net order amount and approving it. Receipt links from either side refer to that order. A linked supplier bill for an order with quantity can be approved up to the net value received. Crew usage is informational because billed purchases and company warehouse transfers already contribute to the forecast. An RFQ in the connected engine is still a separate commercial document.

Use Warehouse to check reservation differences. The system compares open orders with signed receipt quantities and the two stock postings before acceptance or delivery. An administrator can rebuild derived reservations where evidence agrees. Investigate reported conflicts before continuing. This procedure never edits physical quantities, financial documents or historical receipts.

### Windows local workstation

The x64 launcher bundles Node.js, its licence, the FieldHub native server, UI, database migrations, PDF dependencies and backup utility. The normal Windows .NET Framework and a browser are required. On first launch choose the shared server or local records. The local option prompts for an administrator password on a new database. Sign in as admin. Local runs on 127.0.0.1 port 3000 and uses %LOCALAPPDATA%\\MEP-FieldHub. Stop the previous local server before replacing the program. Use --local or --cloud to select a mode explicitly. Each local database is independent. A team using shared records must point at one running hosted server. The launcher does not bundle Odoo or PostgreSQL.

Local startup and hourly checks schedule a verified SQLite snapshot when the last one is at least 24 hours old. Default retention is 14 days. Copy backups and matching .sha256 files to protected storage on another device. For a recovery drill stop the local server and use PowerShell in the extracted folder. Substitute an actual backup file. The second command writes to a new database and clears its sessions.

```powershell
Set-Location "$env:LOCALAPPDATA\MEP-FieldHub"
.\runtime\node.exe .\runtime\backup.cjs --verify
$env:MEP_DB_PATH = "$PWD\recovery-test.db"
.\runtime\node.exe .\runtime\backup.cjs --restore ".\backups\<backup>.db"
Remove-Item Env:MEP_DB_PATH
```

These backups cover the FieldHub database only. Back up external documents, credentials, connected databases and filestores separately.
