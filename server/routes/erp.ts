import {isShared, sharedViews, sharedExcel, operationalSummary} from "./sharedRegisters";
import { createHash } from "node:crypto";
import {registerPostings} from './postings';
import type { Express } from "express";
import { db } from "../db/connection";
import { authRequired, hasProjectAccess } from "../middleware/auth";
import { writeAudit } from "../services/auditService";
import { fieldBusiness, initBusiness } from "./fieldBusiness";
import { owner, InputError } from "./siteStores";

const actions = new Set([
  "read", "summary",
  "excel",
  "import_customers",
  "customers",
  "vendors",
  "products",
  "pipeline",
  "move",
  "quotes",
  "confirm_quote",
  "invoice_order",
  "orders",
  "invoices",
  "bills",
  "projects",
  "tasks",
]);
const engineActions = new Set([
  "warehouse_catalogue",
  "review_order", "approve_order",
  "equipment", "maintenance", "departments", "jobs", "people",
  "centres", "surveys", "boms", "manufacturing", "timesheets",
]);

interface Binding {
  user: string;
  organisation: string;
  actor: number;
  company: number;
  key: string;
}

function erpBinding(uid: string, org?: string) {
  if (!org || !process.env.ODOO_URL || !process.env.ORBIT_DATABASE) return;
  try {
    const users: Binding[] = JSON.parse(process.env.FIELDHUB_ERP_USERS || "[]");
    const matches = users.filter(
      (b) => b.user === uid && b.organisation === org,
    );
    const binding = matches[0];
    if (
      matches.length !== 1 ||
      !binding.key ||
      !Number.isInteger(binding.actor) ||
      binding.actor <= 1 ||
      !Number.isInteger(binding.company) ||
      binding.company < 1 ||
      users.some(
        (b) =>
          b !== binding &&
          (b.actor === binding.actor ||
            b.key === binding.key ||
            b.organisation !== org),
      )
    )
      return;
    return binding;
  } catch {
    return;
  }
}

// Never silently change databases if an external engine is partially configured.
function nativeMode() {
  return (
    !process.env.ODOO_URL &&
    !process.env.ORBIT_DATABASE &&
    !process.env.FIELDHUB_ERP_USERS
  );
}
export function erpEnabled(uid: string, org?: string) {
  return nativeMode() || Boolean(erpBinding(uid, org));
}

export function registerErp(app: Express) {
  if (nativeMode()) { initBusiness(); registerPostings(app); }
  app.post("/api/erp/work", authRequired, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const user = req.user!;
    if (user.role !== "Admin" || (!nativeMode() && !user.company_id))
      return res
        .status(403)
        .json({ error: "ERP administrator access required" });
    const { action, data = {} } = req.body || {};
    if (
      (!actions.has(action) && (nativeMode() || !engineActions.has(action))) ||
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      JSON.stringify(data).length > 50000
    )
      return res.status(422).json({ error: "Invalid ERP request" });
    if (nativeMode()) {
      try {
        return res.json(await fieldBusiness(req, action, data));
      } catch (error) {
        if (error instanceof InputError)
          return res.status(error.status).json({ error: error.message });
        console.error(
          JSON.stringify({
            event: "business_error",
            action,
            code: (error as NodeJS.ErrnoException)?.code,
          }),
        );
        return res.status(500).json({ error: "Unable to process this record" });
      }
    }
    const {
      FIELDHUB_ERP_USERS,
      ODOO_URL,
      ORBIT_DATABASE: database,
    } = process.env;
    if (!FIELDHUB_ERP_USERS || !ODOO_URL || !database)
      return res.status(503).json({
        error:
          "ERP is not connected. Ask your administrator to configure the private ERP service.",
      });
    try {
      const org = owner(req);
      const binding = erpBinding(user.user_id, org);
      if (!binding)
        return res
          .status(403)
          .json({ error: "No unique ERP account for this organisation" });
      const { actor, company, key } = binding;
      const pid = action === "projects" ? data.ref : undefined;
      if (["tasks","people","timesheets"].includes(action))
        return res.status(409).json({error:"Use the FieldHub register to enter this record once."});
      const localExport = action==="excel" && isShared(data.view);
      let payload = data;
      if(action==="excel" && typeof data.view==="string" && data.view.startsWith("archive_") && isShared(data.view.slice(8)))
        payload={view:data.view.slice(8)};
      if (action === "warehouse_catalogue") {
        const ids = data.ids;
        if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
            !ids.every(id => typeof id === "string") || new Set(ids).size !== ids.length)
          return res.status(422).json({error: "Select 1–100 distinct warehouse items"});
        const items = db.prepare(
          "SELECT id,sku,material,unit FROM warehouse_stock WHERE owner=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id"
        ).all(org, JSON.stringify(ids));
        if (items.length !== ids.length)
          return res.status(403).json({error: "Warehouse item unavailable"});
        const digest = createHash("sha256").update(JSON.stringify([org,company,items])).digest("hex");
        if (data.confirmed !== true) return res.json({items,digest});
        if (data.digest !== digest)
          return res.status(409).json({error: "Warehouse changed. Review the selected products again."});
        payload = {items,confirmed:true};
      }
      if (action === "projects") {
        const job =
          typeof pid === "string" &&
          hasProjectAccess(user, pid) &&
          (db
            .prepare(
              "SELECT name FROM projects WHERE id=? AND EXISTS (SELECT 1 FROM project_companies WHERE project_id=projects.id AND company_id=?)",
            )
            .get(pid, org) as { name: string } | undefined);
        if (!job)
          return res
            .status(403)
            .json({ error: "Select an accessible FieldHub project" });
        payload = { ref: pid, name: job.name, partner: data.partner };
      }
      const url = new URL("/fieldhub/work", ODOO_URL);
      if (
        url.protocol !== "https:" &&
        !(
          url.protocol === "http:" &&
          ["engine", "127.0.0.1", "localhost"].includes(url.hostname)
        )
      )
        throw Error("Invalid private ERP endpoint");
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + key,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "call",
          id: 1,
          params: { database, actor, company, action: localExport ? "summary" : action, data: payload },
        }),
      });
      if (!response.ok) throw Error("Engine unavailable");
      const { result, error } = await response.json();
      if (error || !result) {
        if (String(error?.data?.name || "").endsWith(".DuplicateEntry"))
          return res.status(409).json({error: "A matching record already exists. Check the register before submitting again."});
        const denied = /Access|Unauthorized/.test(error?.data?.name || "");
        return res.status(denied ? 403 : 422).json({
          error: denied
            ? "ERP access denied. Check account permissions."
            : "ERP rejected this request. Check the values and current record status.",
        });
      }
      if(localExport && isShared(data.view)) return res.json(await sharedExcel(org,data.view));
      if(action==="summary") return res.json({counts:{...result.counts,...operationalSummary(org)}});
      if(action==="read"){
        for(const key of Object.keys(result.views)) {
          if(isShared(key)) result.views["archive_"+key]=result.views[key];
        }
        Object.assign(result.views,sharedViews(org));
        result.writable=result.writable.filter((key:string)=>!isShared(key)||key==="projects");
      }
      if (action !== "read")
        writeAudit(
          user.user_id,
          "erp",
          String(result.id || company),
          pid || null,
          action,
          null,
          { actor, company, count: result.created },
        );
      return res.json(result);
    } catch {
      return res.status(502).json({
        error: "ERP service unavailable. Refresh before retrying a change.",
      });
    }
  });
}
