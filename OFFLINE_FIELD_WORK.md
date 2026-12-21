# Offline field work

Sign in while connected. The Windows application uses loopback. The Android launcher needs a trusted HTTPS address reachable from the phone and opens the phone's browser. The laptop's 127.0.0.1 address refers to the phone itself on Android.

While a workspace is open, a network disconnect changes the save button on supported new records to **Save on device**. This applies to snags, tasks, daily logs, RFIs, incidents, inspections, field notes, NCRs, risks, actions and decisions. Photo uploads travel with the draft. Wait for the saved-on-device confirmation. No offline edits, financial postings, project imports or clock punches are supported.

Use a private device and browser profile. Pending drafts and photos use local IndexedDB storage. They are not encrypted separately from the browser profile. Do not clear browser data or uninstall the browser with pending work. Private browsing and device storage pressure can remove drafts. The queue does not save credentials or CSRF tokens.

Reconnect and open FieldHub with the same account, database, company, browser profile and server address. The workspace checks the active session, refreshes the CSRF token and submits drafts. The server checks authorization and project access. Repeated delivery of a saved submission ID is acknowledged without creating another record. An unsuccessful draft stays local for retry. Check the register before re-entering work. If the connection drops during an online save, verify the record when online before retrying.

Background Sync is requested where available. Android power management and browser settings can prevent background delivery. Reopen FieldHub to confirm. The offline restart page has no cached account data and requires a connection before you can open a fresh workspace.
