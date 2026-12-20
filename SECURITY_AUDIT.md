# Security review

707de91 uses native session authentication. Register handlers do not accept user-supplied ORM models, field lists or executable domains. Reads use current-company domains and record rules. Creates require a CSRF token and ORM create access. QA rejected an unknown register, a missing token, a disallowed payroll write and an inaccessible project. Loopback-only publishing was retained.

Open work includes all-role API tests, direct native action access review, session expiry, mandatory password changes, MFA enrolment, repeat submissions, file content controls, and independent review. Docker administrators can inspect environment settings. No secrets, dumps or customer spreadsheets belong in source control. The upgrade warned about restricted internal models without access CSV grants. Do not grant general access to suppress warnings.
