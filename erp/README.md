# Business ERP inside MEP FieldHub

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
- Select an existing FieldHub project assigned to your company. Under ERP Projects choose **Link FieldHub project** and select its customer. Repeating the operation returns the original ERP project. The link captures the project name and customer once. Create ERP tasks against the linked project. Existing unrelated ERP projects are never matched by name.
- Continue using FieldHub Warehouse and Inventory for site stock and the existing spreadsheet exchange for Talexio. ERP stock and employees are separate registers. There is no automatic stock posting, payroll calculation or two-way task sync.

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
- **Payroll** accepts regular and overtime hours and rates, other earnings, tax withheld and employee and employer contributions in EUR. Use reviewed Talexio values. Check the preview and post once per employee per calendar month. The posting creates internal liabilities only.
- **Journal** shows the last 200 postings. Expand a payroll entry to download its confidential Excel breakdown. It is not a statutory payslip.

POST /api/erp/postings accepts an authenticated JSON request with action read, preview, payroll, production, post or settle. Writes require confirmed=true. Payroll also requires the serialized preview. The server derives company and operator from the session. Journal amounts are integer cents. Posting tables are created additively on native startup. Test with python tests/erp_integration.py after building. Set ERP_CHROME to run the browser checks as well.
