import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

type BoqMaterial = {
  id: string;
  project_id: string;
  item_number: string | null;
  description: string;
  specification: string | null;
  discipline: string | null;
  system: string | null;
  area: string | null;
  unit: string | null;
  revised_quantity?: number | null;
  tender_quantity: number | null;
};

/** Match requests by BOQ identity, never by description or item number. */
export function syncBoqMaterialRequest(db: DatabaseSync, item: BoqMaterial, userId: string): boolean {
  const quantity = Number(item.revised_quantity ?? item.tender_quantity);
  if (!Number.isFinite(quantity) || quantity < 0) return false;
  const existing = db.prepare(`
    SELECT id, status, po_id FROM material_requests
    WHERE project_id=? AND boq_item_id=? ORDER BY rowid LIMIT 1
  `).get(item.project_id, item.id);
  const specification = item.specification || item.description;
  const discipline = item.discipline ?? null;
  const system = item.system ?? null;
  const location = item.area ?? null;
  const unit = item.unit ?? null;
  const reference = item.item_number ?? null;
  if (existing) {
    if (existing.status === "Draft" && !existing.po_id) {
      db.prepare(`
        UPDATE material_requests
        SET material=?, item=?, description=?, specification=?, spec=?, discipline=?, system=?, location=?,
            quantity=?, unit=?, boq_reference=?, wbs_code=?
        WHERE id=?
      `).run(item.description, item.description, specification, specification, specification,
        discipline, system, location, quantity, unit, reference, reference, existing.id);
    }
    return false;
  }
  if (quantity === 0) return false;
  const workPackage = db.prepare(`
    SELECT MIN(id) AS id FROM work_packages
    WHERE project_id=? AND LOWER(TRIM(discipline))=LOWER(TRIM(?)) HAVING COUNT(*)=1
  `).get(item.project_id, discipline);
  db.prepare(`
    INSERT INTO material_requests (
      id, project_id, location, discipline, system, material, item, specification, spec,
      description, quantity, unit, boq_reference, boq_item_id, wbs_code, work_package_id, requested_by, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Draft')
  `).run(randomUUID(), item.project_id, location, discipline, system, item.description, item.description,
    specification, specification, specification, quantity, unit, reference, item.id,
    reference, workPackage?.id ?? null, userId);
  return true;
}
