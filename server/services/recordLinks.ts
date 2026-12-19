import type { DatabaseSync } from "node:sqlite";
import { check } from "../routes/siteStores";

// Prefer the durable worker reference. Historical punches may have only a user.
// Resolve those only when the project and user identify exactly one employee.
export const attendanceWorker = `w.id=COALESCE(NULLIF(a.worker_id,''),(
  SELECT min(x.id) FROM workers x WHERE x.user_id=a.user_id
  AND (x.project_id=a.project_id OR x.project_id IS NULL) HAVING count(*)=1))`;

export function projectPackage(
  db: DatabaseSync,
  project: string,
  task?: string,
  selected?: string,
) {
  let link = selected || null;
  if (task) {
    const row = db
      .prepare("SELECT work_package_id FROM tasks WHERE id=? AND project_id=?")
      .get(task, project);
    check(row, "Invalid project task");
    const assigned = row.work_package_id ? String(row.work_package_id) : null;
    check(
      !assigned || !link || assigned === link,
      "Task belongs to another work package",
      409,
    );
    link = assigned || link;
  }
  if (link)
    check(
      db
        .prepare("SELECT 1 FROM work_packages WHERE id=? AND project_id=?")
        .get(link, project),
      "Invalid project package",
    );
  return link;
}

// Earlier versions recorded a cancelled transfer back to the main warehouse
// as a crew return. Keep the audit trail but exclude the compensating entry.
export const crewReturns = `movement_type='RETURN' AND NOT (
  notes IS 'Warehouse return cancelled' AND EXISTS (
    SELECT 1 FROM material_returns r WHERE r.ref=stock_movements.reference_no AND r.state='Cancelled'
  ))`;

// Both receipt URLs and the supplier approval use the same order states.
export function issuedOrder(status: unknown) {
  return /^(approved|ordered|issued|sent|confirmed|in transit|partial|partially received|partial \/ missing|missing \/ discrepancy|received|delivered|completed)$/i.test(
    String(status).trim(),
  );
}
export function checkSupplierInvoice(
  db: DatabaseSync,
  org: string,
  supplier: string,
  number: string,
  ignore?: string,
) {
  if (!org || !number) return;
  const project = db
    .prepare(
      `SELECT 1 FROM vendor_bills WHERE owner=? AND state!='Rejected'
    AND trim(supplier)=trim(?) COLLATE NOCASE AND trim(number)=trim(?) COLLATE NOCASE AND id<>?`,
    )
    .get(org, supplier, number, ignore || "");
  check(!project, "Invoice already recorded in project bills", 409);
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_schema WHERE name='business_records'")
      .get()
  )
    return;
  const office = db
    .prepare(
      `SELECT 1 FROM business_records WHERE scope=? AND kind='bills'
    AND trim(json_extract(payload,'$.partner_id[1]'))=trim(?) COLLATE NOCASE
    AND trim(json_extract(payload,'$.reference'))=trim(?) COLLATE NOCASE`,
    )
    .get("org/" + org, supplier, number);
  check(!office, "Invoice already recorded in vendor bills", 409);
}
