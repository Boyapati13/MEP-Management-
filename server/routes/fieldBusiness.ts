import { createHash } from "node:crypto";
import type { Request } from "express";
import { db } from "../db/connection";
import { check, transaction, owner } from "./siteStores";
import { readCsv } from "./listUpload";
import { writeAudit } from "../services/auditService";
import { workbook } from "../../src/utils/sheets";

const editable = [
  "customers",
  "vendors",
  "products",
  "pipeline",
  "quotes",
  "orders",
  "invoices",
  "bills",
];
const stages = ["New", "Qualified", "Proposal", "Won"].map((name, i) => ({
  name,
  id: i + 1,
  is_won: i === 3,
}));
type Data = Record<string, unknown>;
type Cell = number | string | [number, string];
type Row = Record<string, Cell> & { id: number };

function identity(kind: string, value: Record<string, Cell>) {
  const clean = (v: Cell | undefined) => String(v ?? "").trim().replace(/\s+/g," ").toLowerCase();
  const link = (v: Cell) => Array.isArray(v) ? v[0] : null;
  const reference = clean(value.reference);
  const partner = link(value.partner_id);
  let parts: unknown[];
  switch (kind) {
    case "customers":
    case "vendors":
      parts = value.email ? [clean(value.email)] : [clean(value.name), clean(value.phone)];
      break;
    case "products":
      parts = [value.kind, clean(value.name)];
      break;
    case "pipeline":
      parts = [partner, clean(value.name), reference || value.created_day];
      break;
    default:
      parts = reference ? [partner, "ref", reference] :
        [partner, "draft", value.date_order || value.invoice_date, link(value.product),
         value.quantity, value.unit_price, value.vat_percent, link(value.opportunity_id)];
  }
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function initBusiness() {
  db.exec(`CREATE TABLE IF NOT EXISTS business_records (
 id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, kind TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), actor TEXT NOT NULL, created_at TEXT NOT NULL,
 source_order INTEGER REFERENCES business_records(id), UNIQUE(scope,source_order));
 CREATE INDEX IF NOT EXISTS business_list ON business_records(scope,kind,id);
 CREATE UNIQUE INDEX IF NOT EXISTS business_contact_email
 ON business_records(scope,kind,lower(json_extract(payload,'$.email')))
 WHERE kind IN ('customers','vendors') AND json_extract(payload,'$.email')<>'';
 CREATE TABLE IF NOT EXISTS business_identities (
  scope TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL,
  record_id INTEGER NOT NULL REFERENCES business_records(id) ON DELETE CASCADE,
  PRIMARY KEY(scope,kind,digest));
 CREATE TABLE IF NOT EXISTS business_migrations (name TEXT PRIMARY KEY);`);
  // Preserve historical duplicates. Reserve their identities without changing balances.
  transaction(() => {
    if (db.prepare("SELECT 1 FROM business_migrations WHERE name='identities-v1'").get()) return;
    const insert = db.prepare("INSERT OR IGNORE INTO business_identities VALUES(?,?,?,?)");
    for (const row of db.prepare("SELECT * FROM business_records WHERE source_order IS NULL ORDER BY id").iterate()) {
      const value = JSON.parse(String(row.payload));
      if (row.kind === "pipeline") value.created_day = String(row.created_at).slice(0,10);
      insert.run(row.scope,row.kind,identity(String(row.kind),value),row.id);
    }
    db.prepare("INSERT INTO business_migrations VALUES('identities-v1')").run();
  });
}
function field(value: unknown, optional = false) {
  if (optional && (value == null || value === "")) return "";
  check(
    typeof value === "string" && value.trim() && value.length <= 160,
    "Enter a valid value up to 160 characters",
  );
  return value.trim();
}
function decimal(value: unknown, precision = 2) {
  const parts = String(value).split(".");
  check(
    (typeof value === "number" || typeof value === "string") &&
      /^\d{1,8}(\.\d+)?$/.test(String(value)) &&
      (parts[1]?.length || 0) <= precision,
    "Check the amount or quantity",
  );
  return (
    Number(parts[0]) * 10 ** precision +
    Number((parts[1] || "").padEnd(precision, "0"))
  );
}
function contact(data: Data) {
  const email = field(data.email, true).toLowerCase();
  check(!email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), "Invalid email");
  return { name: field(data.name), phone: field(data.phone, true), email };
}
function due(value: unknown) {
  const day = field(value, true);
  check(
    !day ||
      (/^\d{4}-\d{2}-\d{2}$/.test(day) &&
        Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().startsWith(day)),
    "Invalid due date",
  );
  return day;
}
function list(scope: string, org: string) {
  const views: Record<string, Row[]> = {};
  for (const kind of editable) {
    const rows = db
      .prepare(
        "SELECT id,payload FROM business_records WHERE scope=? AND kind=? ORDER BY id DESC LIMIT 200",
      )
      .all(scope, kind);
    views[kind] = rows.map((r) => ({
      id: r.id,
      ...JSON.parse(String(r.payload)),
    }));
  }
  if (org) {
    const query = (sql: string) =>
      db
        .prepare(sql + " ORDER BY 1 DESC LIMIT 200")
        .all(org) as unknown as Row[];
    views.inventory = query(
      "SELECT rowid AS id,sku,material,unit,current_stock,min_stock_level,storage_location FROM warehouse_stock WHERE owner=?",
    );
    views.people = query(
      "SELECT rowid AS id,name,employee_id,trade,status FROM workers WHERE company_id=?",
    );
    views.projects = query(
      "SELECT rowid AS id,name,client,status,start_date,end_date FROM projects WHERE id IN (SELECT project_id FROM project_companies WHERE company_id=?)",
    );
    views.tasks = query(
      "SELECT t.rowid AS id,t.title AS name,p.name AS project,t.end AS date_deadline,t.status AS state,t.progress FROM tasks t JOIN projects p ON t.project_id=p.id WHERE p.id IN (SELECT project_id FROM project_companies WHERE company_id=?)",
    );
    views.attendance = query(
      "SELECT a.rowid AS id,a.worker,a.work_date,a.punch_in,a.punch_out,a.status FROM attendance a JOIN users u ON a.user_id=u.id WHERE u.company_id=?",
    );
  }
  return views;
}
export async function fieldBusiness(req: Request, action: string, data: Data) {
  const user = req.user!,
    actor = user.user_id,
    org = owner(req);
  const scope = org ? "org/" + org : "personal/" + actor;
  if (action === "read" || action === "excel") {
    const views = list(scope, org);
    if (action === "read")
      return {
        native: true,
        personal: !org,
        company: 1,
        companies: [
          {
            id: 1,
            name: org
              ? String(
                  db.prepare("SELECT name FROM companies WHERE id=?").get(org)
                    ?.name,
                )
              : "Private workspace",
          },
        ],
        user: user.name,
        currency: "EUR",
        stages,
        writable: editable,
        sales_manager: true,
        views,
      };
    check(
      typeof data.view === "string" && Object.hasOwn(views, data.view),
      "Select a register",
    );
    const rows = views[data.view],
      columns = Object.keys(rows[0] || {}).filter((k) => k !== "write_date");
    const bytes = await workbook([
      columns,
      ...rows.map((row) =>
        columns.map((k) => (Array.isArray(row[k]) ? row[k][1] : row[k])),
      ),
    ]);
    return { file: Buffer.from(bytes).toString("base64") };
  }
  return transaction(() => {
    const now = new Date().toISOString();
    function find(kind: string, id: unknown): Row {
      check(
        typeof id === "string" || typeof id === "number",
        "Select an existing record",
      );
      const row = db
        .prepare(
          "SELECT id,payload FROM business_records WHERE scope=? AND kind=? AND id=?",
        )
        .get(scope, kind, id);
      check(row, "Record unavailable", 403);
      return { id: row.id, ...JSON.parse(String(row.payload)) };
    }
    const ref = (r: Row): [number, string] => [r.id, String(r.name)];
    function update(kind: string, row: Row) {
      const { id, ...rest } = row;
      db.prepare(
        "UPDATE business_records SET payload=? WHERE id=? AND scope=? AND kind=?",
      ).run(JSON.stringify(rest), id, scope, kind);
      writeAudit(actor, "business_records", String(id), null, action, null, {
        kind,
        state: row.state,
      });
      return { id };
    }
    function create(
      kind: string,
      values: Record<string, Cell>,
      source: number | null = null,
    ) {
      if (kind === "pipeline") values.created_day = now.slice(0,10);
      if (source === null && ["quotes","orders","invoices","bills","pipeline"].includes(kind))
        values.reference = field(data.reference,true);
      const key = identity(kind,values);
      if (source === null) check(
        !db.prepare("SELECT 1 FROM business_identities WHERE scope=? AND kind=? AND digest=?").get(scope,kind,key),
        "Matching record already exists. Review the register before submitting again.", 409);
      const id = Number(
        db
          .prepare(
            "INSERT INTO business_records(scope,kind,payload,actor,created_at,source_order) VALUES (?,?,?,?,?,?)",
          )
          .run(scope, kind, JSON.stringify(values), actor, now, source)
          .lastInsertRowid,
      );
      if (source === null)
        db.prepare("INSERT INTO business_identities VALUES(?,?,?,?)").run(scope,kind,key,id);
      if (!values.name) {
        const prefix = (
          {
            quotes: "SO",
            orders: "RFQ",
            invoices: "INV-DRAFT",
            bills: "BILL-DRAFT",
          } as Record<string, string>
        )[kind];
        return update(kind, { id, ...values, name: prefix + "-" + id });
      }
      writeAudit(actor, "business_records", String(id), null, action, null, {
        kind,
      });
      return { id };
    }
    const checkEmail = (kind: string, email: string) =>
      check(
        !email ||
          !db
            .prepare(
              "SELECT 1 FROM business_records WHERE scope=? AND kind=? AND json_extract(payload,'$.email')=?",
            )
            .get(scope, kind, email),
        "Email already in use",
      );
    if (action === "import_customers") {
      check(
        typeof data.csv === "string" && data.csv.length <= 12000,
        "Upload a CSV up to 12,000 characters",
      );
      const [header, ...lines] = readCsv(data.csv);
      check(
        header?.join(",").toLowerCase() === "name,email,phone" &&
          lines.length > 0 &&
          lines.length <= 100,
        "Expected name,email,phone and 1–100 customers",
      );
      const seen = new Set<string>();
      const preview = lines.map((r) => {
        check(
          r.length === 3 && r[1],
          "Each customer needs an email and three columns",
        );
        const item = contact({ name: r[0], email: r[1], phone: r[2] });
        check(!seen.has(item.email), "Duplicate email in CSV");
        seen.add(item.email);
        checkEmail("customers", item.email);
        return item;
      });
      const token = createHash("sha256")
        .update(JSON.stringify([scope, actor, data.csv]))
        .digest("hex");
      if (data.confirm === undefined) return { preview, token };
      check(data.confirm === token, "Preview changed");
      for (const item of preview) create("customers", item);
      return { created: preview.length };
    }
    if (action === "customers" || action === "vendors") {
      const item = contact(data);
      checkEmail(action, item.email);
      return create(action, item);
    }
    if (action === "products") {
      check(
        data.kind === "service" || data.kind === "goods",
        "Select a product type",
      );
      return create(action, {
        name: field(data.name),
        kind: data.kind,
        list_price: decimal(data.price) / 100,
        currency_id: [1, "EUR"],
      });
    }
    if (action === "pipeline")
      return create(action, {
        name: field(data.name),
        partner_id: ref(find("customers", data.partner)),
        expected_revenue: decimal(data.amount) / 100,
        stage_id: [1, stages[0].name],
        date_deadline: due(data.due),
      });
    if (action === "move") {
      const row = find("pipeline", data.id),
        stage = stages.find((s) => s.id === data.stage);
      check(stage, "Invalid stage");
      row.stage_id = [stage.id, stage.name];
      return update("pipeline", row);
    }
    if (action === "confirm_quote" || action === "invoice_order") {
      const order = find("quotes", data.id);
      check(data.confirmed === true, "Confirmation required", 403);
      check(data.version === order.write_date, "Refresh the order");
      if (action === "confirm_quote") {
        check(order.state === "draft", "Already confirmed");
        return update("quotes", {
          ...order,
          state: "sale",
          invoice_status: "to invoice",
          write_date: now,
        });
      }
      check(
        order.state === "sale" && order.invoice_status === "to invoice",
        "Nothing to invoice",
      );
      const {
        id,
        name,
        state,
        date_order,
        invoice_status,
        write_date,
        ...line
      } = order;
      update("quotes", {
        ...order,
        invoice_status: "invoiced",
        write_date: now,
      });
      return create(
        "invoices",
        {
          ...line,
          source: String(name),
          state: "draft",
          invoice_date: now.slice(0, 10),
        },
        id,
      );
    }
    check(
      ["quotes", "orders", "invoices", "bills"].includes(action),
      "Use the existing FieldHub project and task screens",
    );
    const partner = find(
      ["orders", "bills"].includes(action) ? "vendors" : "customers",
      data.partner,
    );
    const product = find("products", data.product);
    const price = decimal(data.price),
      qty = decimal(data.qty, 3),
      rate = decimal(data.vat);
    check(
      qty > 0 && rate <= 10000 && Number.isSafeInteger(qty * price),
      "Check price, quantity and VAT",
    );
    const net = Math.round((qty * price) / 1000);
    check(net <= 9999999999, "Line total exceeds the limit");
    const vat = Math.round((net * rate) / 10000);
    const values: Record<string, Cell> = {
      partner_id: ref(partner),
      product: ref(product),
      quantity: qty / 1000,
      unit_price: price / 100,
      net: net / 100,
      vat_percent: rate / 100,
      vat: vat / 100,
      amount_total: (net + vat) / 100,
      currency_id: [1, "EUR"],
      state: "draft",
      write_date: now,
    };
    values[
      action === "orders" || action === "quotes" ? "date_order" : "invoice_date"
    ] = now.slice(0, 10);
    if (action === "quotes") {
      values.invoice_status = "pending";
      values.opportunity_id = "";
      if (data.lead) {
        const lead = find("pipeline", data.lead);
        check(
          Array.isArray(lead.partner_id) && lead.partner_id[0] === partner.id,
          "Customer mismatch",
        );
        values.opportunity_id = ref(lead);
      }
    }
    return create(action, values);
  });
}
