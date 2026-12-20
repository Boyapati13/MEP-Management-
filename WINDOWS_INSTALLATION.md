# Local startup

30acc9c adds an installed-container path to Start FieldHub.cmd. Double-click it in the checkout. It recognises the encrypted settings, checks the local Docker Desktop Linux engine and named volumes, starts the existing containers, checks database readiness and opens http://127.0.0.1:8069/fieldhub. The default login is the administrator chosen at installation. Keep credentials and their Windows profile private.

The initial Windows PowerShell script invocation was blocked by local policy. The installed-container command worked without changing execution policy. Fresh provisioning requires an allowed PowerShell runtime. Verify cold boot separately. Recovery must preserve both named volumes and original credentials. Never remove volumes to fix a launch failure.
