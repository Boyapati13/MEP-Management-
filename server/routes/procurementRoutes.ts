import {crewReturns,projectPackage,issuedOrder} from "../services/recordLinks";
import { check, transaction } from "./siteStores";
import { Request, Response } from 'express';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { canEdit } from "../middleware/auth";
import { canViewProgrammeProcurementRisk } from '../auth/policies';
import { evaluateProcurementImpact } from '../services/procurementRisk';
import { writeAudit, broadcastRealtimeEvent } from '../services/auditService';

class ReceiptConflict extends Error {}

// Both receipt routes run inside BEGIN IMMEDIATE. Use the same identity even
// when the PO description includes a specification appended by procurement.
function receiveStock(db: DatabaseSync, item: {
  project: string; material: string; unit: string; sku?: string; boq?: string;
  category?: string; location: string; quantity: number; note: string; now: string;
  actor: string; userId: string; po: string; ordered:number; receipt:string;
}) {
  const {project, quantity, material, unit, now} = item;
  const order=db.prepare(`SELECT o.amount,o.currency,p.currency project_currency,o.status FROM purchase_orders o
    JOIN projects p ON o.project_id=p.id WHERE o.id=? AND o.project_id=?`).get(item.po,project);
  if(!order || !issuedOrder(order.status) || order.currency!==order.project_currency)
    throw new ReceiptConflict("Check the issued order and project currency before receiving");
  const rate=Number(order.amount)/item.ordered;
  if(!Number.isFinite(rate)||rate<0) throw new ReceiptConflict("Invalid order unit cost");
  const matches = db.prepare(`SELECT id,material,unit FROM inventory_items WHERE project_id=? AND
    ((?<>'' AND trim(sku)=? COLLATE NOCASE) OR
      (trim(material)=? COLLATE NOCASE AND trim(unit)=? COLLATE NOCASE)) LIMIT 2`)
    .all(project,item.sku || "",item.sku || "",material.trim(),unit.trim());
  const current = matches[0];
  const normal = (v:unknown) => String(v).trim().toLowerCase();
  if (matches.length > 1 || (current && (normal(current.material)!==normal(material) || normal(current.unit)!==normal(unit))))
    throw new ReceiptConflict("Ambiguous stock match. Check the project SKU, material and unit.");
  const id = current ? String(current.id) : crypto.randomUUID();
  if (current) {
    db.prepare(`UPDATE inventory_items SET unit_cost=ROUND((current_stock*coalesce(unit_cost,0)+?*?)/(current_stock+?),9),
      current_stock=ROUND(current_stock+?,9),last_updated=? WHERE id=?`).run(quantity,rate,quantity,quantity,now,id);
  } else {
    db.prepare(`INSERT INTO inventory_items(id,project_id,sku,material,category,unit,storage_location,current_stock,
      min_stock_level,unit_cost,boq_reference,last_updated,created_at) VALUES(?,?,?,?,?,?,?,?,5,?,?,?,?)`)
      .run(id,project,item.sku || "SKU-"+id.slice(0,8).toUpperCase(),material,item.category || "MEP Material",
        unit,item.location,quantity,rate,item.boq || null,now,now);
  }
  db.prepare(`INSERT INTO stock_movements(id,project_id,inventory_item_id,movement_type,quantity,unit_cost,reference_no,notes,created_by,created_at)
    VALUES(?,?,?,'IN_GRN',?,?,?,?,?,?)`)
    .run(item.receipt,project,id,quantity,rate,item.note,"Received on site",item.actor,now);
  writeAudit(item.userId,"inventory_items",id,project,"grn_in",null,{material,receivedQty:quantity});
}

export function registerProcurementRoutes(app: any, db: DatabaseSync, authRequired: any, hasProjectAccess: any) {
  app.get('/api/procurement/programme-impact', authRequired, (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const projectId = req.query.project_id as string;
      const hasAccess = Boolean(projectId && hasProjectAccess(user, projectId));

      if (!canViewProgrammeProcurementRisk(user, hasAccess)) {
        res.status(403).json({ error: 'Forbidden: No access to procurement programme impact' });
        return;
      }

      let query = `
        SELECT po.*,
          t.title as task_title, t.start as task_start, t.end as task_end, t.status as task_status,
          t.trade as task_trade, wp.code as work_package_code, wp.name as work_package_name,
          wp.company_id as work_package_company_id
        FROM purchase_orders po
        LEFT JOIN tasks t ON t.id = po.task_id
        LEFT JOIN work_packages wp ON wp.id = t.work_package_id
        WHERE po.project_id=? AND po.task_id IS NOT NULL
      `;
      const params: any[] = [projectId];

      // If subcontractor, restrict to own work package or company
      if (user.role === 'Subcontractor') {
        query += ` AND (t.work_package_id = ? OR wp.company_id = ?)`;
        params.push(user.work_package_id || 'NONE', user.company_id || 'NONE');
      }

      const pos = db.prepare(query).all(...params) as any[];

      const impactItems = pos.map(po => {
        const deliveryDate = po.expected_delivery_date || po.expected_delivery;
        const taskStart = po.task_start;
        const impact = evaluateProcurementImpact(taskStart, deliveryDate, po.status);

        const base = {
          po_id: po.id,
          po_number: po.po_number,
          description: po.description || po.item_name,
          status: po.status,
          expected_delivery: deliveryDate,
          actual_delivery: po.actual_delivery_date,
          task_id: po.task_id,
          task_title: po.task_title,
          task_start: po.task_start,
          task_trade: po.task_trade,
          work_package_code: po.work_package_code,
          buffer_days: impact.buffer_days,
          risk_level: impact.risk_level,
          is_blocked: impact.is_blocked,
          message: impact.impact_description
        };

        // Redact commercial fields for Subcontractor
        if (user.role === 'Subcontractor') {
          return base;
        }

        return {
          ...base,
          vendor: po.vendor,
          amount: po.amount
        };
      });

      const criticalCount = impactItems.filter(i => i.risk_level === 'Critical').length;
      const warningCount = impactItems.filter(i => i.risk_level === 'Warning').length;
      const onTrackCount = impactItems.filter(i => i.risk_level === 'On Track' || i.risk_level === 'Delivered').length;

      res.json({
        project_id: projectId,
        summary: {
          total_linked: impactItems.length,
          critical_lead_time_risks: criticalCount,
          tight_lead_time_warnings: warningCount,
          on_track_count: onTrackCount
        },
        items: impactItems
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Convert Material Request (with BOQ Material & Specification) into a Purchase Order & sync Cost Tracking
  app.post(['/api/material_requests/:id/create-po', '/api/material-requests/:id/create-po'], authRequired, (req: Request, res: Response) => {
    let open = false;
    try {
      const user = req.user!;
      if (!canEdit(user,"purchase_orders") || !["Admin","ProjectManager","CommercialManager"].includes(user.role)) {
        res.status(403).json({ error: 'Internal commercial/procurement permission required to issue Purchase Orders' });
        return;
      }
      const mr = db.prepare('SELECT * FROM material_requests WHERE id = ?').get(req.params.id) as any;
      if (!mr) {
        res.status(404).json({ error: 'Material Request not found' });
        return;
      }
      if (!hasProjectAccess(user, mr.project_id)) {
        res.status(403).json({ error: 'No access to project' });
        return;
      }

      const body = req.body || {};
      const review=body.review;
      if (review && (!["Draft","Submitted","Pending","Requested","Approved"].includes(mr.status)
          || review.status!==mr.status || review.project!==mr.project_id || review.material!==mr.material
          || review.specification!==mr.specification || review.quantity!==mr.quantity || review.unit!==mr.unit
          || typeof body.vendor!=="string" || !body.vendor.trim() || !Number.isFinite(body.amount) || body.amount<=0
          || body.quantity!==undefined || body.tax_rate!==undefined || body.currency!==undefined)) {
        res.status(409).json({error:"Review the current material, quantity, supplier and order amount before approval"});return;
      }
      if ((!review && mr.status!=="Approved") || mr.po_id || mr.po_number) {
        res.status(409).json({error:"Approve the material request before issuing a single purchase order"});return;
      }
      const boqItem = mr.boq_item_id
        ? (db.prepare('SELECT * FROM boq_items WHERE id = ? AND project_id = ?').get(mr.boq_item_id,mr.project_id) as any)
        : mr.boq_reference
        ? (db.prepare('SELECT * FROM boq_items WHERE project_id = ? AND item_number = ?').get(mr.project_id, mr.boq_reference) as any)
        : null;

      if (mr.boq_item_id && !boqItem) {res.status(409).json({error:"Review the project BOQ link"});return;}
      const materialName = mr.material || mr.item || boqItem?.description || 'MEP Material';
      const specText = mr.specification || mr.spec || mr.description || boqItem?.specification || `${mr.discipline || 'MEP'} Specification`;
      const qty = Number(body.quantity ?? mr.quantity ?? boqItem?.tender_quantity ?? 1);
      if (!Number.isFinite(qty) || qty <= 0) {
        res.status(400).json({ error: 'Valid positive order quantity required' });
        return;
      }
      const unitRate = Number(body.unit_rate ?? boqItem?.tender_rate ?? 100);
      const poAmount = Number(body.amount ?? (boqItem?.tender_amount ? boqItem.tender_amount : qty * unitRate));
      const vendor = String(body.vendor || mr.supplier || 'Approved MEP Supplier').trim();
      const poCount = ((db.prepare('SELECT COUNT(*) as c FROM purchase_orders WHERE project_id = ?').get(mr.project_id) as any)?.c || 0) + 1;
      let seq = poCount;
      const taken = (value:string) => db.prepare("SELECT 1 FROM purchase_orders WHERE project_id=? AND trim(po_number)=? COLLATE NOCASE").get(mr.project_id,value);
      let poNumber = String(body.po_number || "").trim();
      if (!poNumber) {
        do { poNumber = "PO-" + String(seq++).padStart(4,"0"); } while (taken(poNumber));
      }
      const expectedDelivery = body.expected_delivery || mr.required_date || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
      const poId = crypto.randomUUID();
      const today = new Date().toISOString().slice(0, 10);
      const proj = db.prepare('SELECT currency, tax_rate FROM projects WHERE id = ?').get(mr.project_id) as any;
      if(review && review.currency!==proj?.currency){res.status(409).json({error:"Project currency changed. Review the order again."});return;}
      const poCurrency = body.currency || proj?.currency || 'USD';
      const poTaxRate = Number(body.tax_rate ?? proj?.tax_rate ?? 0);
      const poTaxAmount = Math.round(poAmount * (poTaxRate / 100) * 100) / 100;
      const poGrossTotal = Math.round((poAmount + poTaxAmount) * 100) / 100;

      if (!Number.isFinite(poGrossTotal) || poAmount < 0 || poTaxRate < 0) {
        res.status(422).json({error:"Check order amount and tax"}); return;
      }
      db.exec("BEGIN IMMEDIATE");
      open = true;
      const current=db.prepare("SELECT * FROM material_requests WHERE id=?").get(mr.id);
      if (taken(poNumber) || JSON.stringify(current)!==JSON.stringify(mr)) {
        db.exec("ROLLBACK"); open = false;
        res.status(409).json({error:"Purchase order or request link already exists"}); return;
      }
      db.prepare(`
        INSERT INTO purchase_orders (
          id, project_id, po_number, vendor, description, amount, status,
          issue_date, expected_delivery, expected_delivery_date,
          boq_item_id, work_package_id, task_id, currency, tax_rate, tax_amount, gross_total,
          quantity, unit
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        poId,
        mr.project_id,
        poNumber,
        vendor,
        `${materialName} | Spec: ${specText}`,
        poAmount,
        'Ordered',
        today,
        expectedDelivery,
        expectedDelivery,
        mr.boq_item_id || boqItem?.id || null,
        projectPackage(db,mr.project_id,body.task_id || mr.task_id,mr.work_package_id),
        body.task_id || mr.task_id || null,
        poCurrency,
        poTaxRate,
        poTaxAmount,
        poGrossTotal,
        qty,
        mr.unit || null
      );

      db.prepare(`UPDATE material_requests SET status = 'Ordered', supplier = ?, po_id = ?, po_number = ? WHERE id = ?`).run(vendor, poId, poNumber, mr.id);
      if (mr.boq_reference) {
        db.prepare(`UPDATE procurement_items SET status = 'Ordered', po_number = ?, selected_supplier = ? WHERE project_id = ? AND boq_reference = ?`).run(
          poNumber, vendor, mr.project_id, mr.boq_reference
        );
      }

      // Sync committed/actual cost into `costs` table for Cost Tracking
      const disciplineCategory = mr.discipline || boqItem?.discipline || 'MEP Procurement';
      const existingCost = db.prepare(`SELECT * FROM costs WHERE project_id = ? AND (LOWER(description) = LOWER(?) OR category = ?) LIMIT 1`).get(
        mr.project_id, materialName, disciplineCategory
      ) as any;

      if (existingCost) {
        db.prepare(`UPDATE costs SET actual = COALESCE(actual, 0) + ? WHERE id = ?`).run(poAmount, existingCost.id);
      } else {
        db.prepare(`INSERT INTO costs (id, project_id, category, description, planned, actual, date) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
          crypto.randomUUID(), mr.project_id, disciplineCategory, `${materialName} (${poNumber})`, poAmount, poAmount, today
        );
      }

      if(review)writeAudit(user.user_id,'material_requests',mr.id,mr.project_id,'approve_and_issue',mr,
        {poId,poNumber,vendor,poAmount,poCurrency,qty});
      writeAudit(user.user_id, 'purchase_orders', poId, mr.project_id, 'create_po', null, {
        po_number: poNumber,
        material_request_id: mr.id,
        amount: poAmount,
      });
      db.exec("COMMIT"); open = false;
      broadcastRealtimeEvent({
        type: 'mutation',
        userId: user.user_id,
        module: 'material_requests',
        recordId: mr.id,
        projectId: mr.project_id,
        action: 'create_po',
        timestamp: new Date().toISOString(),
      });
      broadcastRealtimeEvent({
        type: 'mutation',
        userId: user.user_id,
        module: 'costs',
        recordId: existingCost?.id || poId,
        projectId: mr.project_id,
        action: 'sync_po_cost',
        timestamp: new Date().toISOString(),
      });

      const createdPo = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
      res.status(201).json({
        ok: true,
        purchase_order: createdPo,
        material_request_id: mr.id,
        material: materialName,
        specification: specText,
        cost_synced: poAmount
      });
    } catch (err: any) {
      if (open) db.exec("ROLLBACK");
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  // List Site Material Receipts (GRN & Missing/Shortage Ledger)
  app.get('/api/site_material_receipts', authRequired, (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const projectId = req.query.project_id as string;
      const missingOnly = req.query.missing_only === '1' || req.query.missing_only === 'true';
      let sql = 'SELECT * FROM site_material_receipts WHERE 1=1';
      const params: any[] = [];
      if (projectId && projectId !== 'ALL') {
        if (!hasProjectAccess(user, projectId)) {
          res.status(403).json({ error: 'No access to project' });
          return;
        }
        sql += ' AND project_id = ?';
        params.push(projectId);
      }
      if (missingOnly) {
        sql += ' AND missing_quantity > 0';
      }
      sql += ' ORDER BY created_at DESC LIMIT 300';
      res.json(db.prepare(sql).all(...params));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Record Site Material Receipt & Missing/Shortage on a Material Request
  app.post('/api/material_requests/:id/receive', authRequired, (req: Request, res: Response) => {
    let transactionOpen = false;
    try {
      const user = req.user!;
      if (!canEdit(user,"material_requests")) {
        res.status(403).json({ error: 'Material receipt access required' });
        return;
      }
      const mr = db.prepare('SELECT * FROM material_requests WHERE id = ?').get(req.params.id) as any;
      if (!mr) {
        res.status(404).json({ error: 'Material Request not found' });
        return;
      }
      if (!hasProjectAccess(user, mr.project_id)) {
        res.status(403).json({ error: 'No access to project' });
        return;
      }

      const body = req.body || {};
      const linkedOrder = mr.po_id
        ? db.prepare('SELECT quantity,status FROM purchase_orders WHERE project_id = ? AND id = ?').get(mr.project_id, mr.po_id)
        : undefined;
      if(!linkedOrder || !issuedOrder(linkedOrder.status)){
        res.status(409).json({error:"An issued project purchase order is required for delivery"});return;
      }
      const orderedQty = Number(linkedOrder?.quantity ?? mr.quantity);
      const receivedQty = Number(body.received_quantity);
      if (!Number.isFinite(orderedQty) || orderedQty <= 0 || !Number.isFinite(receivedQty) || receivedQty <= 0) {
        res.status(400).json({ error: 'Valid positive ordered and shipment quantities required' });
        return;
      }
      const note = String(body.delivery_note_ref || '').trim();
      if (!note) {
        res.status(400).json({ error: 'Delivery note reference required' });
        return;
      }
      db.exec('BEGIN IMMEDIATE');
      transactionOpen = true;
      const previous = db.prepare(`SELECT COALESCE(SUM(received_quantity),0) AS qty FROM site_material_receipts WHERE project_id=? AND (material_request_id=? OR (po_id IS NOT NULL AND po_id=?))`).get(mr.project_id, mr.id, mr.po_id || null) as any;
      const duplicate = db.prepare(`SELECT id FROM site_material_receipts WHERE project_id=? AND trim(delivery_note_ref)=? COLLATE NOCASE AND (material_request_id=? OR (po_id IS NOT NULL AND po_id=?))`).get(mr.project_id, note, mr.id, mr.po_id || null);
      if (duplicate) {
        db.exec('ROLLBACK'); transactionOpen = false;
        res.status(409).json({ error: 'Delivery note already recorded for this order' });
        return;
      }
      const cumulativeQty = Number(previous.qty) + receivedQty;
      if (cumulativeQty > orderedQty + 0.00000001) {
        db.exec('ROLLBACK'); transactionOpen = false;
        res.status(400).json({ error: 'Shipment exceeds remaining order quantity' });
        return;
      }
      const missingQty = Math.max(0, orderedQty - cumulativeQty);
      const storageLocation = body.storage_location || mr.storage_location || 'Site Store';
      const deliveryNoteRef = note;
      const discrepancyReason = body.discrepancy_reason || '';
      const now = new Date().toISOString();
      const receivedDate = body.received_date || now.slice(0, 10);

      let nextStatus = 'Received';
      if (missingQty > 0 && receivedQty > 0) nextStatus = 'Partial / Missing';
      else if (missingQty > 0 && receivedQty <= 0) nextStatus = 'Missing / Discrepancy';

      db.prepare(`
        UPDATE material_requests
        SET status = ?, received_quantity = ?, missing_quantity = ?, storage_location = ?,
            delivery_note_ref = ?, discrepancy_reason = ?, received_by = ?, received_at = ?
        WHERE id = ?
      `).run(
        nextStatus,
        cumulativeQty,
        missingQty,
        storageLocation,
        deliveryNoteRef || null,
        discrepancyReason || null,
        user.name || user.user_id,
        now,
        mr.id
      );

      if (mr.po_id) {
        db.prepare(`
          UPDATE purchase_orders
          SET status = ?, actual_delivery_date = ?, received_quantity = ?, missing_quantity = ?,
              storage_location = ?, delivery_note_ref = ?, discrepancy_reason = ?
          WHERE id = ?
        `).run(nextStatus, receivedDate, cumulativeQty, missingQty, storageLocation, deliveryNoteRef || null, discrepancyReason || null, mr.po_id);
      }

      if (mr.boq_reference) {
        db.prepare(`
          UPDATE procurement_items
          SET delivered_quantity = ?, outstanding_quantity = ?, actual_delivery = ?, storage_location = ?, status = ?
          WHERE project_id = ? AND boq_reference = ?
        `).run(cumulativeQty, missingQty, receivedDate, storageLocation, nextStatus, mr.project_id, mr.boq_reference);
      }

      const receiptId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO site_material_receipts (
          id, project_id, material_request_id, po_id, po_number, material, boq_reference,
          ordered_quantity, received_quantity, missing_quantity, unit, storage_location,
          delivery_note_ref, discrepancy_reason, status, received_by, received_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        receiptId,
        mr.project_id,
        mr.id,
        mr.po_id || null,
        mr.po_number || null,
        mr.material || mr.description || 'MEP Material',
        mr.boq_reference || null,
        orderedQty,
        receivedQty,
        missingQty,
        mr.unit || 'Item',
        storageLocation,
        deliveryNoteRef || null,
        discrepancyReason || null,
        nextStatus,
        user.name || user.user_id,
        now,
        now
      );

      writeAudit(user.user_id, 'material_requests', mr.id, mr.project_id, 'receive', mr, {
        status: nextStatus,
        received_quantity: receivedQty,
        missing_quantity: missingQty,
        storage_location: storageLocation,
        delivery_note_ref: deliveryNoteRef,
      });

      receiveStock(db,{po:mr.po_id,ordered:orderedQty,receipt:receiptId,project:mr.project_id,material:mr.material || mr.description || 'MEP Material',
        unit:mr.unit || 'Unit',sku:mr.boq_reference || mr.po_number,boq:mr.boq_reference,category:mr.discipline,
        location:storageLocation,quantity:receivedQty,note:deliveryNoteRef,now,
        actor:user.name || user.user_id,userId:user.user_id});
      db.exec('COMMIT');
      transactionOpen = false;
      res.status(201).json({
        ok: true,
        status: nextStatus,
        material_request: db.prepare('SELECT * FROM material_requests WHERE id = ?').get(mr.id),
        receipt: db.prepare('SELECT * FROM site_material_receipts WHERE id = ?').get(receiptId),
      });
    } catch (err: any) {
      if (transactionOpen) db.exec('ROLLBACK');
      if (err instanceof ReceiptConflict) {res.status(409).json({error:err.message}); return;}
      res.status(500).json({ error: err.message });
    }
  });

  // Record Site Material Receipt & Missing/Shortage directly on a Purchase Order
  app.post('/api/purchase_orders/:id/receive', authRequired, (req: Request, res: Response) => {
    let transactionOpen = false;
    try {
      const user = req.user!;
      if (!canEdit(user,"material_requests")) {
        res.status(403).json({ error: 'Material receipt access required' });
        return;
      }
      const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(req.params.id) as any;
      if (!po) {
        res.status(404).json({ error: 'Purchase Order not found' });
        return;
      }
      if (!hasProjectAccess(user, po.project_id)) {
        res.status(403).json({ error: 'No access to project' });
        return;
      }

      const body = req.body || {};
      // Older purchase orders did not store their quantity. Use the linked
      // material request only when the link identifies a single request.
      if(!issuedOrder(po.status)){res.status(409).json({error:"Issue the order before receiving"});return;}
      const linkedRequests = db.prepare('SELECT quantity,unit,material,description,boq_reference,discipline FROM material_requests WHERE project_id=? AND po_id=? LIMIT 2')
        .all(po.project_id,po.id) as any[];
      if (linkedRequests.length>1) {
        res.status(409).json({error:"Multiple material requests reference this order. Reconcile the links before receiving."}); return;
      }
      const linkedRequest = linkedRequests.length === 1 ? linkedRequests[0] : undefined;
      const orderedQty = Number(po.quantity ?? linkedRequest?.quantity);
      const unit = linkedRequest ? linkedRequest.unit || 'Unit' : po.unit || 'Lot';
      const material = linkedRequest ? linkedRequest.material || linkedRequest.description || 'MEP Material' : po.description || po.vendor || 'PO Delivery';
      const receivedQty = Number(body.received_quantity);
      if (!Number.isFinite(orderedQty) || orderedQty <= 0 || !Number.isFinite(receivedQty) || receivedQty <= 0) {
        res.status(400).json({ error: 'Valid positive ordered and shipment quantities required' });
        return;
      }
      const note = String(body.delivery_note_ref || '').trim();
      if (!note) {
        res.status(400).json({ error: 'Delivery note reference required' });
        return;
      }
      db.exec('BEGIN IMMEDIATE');
      transactionOpen = true;
      const previous = db.prepare(`SELECT COALESCE(SUM(received_quantity),0) AS qty FROM site_material_receipts WHERE project_id=? AND po_id=?`).get(po.project_id, po.id) as any;
      const duplicate = db.prepare(`SELECT id FROM site_material_receipts WHERE project_id=? AND trim(delivery_note_ref)=? COLLATE NOCASE AND po_id=?`).get(po.project_id, note, po.id);
      if (duplicate) {
        db.exec('ROLLBACK'); transactionOpen = false;
        res.status(409).json({ error: 'Delivery note already recorded for this order' });
        return;
      }
      const cumulativeQty = Number(previous.qty) + receivedQty;
      if (cumulativeQty > orderedQty + 0.00000001) {
        db.exec('ROLLBACK'); transactionOpen = false;
        res.status(400).json({ error: 'Shipment exceeds remaining order quantity' });
        return;
      }
      const missingQty = Math.max(0, orderedQty - cumulativeQty);
      const storageLocation = body.storage_location || po.storage_location || 'Site Store';
      const deliveryNoteRef = note;
      const discrepancyReason = body.discrepancy_reason || '';
      const now = new Date().toISOString();
      const receivedDate = body.received_date || now.slice(0, 10);

      let nextStatus = 'Received';
      if (missingQty > 0 && receivedQty > 0) nextStatus = 'Partial / Missing';
      else if (missingQty > 0 && receivedQty <= 0) nextStatus = 'Missing / Discrepancy';

      db.prepare(`
        UPDATE purchase_orders
        SET status = ?, actual_delivery_date = ?, received_quantity = ?, missing_quantity = ?,
            storage_location = ?, delivery_note_ref = ?, discrepancy_reason = ?
        WHERE id = ?
      `).run(nextStatus, receivedDate, cumulativeQty, missingQty, storageLocation, deliveryNoteRef || null, discrepancyReason || null, po.id);

      db.prepare(`
        UPDATE material_requests
        SET status = ?, received_quantity = ?, missing_quantity = ?, storage_location = ?,
            delivery_note_ref = ?, discrepancy_reason = ?, received_by = ?, received_at = ?
        WHERE po_id = ?
      `).run(nextStatus, cumulativeQty, missingQty, storageLocation, deliveryNoteRef || null, discrepancyReason || null, user.name || user.user_id, now, po.id);

      const receiptId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO site_material_receipts (
          id, project_id, po_id, po_number, material, ordered_quantity, received_quantity,
          missing_quantity, unit, storage_location, delivery_note_ref, discrepancy_reason,
          status, received_by, received_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        receiptId,
        po.project_id,
        po.id,
        po.po_number || null,
        material,
        orderedQty,
        receivedQty,
        missingQty,
        unit,
        storageLocation,
        deliveryNoteRef || null,
        discrepancyReason || null,
        nextStatus,
        user.name || user.user_id,
        now,
        now
      );

      writeAudit(user.user_id, 'purchase_orders', po.id, po.project_id, 'receive', po, {
        status: nextStatus,
        received_quantity: receivedQty,
        missing_quantity: missingQty,
      });

      receiveStock(db,{po:po.id,ordered:orderedQty,receipt:receiptId,project:po.project_id,material,unit,sku:linkedRequest?.boq_reference || po.po_number,
        boq:linkedRequest?.boq_reference,category:linkedRequest?.discipline || po.trade,
        location:storageLocation,quantity:receivedQty,note:deliveryNoteRef,now,
        actor:user.name || user.user_id,userId:user.user_id});
      db.exec('COMMIT');
      transactionOpen = false;
      res.status(201).json({
        ok: true,
        status: nextStatus,
        purchase_order: db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id),
        receipt: db.prepare('SELECT * FROM site_material_receipts WHERE id = ?').get(receiptId),
      });
    } catch (err: any) {
      if (transactionOpen) db.exec('ROLLBACK');
      if (err instanceof ReceiptConflict) {res.status(409).json({error:err.message}); return;}
      res.status(500).json({ error: err.message });
    }
  });

  // =========================================================================
  // SITE INVENTORY & WAREHOUSE MANAGEMENT (STOCK LEDGER, ISSUE & RETURN)
  // =========================================================================
  app.get('/api/inventory', authRequired, (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const projectId = req.query.project_id as string;
      let sql = 'SELECT * FROM inventory_items WHERE 1=1';
      const params: any[] = [];
      if (projectId && projectId !== 'ALL') {
        if (!hasProjectAccess(user, projectId)) {
          res.status(403).json({ error: 'No access to project' });
          return;
        }
        sql += ' AND project_id = ?';
        params.push(projectId);
      }
      sql += ' ORDER BY material ASC';
      const rows = (db.prepare(sql).all(...params) as any[]).map(r => ({
        ...r,
        low_stock: Number(r.current_stock || 0) <= Number(r.min_stock_level || 0),
      }));
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/inventory', authRequired, (req: Request, res: Response) => {
    let open = false;
    try {
      const user = req.user!;
      if (!canEdit(user,"material_requests")) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const { project_id, sku, material, category, unit, storage_location, current_stock, min_stock_level, unit_cost, boq_reference } = req.body || {};
      if (!project_id || !material) {
        res.status(400).json({ error: 'project_id and material required' });
        return;
      }
      if (!hasProjectAccess(user, project_id)) {
        res.status(403).json({ error: 'No access to project' });
        return;
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const qty = Number(current_stock || 0);
      if (![qty,Number(unit_cost || 0),Number(min_stock_level ?? 5)].every(n=>Number.isFinite(n)&&n>=0)) {
        res.status(422).json({error:"Invalid stock quantities or price"});return;
      }
      const code = String(sku || "").trim();
      db.exec("BEGIN IMMEDIATE"); open = true;
      const duplicate = code
        ? db.prepare("SELECT 1 FROM inventory_items WHERE project_id=? AND trim(sku)=? COLLATE NOCASE").get(project_id,code)
        : db.prepare("SELECT 1 FROM inventory_items WHERE project_id=? AND trim(material)=trim(?) COLLATE NOCASE AND trim(unit)=trim(?) COLLATE NOCASE").get(project_id,material,unit||"Unit");
      if (duplicate) {
        db.exec("ROLLBACK"); open = false;
        res.status(409).json({error:"Stock item already exists in this project"});return;
      }
      db.prepare(
        `INSERT INTO inventory_items (id, project_id, sku, material, category, unit, storage_location, current_stock, min_stock_level, unit_cost, boq_reference, last_updated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        project_id,
        code || `SKU-${id.slice(0, 6).toUpperCase()}`,
        material,
        category || 'MEP Material',
        unit || 'Unit',
        storage_location || 'Site Store',
        qty,
        Math.max(0, Number(min_stock_level ?? 5)),
        Math.max(0, Number(unit_cost || 0)),
        boq_reference || null,
        now,
        now
      );
      if (qty > 0) {
        db.prepare(
          `INSERT INTO stock_movements (id, project_id, inventory_item_id, movement_type, quantity, unit_cost, notes, created_by, created_at)
           VALUES (?, ?, ?, 'IN_GRN', ?, ?, 'Initial store stock', ?, ?)`
        ).run(crypto.randomUUID(), project_id, id, qty, Number(unit_cost || 0), user.name || user.user_id, now);
      }
      writeAudit(user.user_id, 'inventory_items', id, project_id, 'create', null, { material, current_stock: qty });
      db.exec("COMMIT"); open = false;
      res.status(201).json(db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(id));
    } catch (err: any) {
      if (open) db.exec("ROLLBACK");
      res.status(500).json({ error: err.message });
    }
  });

  // Serialize the balance check, ledger movement and audit as one unit.
  for (const action of ["issue", "return"] as const) {
    app.post(`/api/inventory/:id/${action}`, authRequired, (req: Request, res: Response) => {
      const user = req.user!;
      const body = req.body || {};
      const qty = Number(body.quantity);
      const issuing = action === "issue";
      const type = issuing ? "OUT_ISSUE" : "RETURN";
      const ref = String(body.reference_no || "").trim();
      const result = transaction(() => {
        check(canEdit(user,"material_requests"),"Forbidden",403);
        const item = db.prepare("SELECT * FROM inventory_items WHERE id=?").get(req.params.id) as any;
        check(item,"Inventory item not found",404);
        check(hasProjectAccess(user,item.project_id),"No access to project",403);
        check(Number.isFinite(qty) && qty>0 && qty<=1e9 && Number(qty.toFixed(9))===qty &&
          typeof body.quantity !== "boolean" && ref.length<=160,"Check quantity and reference",400);
        if (ref) {
          check(!db.prepare(`SELECT 1 FROM stock_movements WHERE inventory_item_id=?
            AND movement_type=? AND trim(reference_no)=? COLLATE NOCASE`).get(item.id,type,ref),
            "Movement reference already recorded",409);
        }
        let movementCost=Number(item.unit_cost || 0);
        if (issuing) {
          check(qty<=Number(item.current_stock),"Insufficient stock on hand",400);
        } else {
          const balance = db.prepare(`SELECT round(coalesce(sum(CASE
            WHEN movement_type='OUT_ISSUE' THEN quantity WHEN ${crewReturns} THEN -quantity ELSE 0 END),0),9) outstanding,
            sum(CASE WHEN movement_type='OUT_ISSUE' THEN quantity*unit_cost
              WHEN ${crewReturns} THEN -quantity*unit_cost ELSE 0 END) value
            FROM stock_movements WHERE project_id=? AND inventory_item_id=?`).get(item.project_id,item.id);
          check(qty<=Number(balance?.outstanding),"Return exceeds the quantity still issued to crews",409);
          // Value crew returns at the average of outstanding issues, independent of later purchases.
          movementCost=Number(balance?.value)/Number(balance?.outstanding);
          check(Number.isFinite(movementCost) && movementCost>=0,"Review the value of outstanding crew issues",409);
        }
        const now = new Date().toISOString();
        const movement = crypto.randomUUID();
        const costAfter=issuing ? movementCost : (Number(item.current_stock)*Number(item.unit_cost||0)+qty*movementCost)/(Number(item.current_stock)+qty);
        db.prepare("UPDATE inventory_items SET current_stock=ROUND(current_stock+?,9),unit_cost=?,last_updated=? WHERE id=?")
          .run(issuing ? -qty : qty,costAfter,now,item.id);
        db.prepare(`INSERT INTO stock_movements(id,project_id,inventory_item_id,movement_type,quantity,unit_cost,
          work_package_id,task_id,issued_to,reference_no,notes,created_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(movement,item.project_id,item.id,type,qty,movementCost,
            issuing ? projectPackage(db,item.project_id,body.task_id,body.work_package_id) : null,issuing && body.task_id || null,issuing && body.issued_to || null,
            ref || movement,body.notes || (issuing ? null : "Returned unused material to site store"),user.name || user.user_id,now);
        writeAudit(user.user_id,"inventory_items",item.id,item.project_id,action,item,{quantity:qty,reference_no:ref || movement});
        return {
          ok:true,
          item:db.prepare("SELECT * FROM inventory_items WHERE id=?").get(item.id),
          movement:db.prepare("SELECT * FROM stock_movements WHERE id=?").get(movement),
        };
      });
      res.status(201).json(result);
    });
  }

  app.get('/api/inventory/movements', authRequired, (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const projectId = req.query.project_id as string;
      let sql = `SELECT sm.*, ii.material, ii.sku, ii.unit
                 FROM stock_movements sm
                 JOIN inventory_items ii ON ii.id = sm.inventory_item_id
                 WHERE 1=1`;
      const params: any[] = [];
      if (projectId && projectId !== 'ALL') {
        if (!hasProjectAccess(user, projectId)) {
          res.status(403).json({ error: 'No access to project' });
          return;
        }
        sql += ' AND sm.project_id = ?';
        params.push(projectId);
      }
      sql += ' ORDER BY sm.created_at DESC LIMIT 300';
      res.json(db.prepare(sql).all(...params));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Global FX Reference Rates (USD Base)
  app.get('/api/fx/rates', authRequired, (_req: Request, res: Response) => {
    res.json({
      base: 'USD',
      rates: {
        USD: 1,
        EUR: 0.92,
        GBP: 0.79,
        AED: 3.6725,
        SAR: 3.75,
        QAR: 3.64,
        SGD: 1.34,
        INR: 84.2,
        AUD: 1.52,
      },
      updated_at: new Date().toISOString(),
    });
  });
}
