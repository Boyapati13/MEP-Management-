import { Express, Request, Response } from "express";
import crypto from "crypto";
import { db, rowToDict } from "../db/connection";
import { authRequired, hasProjectAccess } from "../middleware/auth";
import { writeAudit } from "../services/auditService";

function canManage(req: Request) {
  return ["Admin", "ProjectManager", "CommercialManager"].includes(req.user!.role);
}

export function registerSelectionsController(app: Express): void {
  // ─── GET /api/projects/:projectId/selections ──────────────────────────────────
  app.get("/api/projects/:projectId/selections", authRequired, (req: Request, res: Response) => {
    try {
      const { projectId } = req.params;
      if (!hasProjectAccess(req.user!, projectId)) {
        return res.status(403).json({ error: "Access denied to project selections" });
      }

      if (["Worker", "Subcontractor"].includes(req.user!.role)) return res.status(403).json({ error: "Access denied" });
      // Fetch categories
      const categoriesRows = db
        .prepare("SELECT * FROM selection_categories WHERE project_id = ? ORDER BY cutoff_date ASC, created_at ASC")
        .all(projectId).filter((cat: any) => canManage(req) || cat.status !== "Draft");

      const categoryIds = categoriesRows.map((r: any) => r.id);
      let choicesMap: Record<string, any[]> = {};

      if (categoryIds.length > 0) {
        const placeholders = categoryIds.map(() => "?").join(",");
        const choicesRows = db
          .prepare(`SELECT * FROM selection_choices WHERE category_id IN (${placeholders}) ORDER BY is_baseline DESC, unit_price ASC`)
          .all(...categoryIds);

        for (const choice of choicesRows) {
          const dict = rowToDict(choice);
          if (dict) {
            if (!choicesMap[dict.category_id]) choicesMap[dict.category_id] = [];
            choicesMap[dict.category_id].push(dict);
          }
        }
      }

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      let totalAllowance = 0;
      let totalSelected = 0;
      let approvedCount = 0;
      let pendingCount = 0;
      let overdueCount = 0;

      const categories = categoriesRows.map((row: any) => {
        const cat = rowToDict(row)!;
        const choices = choicesMap[cat.id] || [];
        const selectedChoice = choices.find((c) => c.id === cat.selected_choice_id) || null;

        const allowanceAmount = Number(cat.allowance_amount) || 0;
        const selectedAmount = selectedChoice ? Number(selectedChoice.total_price) || 0 : 0;
        const variance = selectedChoice ? selectedAmount - allowanceAmount : 0;

        let daysUntilCutoff: number | null = null;
        let isOverdue = false;

        if (cat.cutoff_date) {
          const cutoff = new Date(cat.cutoff_date + "T00:00:00");
          const diffTime = cutoff.getTime() - today.getTime();
          daysUntilCutoff = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          isOverdue = daysUntilCutoff < 0 && cat.status !== "Approved";
        }

        totalAllowance += allowanceAmount;
        totalSelected += selectedAmount;

        if (cat.status === "Approved") {
          approvedCount++;
        } else {
          pendingCount++;
          if (isOverdue) overdueCount++;
        }

        return {
          ...cat,
          choices,
          selected_choice: selectedChoice,
          selected_amount: selectedAmount,
          variance,
          is_over_allowance: variance > 0,
          is_under_allowance: variance < 0,
          days_until_cutoff: daysUntilCutoff,
          is_overdue: isOverdue,
        };
      });

      const netVariance = totalSelected - totalAllowance;

      res.json({
        currency: (db.prepare("SELECT currency FROM projects WHERE id=?").get(projectId) as any)?.currency || '',
        categories,
        metrics: {
          total_allowance: totalAllowance,
          total_selected: totalSelected,
          net_variance: netVariance,
          categories_count: categories.length,
          approved_count: approvedCount,
          pending_count: pendingCount,
          overdue_count: overdueCount,
        },
      });
    } catch (err: any) {
      console.error("Error fetching selections:", err);
      res.status(500).json({ error: err.message || "Failed to load selections" });
    }
  });

  // ─── POST /api/projects/:projectId/selections/categories ─────────────────────
  app.post("/api/projects/:projectId/selections/categories", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { projectId } = req.params;
      if (!hasProjectAccess(req.user!, projectId)) {
        return res.status(403).json({ error: "Access denied" });
      }

      const { name, trade, allowance_amount, cutoff_date, boq_ref, task_id } = req.body;
      if (!name || !trade) {
        return res.status(400).json({ error: "Name and Trade are required" });
      }

      const id = "sel_cat_" + crypto.randomUUID().slice(0, 8);
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO selection_categories (
          id, project_id, name, trade, allowance_amount, cutoff_date,
          status, boq_ref, task_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'Pending Client Choice', ?, ?, ?, ?)
      `).run(
        id,
        projectId,
        name,
        trade,
        Number(allowance_amount) || 0,
        cutoff_date || null,
        boq_ref || null,
        task_id || null,
        now,
        now
      );

      writeAudit(req.user!.user_id, "selections", id, projectId, "CREATE_SELECTION_CATEGORY", null, {
        details: `Created selection allowance category: ${name} (${allowance_amount})`,
      });

      const created = rowToDict(db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(id));
      res.status(201).json(created);
    } catch (err: any) {
      console.error("Error creating selection category:", err);
      res.status(500).json({ error: err.message || "Failed to create selection category" });
    }
  });

  // ─── PUT /api/selections/categories/:categoryId ──────────────────────────────
  app.put("/api/selections/categories/:categoryId", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { categoryId } = req.params;
      const existing: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId);
      if (!existing) return res.status(404).json({ error: "Category not found" });

      if (!hasProjectAccess(req.user!, existing.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (existing.status === "Approved" || existing.change_order_id) return res.status(409).json({ error: "Selection locked" });
      const { name, trade, allowance_amount, cutoff_date, boq_ref, task_id, status } = req.body;
      if (status != null && !["Draft", "Pending Client Choice"].includes(status)) {
        return res.status(400).json({ error: "Use the selection workflow to record a choice" });
      }
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE selection_categories
        SET name = COALESCE(?, name),
            trade = COALESCE(?, trade),
            allowance_amount = COALESCE(?, allowance_amount),
            cutoff_date = COALESCE(?, cutoff_date),
            boq_ref = COALESCE(?, boq_ref),
            task_id = COALESCE(?, task_id),
            status = COALESCE(?, status),
            updated_at = ?
        WHERE id = ?
      `).run(
        name ?? null,
        trade ?? null,
        allowance_amount != null ? Number(allowance_amount) : null,
        cutoff_date ?? null,
        boq_ref ?? null,
        task_id ?? null,
        status ?? null,
        now,
        categoryId
      );

      const updated = rowToDict(db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId));
      writeAudit(req.user!.user_id, "selections", categoryId, existing.project_id, "UPDATE_SELECTION_CATEGORY", existing, updated);
      res.json(updated);
    } catch (err: any) {
      console.error("Error updating selection category:", err);
      res.status(500).json({ error: err.message || "Failed to update category" });
    }
  });

  // ─── DELETE /api/selections/categories/:categoryId ───────────────────────────
  app.delete("/api/selections/categories/:categoryId", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { categoryId } = req.params;
      const existing: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId);
      if (!existing) return res.status(404).json({ error: "Category not found" });

      if (!hasProjectAccess(req.user!, existing.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (existing.status === "Approved" || existing.change_order_id) return res.status(409).json({ error: "Selection locked" });
      db.prepare("DELETE FROM selection_choices WHERE category_id = ?").run(categoryId);
      db.prepare("DELETE FROM selection_categories WHERE id = ?").run(categoryId);
      writeAudit(req.user!.user_id, "selections", categoryId, existing.project_id, "DELETE_SELECTION_CATEGORY", existing, null);

      res.json({ success: true, message: "Category and options deleted" });
    } catch (err: any) {
      console.error("Error deleting category:", err);
      res.status(500).json({ error: err.message || "Failed to delete category" });
    }
  });

  // ─── POST /api/selections/categories/:categoryId/choices ─────────────────────
  app.post("/api/selections/categories/:categoryId/choices", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { categoryId } = req.params;
      const category: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId);
      if (!category) return res.status(404).json({ error: "Category not found" });

      if (!hasProjectAccess(req.user!, category.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (category.status === "Approved" || category.change_order_id) return res.status(409).json({ error: "Selection locked" });
      const {
        title,
        manufacturer,
        model_number,
        unit_price,
        quantity,
        lead_time_weeks,
        is_baseline,
        image_url,
        spec_sheet_url,
        description,
        technical_specs,
      } = req.body;

      if (!title) {
        return res.status(400).json({ error: "Choice title is required" });
      }

      const id = "sel_opt_" + crypto.randomUUID().slice(0, 8);
      const now = new Date().toISOString();
      const qty = Number(quantity) > 0 ? Number(quantity) : 1;
      const uPrice = Number(unit_price) >= 0 ? Number(unit_price) : 0;
      const totalPrice = qty * uPrice;

      db.prepare(`
        INSERT INTO selection_choices (
          id, category_id, title, manufacturer, model_number,
          unit_price, quantity, total_price, lead_time_weeks,
          is_baseline, image_url, spec_sheet_url, description,
          technical_specs, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        categoryId,
        title,
        manufacturer || null,
        model_number || null,
        uPrice,
        qty,
        totalPrice,
        Number(lead_time_weeks) || 2,
        is_baseline ? 1 : 0,
        image_url || null,
        spec_sheet_url || null,
        description || null,
        technical_specs || null,
        now
      );

      // If category has no selected choice yet and this is baseline, auto-select it
      if (!category.selected_choice_id && is_baseline) {
        db.prepare("UPDATE selection_categories SET selected_choice_id = ? WHERE id = ?").run(id, categoryId);
      }

      const created = rowToDict(db.prepare("SELECT * FROM selection_choices WHERE id = ?").get(id));
      writeAudit(req.user!.user_id, "selections", id, category.project_id, "CREATE_SELECTION_CHOICE", null, { category_id: categoryId, title });
      res.status(201).json(created);
    } catch (err: any) {
      console.error("Error creating choice:", err);
      res.status(500).json({ error: err.message || "Failed to create choice" });
    }
  });

  // ─── PUT /api/selections/choices/:choiceId ───────────────────────────────────
  app.put("/api/selections/choices/:choiceId", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { choiceId } = req.params;
      const choice: any = db.prepare("SELECT * FROM selection_choices WHERE id = ?").get(choiceId);
      if (!choice) return res.status(404).json({ error: "Choice not found" });

      const category: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(choice.category_id);
      if (!category || !hasProjectAccess(req.user!, category.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (category.status === "Approved" || category.change_order_id) return res.status(409).json({ error: "Selection locked" });
      const {
        title,
        manufacturer,
        model_number,
        unit_price,
        quantity,
        lead_time_weeks,
        is_baseline,
        image_url,
        spec_sheet_url,
        description,
        technical_specs,
      } = req.body;

      const qty = quantity != null ? Number(quantity) : choice.quantity;
      const uPrice = unit_price != null ? Number(unit_price) : choice.unit_price;
      const totalPrice = qty * uPrice;

      db.prepare(`
        UPDATE selection_choices
        SET title = COALESCE(?, title),
            manufacturer = COALESCE(?, manufacturer),
            model_number = COALESCE(?, model_number),
            unit_price = ?,
            quantity = ?,
            total_price = ?,
            lead_time_weeks = COALESCE(?, lead_time_weeks),
            is_baseline = COALESCE(?, is_baseline),
            image_url = COALESCE(?, image_url),
            spec_sheet_url = COALESCE(?, spec_sheet_url),
            description = COALESCE(?, description),
            technical_specs = COALESCE(?, technical_specs)
        WHERE id = ?
      `).run(
        title ?? null,
        manufacturer ?? null,
        model_number ?? null,
        uPrice,
        qty,
        totalPrice,
        lead_time_weeks != null ? Number(lead_time_weeks) : null,
        is_baseline != null ? (is_baseline ? 1 : 0) : null,
        image_url ?? null,
        spec_sheet_url ?? null,
        description ?? null,
        technical_specs ?? null,
        choiceId
      );

      const updated = rowToDict(db.prepare("SELECT * FROM selection_choices WHERE id = ?").get(choiceId));
      writeAudit(req.user!.user_id, "selections", choiceId, category.project_id, "UPDATE_SELECTION_CHOICE", choice, updated);
      res.json(updated);
    } catch (err: any) {
      console.error("Error updating choice:", err);
      res.status(500).json({ error: err.message || "Failed to update choice" });
    }
  });

  // ─── DELETE /api/selections/choices/:choiceId ─────────────────────────────────
  app.delete("/api/selections/choices/:choiceId", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { choiceId } = req.params;
      const choice: any = db.prepare("SELECT * FROM selection_choices WHERE id = ?").get(choiceId);
      if (!choice) return res.status(404).json({ error: "Choice not found" });

      const category: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(choice.category_id);
      if (!category || !hasProjectAccess(req.user!, category.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (category.status === "Approved" || category.change_order_id) return res.status(409).json({ error: "Selection locked" });
      // If this choice was the selected choice, clear it
      if (category.selected_choice_id === choiceId) {
        db.prepare("UPDATE selection_categories SET selected_choice_id = NULL, status = 'Pending Client Choice' WHERE id = ?").run(
          choice.category_id
        );
      }

      db.prepare("DELETE FROM selection_choices WHERE id = ?").run(choiceId);
      writeAudit(req.user!.user_id, "selections", choiceId, category.project_id, "DELETE_SELECTION_CHOICE", choice, null);
      res.json({ success: true, message: "Choice deleted" });
    } catch (err: any) {
      console.error("Error deleting choice:", err);
      res.status(500).json({ error: err.message || "Failed to delete choice" });
    }
  });

  // ─── POST /api/selections/categories/:categoryId/select (E-Signature & Approval) ───
  app.post("/api/selections/categories/:categoryId/select", authRequired, (req: Request, res: Response) => {
    try {
      const { categoryId } = req.params;
      const category: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId);
      if (!category) return res.status(404).json({ error: "Category not found" });

      if (!hasProjectAccess(req.user!, category.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (category.status === "Approved" || category.change_order_id) return res.status(409).json({ error: "Selection locked" });
      const { choice_id, approval_notes, lock_approval } = req.body;
      if (!canManage(req) && (req.user!.role !== "Client" || category.status === "Draft")) {
        return res.status(403).json({ error: "Selection access denied" });
      }
      const choice: any = db.prepare("SELECT * FROM selection_choices WHERE id = ? AND category_id = ?").get(choice_id, categoryId);

      if (!choice) {
        return res.status(400).json({ error: "Invalid choice selected for this category" });
      }

      const now = new Date().toISOString();
      const status = lock_approval === true ? "Approved" : "Selected";
      const signerName = status === "Approved" ? (req.user!.name || req.user!.user_id) : null;
      const sigToken = signerName ? "SIG-" + crypto.randomUUID() : null;

      db.prepare(`
        UPDATE selection_categories
        SET selected_choice_id = ?,
            status = ?,
            approved_by = ?,
            approved_at = ?,
            approval_notes = ?,
            signature_token = ?,
            updated_at = ?
        WHERE id = ?
      `).run(choice_id, status, signerName, signerName ? now : null, approval_notes || null, sigToken, now, categoryId);

      writeAudit(req.user!.user_id, "selections", categoryId, category.project_id, "APPROVE_SELECTION_CHOICE", null, {
        details: `Recorded selection: ${choice.title} for category ${category.name} (${status})`,
      });

      const updated = rowToDict(db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId));
      res.json({
        success: true,
        category: updated,
        selected_choice: rowToDict(choice),
      });
    } catch (err: any) {
      console.error("Error approving selection:", err);
      res.status(500).json({ error: err.message || "Failed to approve selection" });
    }
  });

  // ─── POST /api/selections/categories/:categoryId/create-variation (Auto Change Order) ───
  app.post("/api/selections/categories/:categoryId/create-variation", authRequired, (req: Request, res: Response) => {
    if (!canManage(req)) return res.status(403).json({ error: "Selection management access required" });
    try {
      const { categoryId } = req.params;
      const category: any = db.prepare("SELECT * FROM selection_categories WHERE id = ?").get(categoryId);
      if (!category) return res.status(404).json({ error: "Category not found" });

      if (!hasProjectAccess(req.user!, category.project_id)) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (category.change_order_id || category.status !== "Approved") return res.status(409).json({ error: "An approved, unlinked selection is required" });
      if (!category.selected_choice_id) {
        return res.status(400).json({ error: "Cannot create variation without an active selection" });
      }

      const choice: any = db.prepare("SELECT * FROM selection_choices WHERE id = ?").get(category.selected_choice_id);
      if (!choice) return res.status(404).json({ error: "Selected choice not found" });

      const allowance = Number(category.allowance_amount) || 0;
      const total = Number(choice.total_price) || 0;
      const variance = total - allowance;

      if (variance <= 0) {
        return res.status(400).json({ error: "Selection does not exceed allowance. No variation needed." });
      }

      const coId = "co_sel_" + crypto.randomUUID().slice(0, 8);
      const coNumber = `VoR-SEL-${(category.boq_ref || category.name.slice(0, 4)).replace(/[^a-zA-Z0-9]/g, "")}-${Math.floor(100 + Math.random() * 900)}`;
      const title = `Selection Upgrade: ${choice.title} over Allowance (${category.name})`;
      const reason = `Client selected upgrade option '${choice.title}' (${choice.manufacturer || "Custom"}) exceeding original allowance of ${allowance.toLocaleString()} by ${variance.toLocaleString()}.`;
      const today = new Date().toISOString().split("T")[0];

      db.prepare(`
        INSERT INTO change_orders (
          id, project_id, number, title, trade, reason,
          cost_impact, schedule_impact_days, date_raised, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Approved')
      `).run(coId, category.project_id, coNumber, title, category.trade, reason, variance, 0, today);

      // Link change order to category
      db.prepare("UPDATE selection_categories SET change_order_id = ? WHERE id = ?").run(coId, categoryId);

      writeAudit(req.user!.user_id, "change_orders", coId, category.project_id, "CREATE_CHANGE_ORDER_FROM_SELECTION", null, {
        details: `Generated change order ${coNumber} for ${variance} from selection overage`,
      });

      const changeOrder = rowToDict(db.prepare("SELECT * FROM change_orders WHERE id = ?").get(coId));
      res.status(201).json({
        success: true,
        change_order: changeOrder,
        variance,
      });
    } catch (err: any) {
      console.error("Error generating variation:", err);
      res.status(500).json({ error: err.message || "Failed to generate variation" });
    }
  });

}
