# Odoo task cycle query

The query in `task_cycle.sql` is adapted from `Model._has_cycle` in Odoo Community 20.0 at commit `ef61dbd2e967a67f3e094a4bdbf1d054d92f99ee`. See [upstream source](https://github.com/odoo/odoo/blob/ef61dbd2e967a67f3e094a4bdbf1d054d92f99ee/odoo/orm/models.py) and the included [LICENSE](LICENSE) and [COPYRIGHT](COPYRIGHT).

FieldHub adapted the SQL on 2026-12-13 for SQLite. It starts at the proposed dependency, follows edges within that project, recognizes older FieldHub column names, and excludes the saved link when replacing it. FieldHub keeps validation and the subsequent write in one transaction.

Production builds package the SQL and notices under `dist/third-party/odoo`. A compatible replacement query can be installed there without recompiling the server. It takes the predecessor task ID, successor task ID, project ID, and replaced dependency ID in that order. It returns a row when the proposed dependency closes a loop.
