# FieldHub API

At 707de91 the browser uses the Odoo session. GET /fieldhub/api/workspace accepts optional project and supplies current company, role labels, project choices, task counts, CSRF token and readable registers. GET /fieldhub/api/register/{key} accepts project, page (zero based), q and task_filter. It returns up to 100 rows and the matching total. Task filters include open, mine, done and overdue. Cancelled and unlinked tasks are excluded.

POST /fieldhub/api/create/{key} takes form data with csrf_token and name. Project creation uses detail for client. Other creates require project. Tasks and RFIs accept due. Snags and incidents use detail for location, daily logs use it for weather. Site records accept notes. Task creation assigns the current user. This is not a replay-safe mobile API. Never automatically retry a timed-out write.

The [407 static route candidates](docs/routes.txt) include mounted fragments and call sites. Endpoint-by-endpoint compatibility, pagination across calendar months, and duplicate-submission protection remain incomplete.
