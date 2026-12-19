import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { db } from "../db/connection";
import { authRequired } from "../middleware/auth";
import { writeAudit } from "../services/auditService";
import { check, InputError, owner, transaction } from "./siteStores";

type Line = [string, number]; // signed EUR cents, debit positive
type Fields = Record<string, unknown>;
function units(value: unknown, places = 2) {
  check(
    typeof value === "string" && /^\d{1,7}(\.\d+)?$/.test(value),
    "Enter a positive decimal or zero",
  );
  const [whole, part = ""] = value.split(".");
  check(part.length <= places, "Too many decimal places");
  return Number(whole + part.padEnd(places, "0"));
}
function reference(value: unknown) {
  check(
    typeof value === "string" && /^[a-zA-Z0-9._/-]{1,60}$/.test(value),
    "Use a unique reference without spaces",
  );
  return value.toUpperCase();
}
function material(org: string, id: unknown) {
  check(typeof id === "string", "Select a warehouse item");
  const item = db
    .prepare(
      `SELECT i.*,COALESCE((SELECT SUM(quantity) FROM site_reservations WHERE item_id=i.id),0) reserved
 FROM warehouse_stock i WHERE id=? AND owner=?`,
    )
    .get(id, org) as unknown as {
    id: string;
    sku: string;
    current_stock: number;
    reserved: number;
    unit_cost: number;
    currency: string;
  };
  check(
    item && item.currency === "EUR" && item.unit_cost >= 0,
    "Select an EUR warehouse item",
  );
  return item;
}

function assemble(org: string, actor: string, ref: string, d: Fields) {
  const output = material(org, d.output);
  const qty = units(d.quantity, 3);
  check(
    qty > 0 &&
      Array.isArray(d.inputs) &&
      d.inputs.length > 0 &&
      d.inputs.length <= 50,
    "Select components and output quantity",
  );
  const seen = new Set([output.id]);
  const now = new Date().toISOString();
  function move(
    item: ReturnType<typeof material>,
    amount: number,
    cost: number,
    newCost: number,
  ) {
    db.prepare(
      "UPDATE warehouse_stock SET current_stock=ROUND(current_stock+?,3),unit_cost=?,last_updated=? WHERE owner=? AND id=?",
    ).run(amount, newCost, now, org, item.id);
    db.prepare(
      "INSERT INTO warehouse_ledger(id,owner,item_id,job_ref,quantity,unit_cost,currency,actor,posted) VALUES(?,?,?,?,?,?,'EUR',?,?)",
    ).run(randomUUID(), org, item.id, ref, amount, cost, actor, now);
  }
  let cents = 0;
  const parts = d.inputs.map((input) => {
    const part = material(org, input?.id);
    const count = units(input.quantity, 3);
    check(
      !seen.has(part.id) && count > 0,
      "Choose different items with positive quantities",
    );
    seen.add(part.id);
    check(
      Math.round((part.current_stock - part.reserved) * 1000) >= count,
      "Insufficient unreserved stock for " + part.sku,
      409,
    );
    const cost = Math.round((part.unit_cost * count) / 10);
    check(cost > 0 && Number.isSafeInteger(cost), "Check component valuation");
    cents += cost;
    move(part, -count / 1000, part.unit_cost, part.unit_cost);
    return { sku: part.sku, quantity: count / 1000, cents: cost };
  });
  check(
    Number.isSafeInteger(cents) && output.current_stock >= 0,
    "Check batch valuation",
  );
  const unitCost = (cents * 10) / qty;
  const average =
    (output.current_stock * output.unit_cost + cents / 100) /
    (output.current_stock + qty / 1000);
  move(output, qty / 1000, unitCost, average);
  return { parts, sku: output.sku, quantity: qty / 1000, cents };
}

function wages(org: string, d: Fields) {
  check(
    typeof d.worker === "string" &&
      typeof d.period === "string" &&
      /^20\d\d-(0[1-9]|1[012])$/.test(d.period),
    "Select employee and month",
  );
  const person = db
    .prepare(
      "SELECT name FROM workers WHERE company_id=? AND id=? AND status='Active'",
    )
    .get(org, d.worker);
  check(person, "Select an active employee");
  const hours = units(d.hours),
    rate = units(d.rate),
    overtime = units(d.overtime),
    extraRate = units(d.extraRate);
  const bonus = units(d.bonus),
    tax = units(d.tax),
    social = units(d.social),
    employer = units(d.employer);
  check(
    hours + overtime <= 74400 &&
      (!hours || rate > 0) &&
      (!overtime || extraRate > 0),
    "Check hours and rates",
  );
  const gross =
    Math.round((hours * rate) / 100) +
    Math.round((overtime * extraRate) / 100) +
    bonus;
  const net = gross - tax - social;
  check(gross > 0 && net >= 0, "Check gross pay and deductions");
  return {
    worker: d.worker,
    name: person.name,
    period: d.period,
    hours: hours / 100,
    rate,
    overtime: overtime / 100,
    extraRate,
    bonus,
    gross,
    tax,
    social,
    employer,
    net,
  };
}

function snapshot(org: string) {
  const entries = db
    .prepare(
      "SELECT ref,kind,details,posted FROM fh_postings WHERE org=? ORDER BY rowid DESC LIMIT 200",
    )
    .all(org);
  const trial = db
    .prepare(
      "SELECT account,SUM(MAX(amount,0)) debit,SUM(MAX(-amount,0)) credit,SUM(amount) balance FROM fh_lines WHERE org=? GROUP BY account ORDER BY account",
    )
    .all(org);
  const docs = db
    .prepare(
      "SELECT id,kind,payload FROM business_records WHERE scope=? AND kind IN ('invoices','bills') AND json_extract(payload,'$.state')!='paid' ORDER BY id DESC",
    )
    .all("org/" + org);
  return {
    entries: entries.map((e) => ({
      ...e,
      details: JSON.parse(String(e.details)),
    })),
    trial,
    docs: docs.map((r) => ({
      ...JSON.parse(String(r.payload)),
      id: r.id,
      kind: r.kind,
    })),
    workers: db
      .prepare(
        "SELECT id,name,employee_id FROM workers WHERE company_id=? AND status='Active' ORDER BY name",
      )
      .all(org),
    stock: db
      .prepare(
        "SELECT id,sku,material,unit FROM warehouse_stock WHERE owner=? AND currency='EUR' ORDER BY sku",
      )
      .all(org),
  };
}
function post(org: string, actor: string, d: Fields) {
  const kind = d.action;
  let ref = "",
    details: Fields = {},
    lines: Line[] = [];
  if (kind === "payroll" || kind === "preview") {
    const pay = wages(org, d);
    if (kind === "preview") return { pay };
    check(
      d.review === JSON.stringify(pay),
      "Review the current calculation again",
      409,
    );
    ref = "PAY/" + pay.period + "/" + pay.worker;
    details = pay;
    lines = [
      ["Wages", pay.gross],
      ["Employer contributions", pay.employer],
      ["Net wages payable", -pay.net],
      ["Tax payable", -pay.tax],
      ["Social contributions payable", -pay.social - pay.employer],
    ];
  } else if (kind === "production") {
    ref = "BUILD/" + reference(d.ref);
    const batch = assemble(org, actor, ref, d);
    details = batch;
    lines = [
      ["Finished goods", batch.cents],
      ["Materials", -batch.cents],
    ];
  } else {
    check(
      (kind === "post" || kind === "settle") && typeof d.id === "string",
      "Select an invoice or bill",
    );
    const scope = "org/" + org;
    const row = db
      .prepare(
        "SELECT kind,payload FROM business_records WHERE scope=? AND id=? AND kind IN ('invoices','bills')",
      )
      .get(scope, d.id);
    check(row, "Document unavailable", 403);
    const doc = JSON.parse(String(row.payload)),
      sale = row.kind === "invoices";
    const total = Math.round(doc.amount_total * 100),
      vat = Math.round(doc.vat * 100);
    check(
      doc.currency_id[1] === "EUR" &&
        total > 0 &&
        total === Math.round(doc.net * 100) + vat,
      "Review document values",
    );
    if (kind === "post") {
      check(doc.state === "draft", "Document already posted", 409);
      ref = (sale ? "SALE/" : "BILL/") + row.kind + "/" + String(Number(d.id));
      lines = sale
        ? [
            ["Receivables", total],
            ["Sales", vat - total],
            ["Output VAT", -vat],
          ]
        : [
            ["Purchases", total - vat],
            ["Input VAT", vat],
            ["Payables", -total],
          ];
      doc.state = "posted";
      doc.amount_residual = doc.amount_total;
    } else {
      ref = "BANK/" + reference(d.ref);
      const amount = units(d.amount);
      const open = Math.round(doc.amount_residual * 100);
      check(
        doc.state === "posted" && amount > 0 && amount <= open,
        "Check open amount",
        409,
      );
      lines = sale
        ? [
            ["Bank", amount],
            ["Receivables", -amount],
          ]
        : [
            ["Payables", amount],
            ["Bank", -amount],
          ];
      doc.amount_residual = (open - amount) / 100;
      if (open === amount) doc.state = "paid";
    }
    details = {
      document: doc.name,
      partner: doc.partner_id[1],
      balance: doc.amount_residual,
    };
    db.prepare(
      "UPDATE business_records SET payload=? WHERE id=? AND scope=?",
    ).run(JSON.stringify(doc), d.id, scope);
  }
  check(d.confirmed === true, "Confirmation required", 403);
  check(
    lines.every((l) => Number.isSafeInteger(l[1])) &&
      lines.reduce((s, l) => s + l[1], 0) === 0,
    "Journal must balance",
  );
  check(
    !db
      .prepare("SELECT 1 FROM fh_postings WHERE org=? AND ref=?")
      .get(org, ref),
    "Reference already posted",
    409,
  );
  db.prepare("INSERT INTO fh_postings VALUES(?,?,?,?,?,?)").run(
    org,
    ref,
    kind,
    JSON.stringify({ ...details, lines }),
    actor,
    new Date().toISOString(),
  );
  const insert = db.prepare("INSERT INTO fh_lines VALUES(?,?,?,?)");
  for (const [account, amount] of lines)
    if (amount) insert.run(org, ref, account, amount);
  writeAudit(actor, "business_postings", ref, null, kind, null, { ref });
  return { ref };
}
export function registerPostings(app: Express) {
  db.exec(`CREATE TABLE IF NOT EXISTS fh_postings(org TEXT NOT NULL,ref TEXT NOT NULL,kind TEXT NOT NULL,details TEXT NOT NULL,actor TEXT NOT NULL,posted TEXT NOT NULL,PRIMARY KEY(org,ref));
 CREATE TABLE IF NOT EXISTS fh_lines(org TEXT NOT NULL,ref TEXT NOT NULL,account TEXT NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(org,ref,account),FOREIGN KEY(org,ref) REFERENCES fh_postings(org,ref));`);
  app.post("/api/erp/postings", authRequired, (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const org = owner(req);
      check(
        org && req.user?.role === "Admin",
        "Company administrator required",
        403,
      );
      const d = req.body || {};
      res.json(
        d.action === "read"
          ? snapshot(org)
          : transaction(() => post(org, req.user!.user_id, d)),
      );
    } catch (e) {
      if (e instanceof InputError)
        return res.status(e.status).json({ error: e.message });
      res
        .status(500)
        .json({ error: "Posting failed. Check the journal before retrying." });
    }
  });
}
