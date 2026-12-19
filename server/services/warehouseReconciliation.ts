import { db } from "../db/connection";
import { writeAudit } from "./auditService";

// Caller holds BEGIN IMMEDIATE for repairs. Never infer a physical stock balance
// from incomplete history. Only reservations are derived and safe to rebuild.
export function reconcileWarehouse(org: string, actor?: string) {
  const issues = new Set<string>();
  const desired = new Map<string, Map<string, number>>();
  const totals = new Map<string, number>();
  const stock = new Map(
    db
      .prepare("SELECT id,current_stock FROM warehouse_stock WHERE owner=?")
      .all(org)
      .map((r) => [String(r.id), Number(r.current_stock)]),
  );
  const receipts = db.prepare(
    "SELECT id,quantities FROM site_receipts WHERE order_id=?",
  );
  const postings =
    db.prepare(`SELECT l.item_id,l.receipt_id,-l.quantity qty,m.quantity delivered
    FROM warehouse_ledger l LEFT JOIN stock_movements m ON m.id=l.id AND m.project_id=l.project_id AND m.movement_type='IN_WAREHOUSE'
    WHERE l.order_id=? AND l.owner=? AND l.project_id=? AND l.quantity<0`);
  const orders = db
    .prepare(
      `SELECT id,project_id,state,lines FROM site_orders WHERE owner=? AND
    (state IN ('Accepted','Partial') OR EXISTS(SELECT 1 FROM site_reservations s WHERE s.order_id=site_orders.id))`,
    )
    .all(org);
  for (const order of orders) {
    const id = String(order.id);
    const open = order.state === "Accepted" || order.state === "Partial";
    const expected = new Map<string, number>();
    desired.set(id, expected);
    try {
      const lines = JSON.parse(String(order.lines));
      if (!Array.isArray(lines) || !lines.length) throw Error();
      const sums = lines.map(() => 0);
      const entries = postings.all(id, org, order.project_id);
      let matched = 0;
      for (const receipt of receipts.all(id)) {
        const quantities = JSON.parse(String(receipt.quantities));
        if (!Array.isArray(quantities) || quantities.length !== lines.length)
          throw Error();
        quantities.forEach((q, i) => {
          if (!Number.isFinite(q) || q < 0) throw Error();
          if (!q) return;
          const rows = entries.filter(
            (e) => e.item_id === lines[i].id && e.receipt_id === receipt.id,
          );
          if (rows.length !== 1 || rows[0].qty !== q || rows[0].delivered !== q)
            throw Error();
          sums[i] += q;
          matched++;
        });
      }
      if (matched !== entries.length) throw Error();
      for (const [i, line] of lines.entries()) {
        if (
          !stock.has(line.id) ||
          expected.has(line.id) ||
          !Number.isFinite(line.requested) ||
          line.requested <= 0 ||
          Number(sums[i].toFixed(3)) !== line.received ||
          line.received > line.requested
        )
          throw Error();
        const qty = open
          ? Number((line.requested - line.received).toFixed(3))
          : 0;
        if (!open) continue;
        expected.set(line.id, qty);
        const total = (totals.get(line.id) || 0) + qty;
        if (total > stock.get(line.id)! + 1e-8) throw Error();
        totals.set(line.id, total);
      }
    } catch {
      issues.add(id);
    }
  }
  const actual = new Map<string, Map<string, number>>();
  for (const r of db
    .prepare(
      `SELECT s.* FROM site_reservations s LEFT JOIN site_orders o ON o.id=s.order_id
    LEFT JOIN warehouse_stock w ON w.id=s.item_id WHERE o.owner=? OR w.owner=?`,
    )
    .all(org, org)) {
    const id = String(r.order_id);
    if (!desired.has(id) || !stock.has(String(r.item_id))) {
      issues.add("Unmatched reservation");
      continue;
    }
    const rows = actual.get(id) || new Map<string, number>();
    rows.set(String(r.item_id), Number(r.quantity));
    actual.set(id, rows);
  }
  const changed = [...desired].filter(
    ([id, rows]) =>
      rows.size !== (actual.get(id)?.size || 0) ||
      [...rows].some(([item, qty]) => actual.get(id)?.get(item) !== qty),
  );
  if (actor && !issues.size) {
    for (const [id, rows] of changed) {
      db.prepare("DELETE FROM site_reservations WHERE order_id=?").run(id);
      for (const [item, qty] of rows)
        db.prepare("INSERT INTO site_reservations VALUES(?,?,?)").run(
          id,
          item,
          qty,
        );
      writeAudit(
        actor,
        "site_orders",
        id,
        "",
        "reconcile_reservations",
        Object.fromEntries(actual.get(id) || []),
        Object.fromEntries(rows),
      );
    }
  }
  return {
    issues: [...issues],
    differences: changed.length,
    repaired: actor && !issues.size ? changed.length : 0,
  };
}
