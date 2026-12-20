# FieldHub on Odoo Community 18

Architecture decision before implementation, December 2026. Target upstream 270ca7910a473bba2769a0ae1916f7eae42d4096. Use PostgreSQL via the Odoo ORM. The existing TypeScript application and its SQLite store remain separate until an operator deliberately switches clients. Never write into both stores during cutover.

* mep_core owns project membership, role groups, publication controls, document binaries, the client register and the import boundary.
* mep_commercial links project, quotation and purchase records to quantities and controlled variations.
* mep_execution uses project-scoped field registers, chatter, and a local drawing editor.
* mep_workforce adds site verification and period controls to native attendance.
* mep_ai_brain keeps engineering references local and adds explicitly invoked Gemini requests.
* mep_mobile_bridge adapts selected FieldHub requests to ORM calls under the authenticated identity.
* mep_business_apps adds employee scheduling for appointments, field service and project assignments; private appraisal and referral lifecycles; scheduled multi-channel campaign previews; and XLSX operational reports.
* mep_suite installs the six original components and mep_business_apps together. The OCA knowledge repository provides `document_page`/`document_knowledge`; the Odoo Enterprise-only module named `knowledge` is not used.

Odoo ir.rule filters ORM queries, including generated SQL. It does not configure PostgreSQL row-level security. Never grant app users database credentials. Restrict native project administration and user provisioning to trusted administrators.

## Install on a disposable instance first

This is a parallel Odoo 18 Community port. Install only on version 18. Run `scripts/pull_full_stack.sh` on Linux/macOS or `scripts/pull_full_stack.ps1` on Windows to check out the shallow `18.0` upstream branches and install their Python requirements into `runtime/venv`. Keep these runtime checkouts and data outside Git. Set `ODOO_HOME` to `runtime/odoo`, `ODOO_PYTHON` to `runtime/venv/bin/python` (or `runtime/venv/Scripts/python.exe` on Windows), and set ODOO_CONF and ODOO_DB. Use an unprivileged PostgreSQL owner and a private configuration file with database settings and a random master password.

```bash
addons="$ODOO_HOME/addons,$PWD/oca_addons/sign,$PWD/oca_addons/account-financial-reporting,$PWD/oca_addons/reporting-engine,$PWD/oca_addons/server-ux,$PWD/oca_addons/helpdesk,$PWD/oca_addons/knowledge,$PWD/oca_addons/server-tools,$PWD/custom_addons"
"$ODOO_PYTHON" "$ODOO_HOME/odoo-bin" -c "$ODOO_CONF" -d "$ODOO_DB" --addons-path="$addons" --without-demo=all -i mep_suite --stop-after-init
"$ODOO_PYTHON" "$ODOO_HOME/odoo-bin" -c "$ODOO_CONF" -d "$ODOO_DB" --addons-path="$addons" --http-interface=127.0.0.1
```

Set the base administrator password before exposing any network interface. In Settings → Users give the migration operator Settings and FieldHub Admin. Give each other user exactly one FieldHub role and the appropriate internal or portal user type. Review inherited native groups before granting access to Sales, Purchase or Attendance. FieldHub does not take away existing native permissions. Only enable the intended company. Create a project with an explicit company, assign FieldHub members and restrict native project visibility. Projects without members retain native project access rules. Client, Consultant and Subcontractor are deliberately read-only on the published registers. SiteSupervisor and Worker are included alongside the requested nine roles. Review the ACL CSVs and global rules in each security directory before onboarding users. Portal access is at /my/fieldhub.

## Rehearse a cutover

1. Stop legacy writes. Make a consistent SQLite backup including committed WAL data using SQLite's backup command. Separately back up external files and the target PostgreSQL database and matching Odoo filestore. Restore these copies into isolated systems and check their contents before proceeding.
2. Run the first command below. It reads six tables and checks references and inline attachments. Inspect TABLES in the script for the exact field allowlist. Check printed counts against the source. It loads the whole snapshot in memory. Test large files against the target request and memory limits.
3. For the second command supply ODOO_URL (HTTPS or HTTP loopback), ODOO_DB, ODOO_LOGIN and ODOO_API_KEY from a private environment. Use a temporary API key for the operator. Keep the same source ID and namespace option for retries. Namespace prefixes legacy logins to avoid collisions such as admin.
4. Compare counts, attachments, project members, contract quantities and daily notes. Login credentials, sessions and publication status are excluded. Review roles, reset credentials and activate approved users individually. Republish approved documents explicitly. Revoke the temporary key.
5. The receipt stores the source digest and ID mappings. An identical replay is skipped. Changed data under the same ID is rejected. To roll back, stop the target and restore the matching pre-import database and filestore together, then resume the legacy service. Never retry under a new ID in the same populated database.

```bash
python migrate_sqlite_to_odoo.py mep_pm.db --source fieldhub-legacy --namespace-logins
python migrate_sqlite_to_odoo.py mep_pm.db --source fieldhub-legacy --namespace-logins --apply
```

## Operating notes

- Use the BOQ importer with UTF-8 CSV or the active XLSX sheet, maximum 8 MB and 10,000 rows. Start with item_number,description,unit,tender_quantity,tender_rate. A variation must pass review and approval and have a confirmed linked purchase order before advancing to PO. Paid is a workflow state only. It does not post payments.
- Save a PDF in Documents first. Open the saved file, draw and save the marked first sheet separately. Replacing the source clears that sheet. Any edit withdraws publication. Use a separate portal account to verify visibility.
- Assign an active employee to a site and link the employee to the login. GPS relies on device-provided coordinates. Close open shifts before approving a payroll period. Payroll uses verified site attendance, approved paid leave, employee compensation profiles and configured accounting accounts. Review jurisdiction-specific statutory profiles before use; no statutory rates are preconfigured.
- Business Apps scheduling prevents overlapping assignments per employee and provides draft, scheduled, in-progress, completed and cancelled states. HR appraisals expose manager ratings only to HR/Admin; referrals are private to the referrer and HR and are deduplicated by job and normalized email. Campaigns use a sandbox transport that records previews only; no email, SMS, WhatsApp or social post is sent externally. Spreadsheet reports export project analytic activity, payroll summaries or warehouse movements as XLSX; this is not an interactive formula editor or an Enterprise spreadsheet replacement.
- Business reports require an allowed company, and their XLSX attachments inherit the parent report's access rules. Formula-like user text is emitted as literal spreadsheet text.
- Engineering references and planning work locally. Review extracted text and select candidates before creating tasks. Scans require preprocessing. For optional remote requests install google-genai in a compatible environment and set GEMINI_API_KEY and optionally GEMINI_MODEL. Leave the key absent until outbound project data has been authorised. Review model suggestions with a qualified engineer.
- The backend title, login, favicon, promotion footer and selected portal surfaces use FieldHub. Review other native screens, reports, mail templates and upsell prompts before distribution.

## Mobile HTTP contract

Route /api to the same Odoo instance and restrict database selection at the proxy. Use TLS, request size limits and login throttling. Send JSON POST /api/auth/login with username and password. Use the returned token as Authorization Bearer for GET /api/me and POST /api/auth/logout. Credentials expire after eight hours. MFA challenges require browser sign-in. Mobile sessions are private with no direct model ACL by design.

See REGISTERS in mep_mobile_bridge/controllers/api.py for field mappings. Registers support collection GET with project_id and offset (500 maximum per page), GET by ID, POST, PUT by ID and DELETE by ID subject to permissions. Supported resources include projects, tasks, documents, change_orders, boq, dailylogs, punchlist, rfis, submittals, ncrs, safety_incidents, risks, commissioning, handover, sites and site_instructions. Additional operations include publish/withdraw, change transitions, instruction stages and attendance GPS punches. IDs are Odoo IDs. This is a subset of the original TypeScript contract. Keep existing clients on their original server until device testing and route parity are complete.

## Verification

Run the install command above against a fresh database with --test-tags /mep_suite added. For upgrades use -u with all seven addon names. For the two optional HTTP scripts use a disposable loopback database with a local admin login, FieldHub Admin role and temporary password in ODOO_API_KEY (the mobile and browser tests need password authentication). Set FIELDHUB_TEST_DISPOSABLE=1 and the other ODOO variables above. Run python tests/odoo18_smoke.py then python tests/odoo18_browser.py. The browser check needs Playwright, Chromium and reportlab. Optionally point ERP_CHROME to a Chromium executable. Both tests create records. Never point them at production.

## Notices

Addon manifests declare LGPL-3. See licenses for upstream notices. The local PDF.js scripts come from public/vendor/pdfjs under Apache-2.0. jsPDF 4.2.1 comes from public/vendor/jspdf with its MIT notice and bundled notices retained inline. Engineering data is derived from the repository's mep_brain.ts. Preserve the upstream copyright and licence notices when redistributing. No Enterprise code is included.

## Payroll and campaign release checks

Back up PostgreSQL and the matching filestore together. Rehearse upgrades on a copy. Install the Odoo 18 dependencies, including base_iban, then upgrade mep_workforce, mep_mobile_bridge, mep_business_apps and mep_suite together. Before upgrading, reconcile any overlapping historical payslips. Installation stops on overlap and never deletes posted records. Check the owning company of legacy campaign records before enabling scheduled jobs.

Use FieldHub Admin plus accounting posting permissions for payroll approval. Period dates and daily cutoffs are UTC. Each closed site shift needs stored entry and exit coordinates. Historical shifts without exit evidence require manual review. A project filter selects employees working there and includes their other sites in the same period. Run company-wide batches to include salaried employees without project hours. These costs remain company overhead. Monthly pay and allowances require full calendar months. Resolve leave and shifts crossing boundaries before approval. Validate the configured employer percentage, employee deductions, leave and overtime policy locally before use.

The journal posts the wage and employer expense and creates project analytics from those same debit lines. Allocate by worked hours with currency rounding. Bank downloads require an approved, unreversed posting and the same trusted employee IBAN captured at approval. Set the bank before approval. Historical statements without a snapshot require independent finance review. No funds are transferred. Validate the CSV layout with the bank before uploading.

Campaign previews remain offline. The Docker default is one cron worker. FIELDHUB_CRON_THREADS accepts 1 through 8. The worker runs due previews as their creator and defers invalid recipients for 5 to 60 minutes. Correct the contact or cancel the prepared campaign. Check scheduled actions after restart.

Run Odoo tests with --test-tags /mep_business_apps,/mep_suite and install odoo-test-helper for OCA test imports. Use only a fresh disposable database named fh_test_* for the following integration checks. Set FIELDHUB_TEST_DISPOSABLE=1. Feed tests/odoo18/payroll_race.py to odoo-bin shell once to race two approvers. For tests/odoo18/scheduler.py keep SCHEDULER_RUN fixed to a unique run ID. Run the shell fixture with SCHEDULER_STAGE=seed, start Odoo with one cron worker and wait for the scheduled campaign job to complete. Stop Odoo, run the fixture with SCHEDULER_STAGE=restart, start Odoo again, wait for the second job and run SCHEDULER_STAGE=verify. These fixtures commit synthetic records.
