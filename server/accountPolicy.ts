import { ROLE_PERMS } from "./config/constants";
import { db } from "./db/connection";

export function validRole(role: unknown): role is string {
  return typeof role === "string" && Object.prototype.hasOwnProperty.call(ROLE_PERMS, role);
}

export function validPassword(password: unknown): password is string {
  return typeof password === "string" && password.trim().length >= 12;
}

// Email and username share a single login field, so check both columns.
export function loginTaken(username: string, email = "", except = "") {
  return db.prepare(`
    SELECT 1 FROM users WHERE id <> ? AND (
      LOWER(username) IN (LOWER(?), LOWER(?)) OR
      LOWER(NULLIF(TRIM(email), '')) IN (LOWER(?), LOWER(?))
    ) LIMIT 1
  `).get(except, username.trim(), email.trim(), username.trim(), email.trim());
}

export function accountWrite<T>(write: () => T): T {
  db.exec("SAVEPOINT provision_account");
  try {
    const result = write();
    db.exec("RELEASE provision_account");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO provision_account; RELEASE provision_account");
    throw error;
  }
}
