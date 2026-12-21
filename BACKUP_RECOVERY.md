# Backup and restore

Before 707de91 the local backup folders FieldHub-backup-20261220-213747 and FieldHub-backup-20261220-215910 were created alongside the checkout. Both contain database.dump, files.tgz and checksums.csv. The second snapshot was taken with the application stopped. Keep archives private. The previous image is tagged fieldhub-rollback:e98636d.

Verify hashes before use. Restore a dump with pg_restore -e to a new database owned by orbit_app and extract the matching filestore into a new volume under the new database name. Use a matching application image with cron disabled and a loopback-only port. Verify counts, company scope, attachment bytes and financial controls before any cutover. Never overwrite the source database.

The first backup was restored and upgraded on fh_ui_162. The second has been archived and listed. Off-device recovery, all attachment contents, complete ledger reconciliation and a clean Windows restore remain pending.

5f02e1b verified all 679 stored non-asset references against their content hashes in each environment, representing 540 unique files in each volume. No file was missing or mismatched. Generated bundles and binary content held inside PostgreSQL require separate checks.
