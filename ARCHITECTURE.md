# FieldHub runtime

707de91 introduces src/workspace/main.tsx and bundles it into mep_core with Vite and Tailwind. The browser reuses the 1.6.2 route catalogue, calendar and day utility. The root route in mep_suite redirects to /fieldhub. Internal members get the React application, while portal identities keep their publication view. The native web login establishes the Odoo session. Technical maintenance remains subject to native Odoo permissions.

Read requests and CSRF-protected form submissions use request.env inside the selected company. Only Odoo writes PostgreSQL. The client stores appearance choices locally and does not start Node, SQLite or a second auth service. Rebuild with npm ci followed by npm run build:workspace. Include generated JS and CSS in the package. Upgrade existing Odoo databases after taking a backup to load the new QWeb template.

The original App.tsx and internal layout remain available for reference. Their retired REST and realtime endpoints are incompatible with this session contract. Full component reuse and native mobile integration remain open.
