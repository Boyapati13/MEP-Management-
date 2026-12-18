import type { Express } from "express";
import { randomUUID } from "node:crypto";
import { db } from "../db/connection";
import { authRequired, hasProjectAccess } from "../middleware/auth";
import { writeAudit } from "../services/auditService";
import { check, owner, warehouse, transaction } from "./siteStores";

const issued = `SELECT l.id,l.order_id,l.receipt_id,l.project_id,l.item_id,l.unit_cost,l.currency,l.posted,
 s.id stock_id,s.current_stock,s.unit_cost site_cost,w.sku,w.material,w.unit,
 ROUND(-l.quantity-COALESCE((SELECT SUM(r.quantity) FROM material_returns r
 WHERE r.issue=l.id AND r.state!='Cancelled'),0),3) remaining
 FROM warehouse_ledger l JOIN stock_movements m ON m.id=l.id AND m.project_id=l.project_id AND m.movement_type='IN_WAREHOUSE'
 JOIN inventory_items s ON s.id=m.inventory_item_id AND s.project_id=l.project_id
 JOIN warehouse_stock w ON w.id=l.item_id AND w.owner=l.owner
 JOIN projects p ON p.id=l.project_id
 WHERE l.owner=? AND l.project_id=? AND l.quantity<0 AND w.currency=l.currency AND p.currency=l.currency
 AND trim(s.sku)=trim(w.sku) COLLATE NOCASE AND trim(s.unit)=trim(w.unit) COLLATE NOCASE
 AND trim(s.material)=trim(w.material) COLLATE NOCASE`;

export function registerMaterialReturns(app: Express) {
  db.exec(`CREATE TABLE IF NOT EXISTS material_returns (
 ref TEXT PRIMARY KEY,request_key TEXT UNIQUE NOT NULL,issue TEXT NOT NULL,quantity REAL NOT NULL CHECK(quantity>0),reason TEXT NOT NULL,
 state TEXT NOT NULL,sender TEXT NOT NULL,sent TEXT NOT NULL,site_cost REAL NOT NULL,
 resolved_by TEXT,resolved_at TEXT);
 CREATE INDEX IF NOT EXISTS material_returns_issue ON material_returns(issue,state);`);
  const base = "/api/warehouse/returns";
  app.get(base, authRequired, (req, res) => {
    const org = owner(req),
      user = req.user!,
      pid = req.query.project;
    const manager = warehouse(user.role);
    check(
      manager || user.role === "SiteEngineer",
      "Project store access required",
      403,
    );
    check(
      pid === undefined
        ? manager
        : typeof pid === "string" && !!pid && hasProjectAccess(user, pid),
      "Select an accessible project",
      403,
    );
    const history = db
      .prepare(
        `SELECT r.*,l.order_id,l.project_id,p.name project,w.material,w.unit,w.sku,
 a.name sent_by,b.name received_by FROM material_returns r JOIN warehouse_ledger l ON l.id=r.issue
 JOIN projects p ON p.id=l.project_id JOIN warehouse_stock w ON w.id=l.item_id AND w.owner=l.owner
 LEFT JOIN users a ON a.id=r.sender LEFT JOIN users b ON b.id=r.resolved_by
 WHERE l.owner=? AND (?='' OR l.project_id=?) ORDER BY (r.state='In transit') DESC,r.sent DESC`,
      )
      .all(org, String(pid || ""), String(pid || ""))
      .filter((row) => hasProjectAccess(user, String(row.project_id)));
    const options =
      typeof pid === "string"
        ? db
            .prepare(
              `SELECT id,order_id,receipt_id,posted,sku,material,unit,MIN(remaining,current_stock) available FROM (${issued}) WHERE remaining>0 AND current_stock>0 ORDER BY posted DESC`,
            )
            .all(org, pid)
        : [];
    res.json({ history, options });
  });
  app.post(base, authRequired, (req, res) => {
    const org = owner(req),
      user = req.user!;
    const { action, project, issue, quantity, reason, reference, requestId } =
      req.body || {};
    check(
      typeof project === "string" && hasProjectAccess(user, project),
      "Project access required",
      403,
    );
    const manager = warehouse(user.role),
      now = new Date().toISOString();
    const ref = transaction(() => {
      if (action === "send") {
        check(
          manager || user.role === "SiteEngineer",
          "Project store access required",
          403,
        );
        check(
          typeof issue === "string" &&
            typeof requestId === "string" &&
            /^[a-f0-9]{32}$/i.test(requestId),
          "Invalid return request",
        );
        check(
          typeof quantity === "number" &&
            quantity > 0 &&
            quantity <= 1e9 &&
            Number(quantity.toFixed(3)) === quantity,
          "Enter a positive quantity with up to three decimals",
        );
        check(
          typeof reason === "string" && reason.trim() && reason.length <= 200,
          "Describe the return",
        );
        const source = db
          .prepare(issued + " AND l.id=?")
          .get(org, project, issue);
        check(
          source &&
            quantity <= Number(source.remaining) &&
            quantity <= Number(source.current_stock),
          "Check remaining delivered quantity and project balance",
          409,
        );
        const seq = db
          .prepare("INSERT INTO warehouse_transfer_numbers DEFAULT VALUES")
          .run().lastInsertRowid;
        const ref =
          "RTN-" + now.slice(0, 4) + "-" + String(seq).padStart(6, "0");
        check(
          !db
            .prepare("SELECT 1 FROM material_returns WHERE request_key=?")
            .get(requestId),
          "Already submitted. Refresh returns.",
          409,
        );
        db.prepare(
          "INSERT INTO material_returns(ref,request_key,issue,quantity,reason,state,sender,sent,site_cost) VALUES(?,?,?,?,?,'In transit',?,?,?)",
        ).run(
          ref,
          requestId,
          issue,
          quantity,
          reason.trim(),
          user.user_id,
          now,
          source.site_cost,
        );
        db.prepare(
          "UPDATE inventory_items SET current_stock=ROUND(current_stock-?,9),last_updated=? WHERE id=?",
        ).run(quantity, now, source.stock_id);
        db.prepare(
          `INSERT INTO stock_movements(id,project_id,inventory_item_id,movement_type,quantity,unit_cost,reference_no,notes,created_by,created_at)
 VALUES(?,?,?,'OUT_WAREHOUSE',?,?,?,?,?,?)`,
        ).run(
          randomUUID(),
          project,
          source.stock_id,
          quantity,
          source.site_cost,
          ref,
          source.order_id + " · " + reason.trim(),
          user.name,
          now,
        );
        return ref;
      }
      check(manager, "Warehouse access required", 403);
      check(
        typeof reference === "string" &&
          (action === "receive" || action === "cancel"),
        "Invalid action",
      );
      const row = db
        .prepare(
          `SELECT r.*,l.item_id,l.order_id,l.currency,l.unit_cost,m.inventory_item_id
 FROM material_returns r JOIN warehouse_ledger l ON l.id=r.issue JOIN stock_movements m ON m.id=l.id
 WHERE r.ref=? AND l.owner=? AND l.project_id=? AND r.state='In transit'`,
        )
        .get(reference, org, project);
      check(row, "Already processed or unavailable", 409);
      const q = Number(row.quantity);
      if (action === "receive") {
        const changed = db
          .prepare(
            `UPDATE warehouse_stock SET unit_cost=(current_stock*unit_cost+?*?)/(current_stock+?),
 current_stock=ROUND(current_stock+?,9),last_updated=? WHERE owner=? AND id=? AND currency=?`,
          )
          .run(q, row.unit_cost, q, q, now, org, row.item_id, row.currency);
        check(changed.changes === 1, "Warehouse item unavailable", 409);
        db.prepare(
          `INSERT INTO warehouse_ledger(id,owner,item_id,project_id,job_ref,order_id,receipt_id,quantity,unit_cost,currency,actor,posted)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          randomUUID(),
          org,
          row.item_id,
          project,
          reference,
          row.order_id,
          reference,
          q,
          row.unit_cost,
          row.currency,
          user.user_id,
          now,
        );
      } else {
        const changed = db
          .prepare(
            `UPDATE inventory_items SET unit_cost=(current_stock*unit_cost+?*?)/(current_stock+?),
 current_stock=ROUND(current_stock+?,9),last_updated=? WHERE project_id=? AND id=?`,
          )
          .run(q, row.site_cost, q, q, now, project, row.inventory_item_id);
        check(changed.changes === 1, "Project item unavailable", 409);
        db.prepare(
          `INSERT INTO stock_movements(id,project_id,inventory_item_id,movement_type,quantity,unit_cost,reference_no,notes,created_by,created_at)
 VALUES(?,?,?,'RETURN',?,?,?,?,?,?)`,
        ).run(
          randomUUID(),
          project,
          row.inventory_item_id,
          q,
          row.site_cost,
          reference,
          "Warehouse return cancelled",
          user.name,
          now,
        );
      }
      db.prepare(
        "UPDATE material_returns SET state=?,resolved_by=?,resolved_at=? WHERE ref=?",
      ).run(
        action === "receive" ? "Received" : "Cancelled",
        user.user_id,
        now,
        reference,
      );
      return reference;
    });
    writeAudit(user.user_id, "material_returns", ref, project, action, null, {
      ref,
      quantity,
      issue,
    });
    res.json({ ref });
  });
}
