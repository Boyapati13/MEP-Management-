# FieldHub experience plan

## What counts as 9/10

The previous 6.5/10 was a design review estimate. Establish a measured baseline before comparing releases. Use the same tasks, data and devices for the baseline and retest. A release must meet all of these targets to claim 9/10.

- At least 90% of assigned tasks completed without hints in each role.
- Median ease rating of at least 9/10 in each role. Ask “How easy was that task?” immediately after each task, from 1 (very difficult) to 10 (very easy).
- At least 90% of successful runs meet the task time targets below. Include navigation and waits. Exclude external approval delays.
- No unresolved critical failures. Examples include wrong job, double issue, incorrect totals, lost signed receipt, exposure to an unauthorised user or a blocked core task.

## Delivery sequence

| Order | Work | Acceptance check |
| --- | --- | --- |
| 1 | Warehouse and mobile delivery | Filter live requests, open an order directly from a posting, validate actual quantities before signing, show only the remaining balance on redelivery. |
| 2 | Project manager and site engineer | Give each role a short list of today's priorities with links to the exact task, blocker or approval. Keep job and filters when returning. |
| 3 | Setup and planning | Review contract, BOQ and specification revisions before generating scope. Trace each task to a line and reconcile import totals before approval. |
| 4 | Commercial and management | Reconcile job issues, returns, commitments, certified work and changes by currency. Link every total to records and keep different cost types separate. |
| 5 | Client and subcontractor | Test scoped approvals, document sharing, replies and changes using separate accounts and two companies. |
| 6 | Field validation | Run the tasks below with real users, fix recurring slow steps and retest. Keep the score unverified until the gates above pass. |

At every step, use concise labels and one primary action. Check keyboard navigation, touch input, narrow screens, large lists, empty results, stale data and connection failures. Keep test data out of live jobs.

## Observation checklist

Use a disposable organisation with two jobs, similar order references, two receipts for one order, a revised document, and a duplicate import. Rotate the task order. Start each timed task from the role's normal home screen.

| Role | Task and observable result | Target |
| --- | --- | --- |
| Warehouse | Find a request among 30, verify the job and reserve two lines | 45 s |
| Warehouse | Trace a posting to its exact signed receipt | 20 s |
| Employee | Confirm 3 of 4 items and sign on a phone. One stays open | 45 s |
| Site engineer | Request two materials for a named job and recipient | 60 s |
| Project manager | Find an overdue task and assign an owner | 45 s |
| Administrator | Preview an employee sheet and identify a duplicate without saving it | 60 s |
| Commercial manager | Trace a job cost to a material issue and verify the currency | 45 s |
| Director | Identify the most overdue job and open the responsible task | 45 s |
| Client | Review and approve the correct shared revision | 60 s |
| Subcontractor | Find assigned work and submit progress evidence | 60 s |

Run at least five independent sessions per role for the initial pilot. Record release, anonymous participant code, role, device, task, elapsed seconds, completion, hints, wrong turns, ease rating and failure notes. Report counts alongside percentages. Never record signatures, names, credentials or customer files in observation notes.

Automated tests establish that workflows operate as designed. Human results must be recorded separately.
