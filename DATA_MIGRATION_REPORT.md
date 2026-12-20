# Migration evidence

The 707de91 rollout retained fieldhub_preview. Before changes, a PostgreSQL custom dump was restored into fh_ui_162 and a separate filestore volume. The 905 non-asset attachment metadata rows had matching ordered checksum aggregates. The two additional preview records were generated web assets. The preview contained no accounting entries or QA projects after rollout.

The expected local MEP-FieldHub/mep_pm.db was absent and the workspace scan found no customer SQLite file. Railway listed no service backups for mep-server. Several scheduling spreadsheets were found but no authoritative revision was identified. No customer data was imported or archived. Obtain a checkpointed database with attachments, a revision manifest, and opening control totals before running reconciliation. A preview restore does not demonstrate customer migration.

The owner will supply a checkpointed database and attachments. Do not select one of the local project schedules as an authoritative replacement.
