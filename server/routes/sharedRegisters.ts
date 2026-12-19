import {attendanceWorker} from "../services/recordLinks";
import { db } from "../db/connection";
import { workbook } from "../../src/utils/sheets";

// The FieldHub session determines the organisation. Never join on names or SKUs
// from a different system. Company-less workers require an unambiguous owner.
const project =
  "SELECT project_id FROM project_companies WHERE company_id=$org";
const worker = `(w.company_id=$org OR (w.company_id IS NULL AND w.project_id IN (${project})
  AND NOT EXISTS(SELECT 1 FROM project_companies pc WHERE pc.project_id=w.project_id AND pc.company_id<>$org)))`;
export const workerTimeScope = `wta.project_id IN (${project}) AND ${worker}`;
const stock = `FROM warehouse_stock i LEFT JOIN
  (SELECT item_id,sum(quantity) reserved FROM site_reservations GROUP BY item_id) s
  ON i.id=s.item_id WHERE i.owner=$org`;

const registers = {
  inventory: `SELECT i.rowid id,i.sku,i.material,i.unit,i.current_stock,
    coalesce(s.reserved,0) reserved,round(i.current_stock-coalesce(s.reserved,0),9) available,
    i.min_stock_level,i.storage_location ${stock}`,
  projects: `SELECT rowid id,name,client,status,start_date,end_date
    FROM projects WHERE id IN (${project})`,
  packages: `SELECT wp.rowid id,wp.code,wp.name,p.name project,wp.status,wp.target_date,
    count(t.id) tasks,coalesce(sum(CASE WHEN t.progress=100 OR t.status='Completed' THEN 1 ELSE 0 END),0) completed
    FROM work_packages wp JOIN projects p ON p.id=wp.project_id
    LEFT JOIN tasks t ON t.work_package_id=wp.id AND t.project_id=wp.project_id
    WHERE wp.project_id IN (${project}) GROUP BY wp.id`,
  tasks: `SELECT t.rowid id,t.title name,p.name project,t.end date_deadline,t.status state,t.progress,
    t.trade,t.assignee,wp.name work_package FROM tasks t JOIN projects p ON t.project_id=p.id LEFT JOIN work_packages wp ON wp.id=t.work_package_id AND wp.project_id=p.id WHERE p.id IN (${project})`,
  people: `SELECT w.rowid id,w.id worker_ref,w.name,w.employee_id,w.trade,w.status,p.name project
    FROM workers w LEFT JOIN projects p ON w.project_id=p.id AND p.id IN (${project}) WHERE ${worker}`,
  attendance: `SELECT a.rowid id,coalesce(w.name,a.worker) worker,p.name project,a.work_date,a.punch_in,a.punch_out,a.status
    FROM attendance a JOIN projects p ON p.id=a.project_id LEFT JOIN users u ON a.user_id=u.id LEFT JOIN workers w ON ${attendanceWorker}
    WHERE (${worker} OR (w.id IS NULL AND u.company_id=$org)) AND a.project_id IN (${project})`,
  leave: `SELECT l.rowid id,u.name,p.name project,l.start_date,l.end_date,l.days_requested,l.status
    FROM leave_requests l JOIN users u ON u.id=l.user_id JOIN projects p ON p.id=l.project_id
    WHERE u.company_id=$org AND l.project_id IN (${project})`,
  timesheets: `SELECT a.rowid id,w.name,p.name project,a.work_date,t.title task,wp.name work_package,a.hours,a.status,at.punch_in,at.punch_out
    FROM worker_time_allocations a JOIN workers w ON w.id=a.worker_id JOIN projects p ON p.id=a.project_id
    LEFT JOIN tasks t ON t.id=a.task_id AND t.project_id=p.id
    LEFT JOIN work_packages wp ON wp.id=coalesce(a.work_package_id,t.work_package_id) AND wp.project_id=p.id
    LEFT JOIN attendance at ON at.id=a.attendance_id AND at.project_id=p.id AND at.work_date=a.work_date
      AND (at.worker_id=w.id OR (at.worker_id IS NULL AND at.user_id=w.user_id)) WHERE ${worker} AND a.project_id IN (${project})`,
  transfers: `SELECT o.rowid id,o.id name,p.name project,o.job_ref,o.destination,o.recipient,o.state,o.created_at
    FROM site_orders o JOIN projects p ON p.id=o.project_id WHERE o.owner=$org AND p.id IN (${project})`,
  projectStock: `SELECT i.rowid id,p.name project,i.sku,i.material,i.unit,i.current_stock,i.storage_location
    FROM inventory_items i JOIN projects p ON i.project_id=p.id WHERE p.id IN (${project})`,
  projectOrders: `SELECT o.rowid id,o.po_number name,p.name project,o.vendor,o.description,o.amount,o.currency,o.status
    FROM purchase_orders o JOIN projects p ON p.id=o.project_id WHERE p.id IN (${project})`,
  projectBills: `SELECT b.rowid id,b.number name,p.name project,b.supplier,b.due,b.state,b.currency,
    (b.net+b.vat)/100.0 gross,coalesce((SELECT sum(cents) FROM vendor_payments WHERE bill=b.id),0)/100.0 paid
    FROM vendor_bills b JOIN projects p ON p.id=b.project_id WHERE b.owner=$org AND b.project_id IN (${project})`,
};
export type Register = keyof typeof registers;
export const isShared = (key: unknown): key is Register =>
  typeof key === "string" && Object.hasOwn(registers, key);
export function sharedViews(org: string) {
  if (!org) return {};
  return Object.fromEntries(
    Object.entries(registers).map(([key, sql]) => [
      key,
      db.prepare(sql + " ORDER BY 1 DESC LIMIT 200").all({ $org: org }),
    ]),
  );
}
export function operationalSummary(org: string) {
  const count = (sql: string) =>
    Number(db.prepare("SELECT count(*) n " + sql).get({ $org: org })?.n);
  return {
    tasks: count(`FROM tasks WHERE project_id IN (${project})`),
    people: count(`FROM workers w WHERE ${worker}`),
    inventory: count("FROM warehouse_stock WHERE owner=$org"),
    projectOrders: count(
      `FROM purchase_orders WHERE project_id IN (${project})`,
    ),
  };
}
export async function sharedExcel(org: string, key: Register) {
  const query = db.prepare(registers[key] + " ORDER BY 1 DESC LIMIT 200");
  const rows = query.all({ $org: org });
  const columns = query
    .columns()
    .map((c) => c.name)
    .filter((k) => k !== "id" && k !== "worker_ref");
  const bytes = await workbook([
    columns,
    ...rows.map((row) =>
      columns.map((k) => {
        const v = row[k];
        return typeof v === "number" ? v : String(v ?? "");
      }),
    ),
  ]);
  return { file: Buffer.from(bytes).toString("base64") };
}

const timeMember = `${worker} AND $pid IN (${project}) AND
   (w.project_id IS NULL OR w.project_id=$pid OR EXISTS (
      SELECT 1 FROM worker_assignments a WHERE a.worker_id=w.id AND a.project_id=$pid AND a.status='Active'))`;

export function companyTimeAccess(org: string, pid: string, wid: string) {
  return !!db.prepare(`SELECT 1 FROM workers w WHERE w.id=$wid AND ${timeMember}`)
    .get({$org:org,$wid:wid,$pid:pid});
}

// Form choices use the selected project, independent of the 200-row register window.
export function timeOptions(org:string,pid:string) {
  const values={$org:org,$pid:pid};
  const people=db.prepare(`SELECT w.id,w.name,w.employee_id,w.trade FROM workers w
    WHERE ${timeMember} ORDER BY w.name,w.employee_id,w.id`).all(values);
  const tasks=db.prepare(`SELECT t.id,t.title,t.wbs_code,wp.name package FROM tasks t
    LEFT JOIN work_packages wp ON wp.id=t.work_package_id AND wp.project_id=t.project_id
    WHERE t.project_id=$pid AND t.project_id IN (${project}) AND coalesce(t.is_summary,0)=0
    ORDER BY t.wbs_code,t.title,t.id`).all(values);
  return {people,tasks};
}
