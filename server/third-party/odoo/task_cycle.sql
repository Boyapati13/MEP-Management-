-- SPDX-License-Identifier: LGPL-3.0-only
-- Adapted on 2026-12-13 from Odoo's Model._has_cycle.
-- Source https://github.com/odoo/odoo/blob/ef61dbd2e967a67f3e094a4bdbf1d054d92f99ee/odoo/orm/models.py
-- See the accompanying COPYRIGHT and NOTICE.md.
WITH RECURSIVE __reachability AS (
    SELECT ? AS source, ? AS destination
UNION
    SELECT r.source, next_task.id
    FROM __reachability r
    JOIN dependencies d ON d.project_id = ?
        AND (d.predecessor_task_id = r.destination OR d.predecessor_id = r.destination)
    JOIN tasks next_task ON next_task.project_id = d.project_id
        AND (next_task.id = d.task_id OR next_task.id = d.successor_id)
    WHERE d.id IS NOT ?
)
SELECT 1 FROM __reachability
WHERE source = destination
LIMIT 1
