# Duplicate prevention

At 707de91 server.ts still fails before opening SQLite. The Windows preview uses one Odoo session and one operational database. The intentionally isolated QA copy uses a separate database and filestore, with scheduled work disabled. No historical workflows, assets or licence files were deleted.

At 6fd2214 all six forms use a UUIDv4 retained while a form remains open. The company, user and request ID are bound by the existing unique submission ledger. Six repeated submissions returned conflict. Two simultaneous authenticated requests for one task produced one row. A new form generates a fresh identity, so separate submissions with different IDs still need business-level validation. Offline retry persistence remains pending. Reconcile inventory valuation, invoice cost recognition, labour allocations and payments on representative data before retiring the legacy fixture.
