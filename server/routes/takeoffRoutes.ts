import { createHash, randomUUID } from "node:crypto";
import { Express, Request, Response } from "express";
import { db } from "../db/connection";
import { authRequired, canAccessRecord, canEdit } from "../middleware/auth";
import { writeAudit } from "../services/auditService";
import { calibrateTakeoff, measureTakeoff, readTakeoffPoints, TakeoffScale } from "../../src/utils/takeoffGeometry";

type TakeoffDocument = {
  id: string;
  project_id: string;
  name: string;
  revision: string | null;
  discipline: string | null;
  attachment_data: string | null;
};

class TakeoffError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function documentScope(req: Request) {
  const user = req.user!;
  const document = db.prepare("SELECT * FROM documents WHERE id=?").get(req.params.id) as TakeoffDocument | undefined;
  if (!document || !canAccessRecord(user, document, "view", "documents")) {
    throw new TakeoffError("Drawing not found.", 404);
  }
  if (!["Admin", "ProjectManager", "CommercialManager", "SiteEngineer"].includes(user.role)) {
    throw new TakeoffError("This role does not have drawing takeoff access.", 403);
  }
  if (!document.attachment_data) throw new TakeoffError("Upload a drawing before starting a takeoff.", 400);
  const revision = createHash("sha256").update(document.revision ?? "").update("\0").update(document.attachment_data).digest("hex");
  return { document, revision, user };
}

function readPage(input: unknown) {
  const page = typeof input === "string" && /^\d+$/.test(input) ? Number(input) : input;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 10000) {
    throw new RangeError("Choose a valid drawing page.");
  }
  return page;
}

function readScale(id: string, revision: string, page: number) {
  const row = db.prepare(`
    SELECT aspect_ratio, metres_per_height, points, reference_metres, scale_key
    FROM drawing_takeoff_scales WHERE document_id=? AND revision_key=? AND page=?
  `).get(id, revision, page) as (TakeoffScale & { points: string; scale_key: string; reference_metres: number }) | undefined;
  return row ? { ...row, points: JSON.parse(row.points) } : null;
}

function measurementInput(input: Record<string, unknown> | undefined) {
  const page = readPage(input?.page);
  const points = readTakeoffPoints(input?.points);
  const kind = input?.kind;
  const label = typeof input?.label === "string" ? input.label.trim() : "";
  if (!label || label.length > 180) throw new RangeError("Enter a measurement name of up to 180 characters.");
  if (kind !== "length" && kind !== "area" && kind !== "count") throw new RangeError("Choose a measurement type.");
  return { page, points, kind, label } as const;
}

function currentMeasurement(req: Request, document: TakeoffDocument, revision: string) {
  const row = db.prepare(`
    SELECT * FROM drawing_takeoff_measurements WHERE id=? AND document_id=? AND revision_key=?
  `).get(req.params.measurementId, document.id, revision);
  if (!row) throw new TakeoffError("Measurement not found.", 404);
  return row;
}

function evaluateMeasurement(req: Request, document: TakeoffDocument, revision: string, input: ReturnType<typeof measurementInput>) {
  const scale = readScale(document.id, revision, input.page);
  if (input.kind !== "count" && scale && scale.scale_key !== req.body?.scale_key) {
    throw new TakeoffError("The page scale changed. Reload the page before saving.", 409);
  }
  return measureTakeoff(input.kind, input.points, scale);
}

function handle(res: Response, run: () => void) {
  try {
    run();
  } catch (error) {
    if (error instanceof TakeoffError || error instanceof RangeError) {
      res.status(error instanceof TakeoffError ? error.status : 400).json({ error: error.message });
      return;
    }
    throw error;
  }
}

function change<T>(req: Request, run: (scope: ReturnType<typeof documentScope>) => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const scope = documentScope(req);
    if (req.body?.revision !== scope.revision) {
      throw new TakeoffError("The drawing revision changed. Reopen the drawing before saving.", 409);
    }
    const result = run(scope);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function registerTakeoffRoutes(app: Express) {
  const path = "/api/documents/:id/takeoff";
  app.get(path, authRequired, (req, res) => handle(res, () => {
    const { document, revision, user } = documentScope(req);
    const page = readPage(req.query.page ?? 1);
    const measurements = db.prepare(`
      SELECT id, page, label, kind, points, quantity, unit, boq_item_id
      FROM drawing_takeoff_measurements WHERE document_id=? AND revision_key=?
      ORDER BY page, created_at, id
    `).all(document.id, revision).map((row) => ({ ...row, points: JSON.parse(String(row.points)) }));
    res.json({
      revision, page, scale: readScale(document.id, revision, page),
      can_export_to_boq: canEdit(user, "budget"), measurements,
    });
  }));

  app.put(`${path}/scale`, authRequired, (req, res) => handle(res, () => {
    const page = readPage(req.body?.page);
    const points = readTakeoffPoints(req.body?.points);
    const metres = req.body?.reference_metres;
    const scale = calibrateTakeoff(points, req.body?.aspect_ratio, metres);
    const result = change(req, ({ document, revision, user }) => {
      const measurements = db.prepare(`
        SELECT id, kind, points, boq_item_id FROM drawing_takeoff_measurements
        WHERE document_id=? AND revision_key=? AND page=? AND kind IN ('length','area')
      `).all(document.id, revision, page) as { id: string; kind: 'length' | 'area'; points: string; boq_item_id: string | null }[];
      if (measurements.some((measurement) => measurement.boq_item_id)) {
        throw new TakeoffError("This scale is used by a BOQ line. Use a new drawing revision for a different scale.", 409);
      }
      const scale_key = randomUUID();
      db.prepare(`
        INSERT INTO drawing_takeoff_scales
          (document_id, revision_key, page, aspect_ratio, metres_per_height, scale_key, points, reference_metres)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(document_id, revision_key, page) DO UPDATE SET aspect_ratio=excluded.aspect_ratio,
          metres_per_height=excluded.metres_per_height, scale_key=excluded.scale_key,
          points=excluded.points, reference_metres=excluded.reference_metres
      `).run(document.id, revision, page, scale.aspect_ratio, scale.metres_per_height, scale_key, JSON.stringify(points), metres);
      const update = db.prepare("UPDATE drawing_takeoff_measurements SET quantity=? WHERE id=?");
      for (const measurement of measurements) {
        const quantity = measureTakeoff(measurement.kind, readTakeoffPoints(JSON.parse(measurement.points)), scale).quantity;
        update.run(quantity, measurement.id);
      }
      return { document, user, scale: { ...scale, scale_key, points, reference_metres: metres } };
    });
    writeAudit(result.user.user_id, "takeoff", result.document.id, result.document.project_id, "calibrate", null, { page, reference_metres: metres });
    res.json(result.scale);
  }));

  app.post(`${path}/measurements`, authRequired, (req, res) => handle(res, () => {
    const input = measurementInput(req.body);
    const { page, points, kind, label } = input;
    const result = change(req, ({ document, revision, user }) => {
      const measurement = { id: randomUUID(), ...input, ...evaluateMeasurement(req, document, revision, input), boq_item_id: null };
      db.prepare(`
        INSERT INTO drawing_takeoff_measurements
          (id, document_id, revision_key, page, label, kind, points, quantity, unit, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(measurement.id, document.id, revision, page, label, kind, JSON.stringify(points),
        measurement.quantity, measurement.unit, user.user_id, new Date().toISOString());
      return { document, user, measurement };
    });
    writeAudit(result.user.user_id, "takeoff", result.measurement.id, result.document.project_id, "measure", null, {
      page, kind, quantity: result.measurement.quantity, unit: result.measurement.unit,
    });
    res.status(201).json(result.measurement);
  }));

  app.put(`${path}/measurements/:measurementId`, authRequired, (req, res) => handle(res, () => {
    const input = measurementInput(req.body);
    const result = change(req, ({ document, revision, user }) => {
      const current = currentMeasurement(req, document, revision);
      if (current.boq_item_id) throw new TakeoffError("A measurement linked to the BOQ cannot be changed.", 409);
      if (current.page !== input.page || current.kind !== input.kind) {
        throw new TakeoffError("Edit the measurement on its original page and with its original type.", 400);
      }
      const measurement = { id: req.params.measurementId, ...input, ...evaluateMeasurement(req, document, revision, input), boq_item_id: null };
      db.prepare(`
        UPDATE drawing_takeoff_measurements SET label=?, points=?, quantity=?, unit=? WHERE id=?
      `).run(input.label, JSON.stringify(input.points), measurement.quantity, measurement.unit, measurement.id);
      return { user, document, measurement };
    });
    writeAudit(result.user.user_id, "takeoff", result.measurement.id, result.document.project_id, "edit_measurement", null,
      { quantity: result.measurement.quantity, unit: result.measurement.unit });
    res.json(result.measurement);
  }));

  app.delete(`${path}/measurements/:measurementId`, authRequired, (req, res) => handle(res, () => {
    const result = change(req, ({ document, revision, user }) => {
      const measurement = currentMeasurement(req, document, revision);
      if (measurement.boq_item_id) throw new TakeoffError("A measurement linked to the BOQ cannot be removed.", 409);
      db.prepare("DELETE FROM drawing_takeoff_measurements WHERE id=?").run(req.params.measurementId);
      return { document, user };
    });
    writeAudit(result.user.user_id, "takeoff", req.params.measurementId, result.document.project_id, "delete");
    res.json({ ok: true });
  }));

  app.post(`${path}/measurements/:measurementId/boq`, authRequired, (req, res) => handle(res, () => {
    const result = change(req, ({ document, revision, user }) => {
      if (!canEdit(user, "budget")) throw new TakeoffError("BOQ edit permission is required.", 403);
      const row = currentMeasurement(req, document, revision);
      if (row.boq_item_id) {
        const linked = db.prepare("SELECT id FROM boq_items WHERE project_id=? AND id=?").get(document.project_id, row.boq_item_id);
        if (!linked) throw new TakeoffError("The linked BOQ line has been removed. Review the measurement before entering a replacement.", 409);
        return { document, user, boq_item_id: row.boq_item_id, created: false };
      }
      const boq_item_id = randomUUID();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO boq_items (
          id, project_id, item_number, description, specification, unit, tender_quantity,
          revised_quantity, tender_rate, tender_amount, discipline, source_document_id, imported_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
      `).run(boq_item_id, document.project_id, "TO-" + boq_item_id.slice(0, 8).toUpperCase(), row.label,
        `Takeoff from ${document.name}, ${document.revision || "unlabelled revision"}, page ${row.page}. Rate pending review.`,
        row.unit, row.quantity, row.quantity, document.discipline, document.id, now, now);
      db.prepare("UPDATE drawing_takeoff_measurements SET boq_item_id=? WHERE id=?").run(boq_item_id, row.id);
      return { document, user, boq_item_id, created: true };
    });
    if (result.created) {
      writeAudit(result.user.user_id, "budget", String(result.boq_item_id), result.document.project_id,
        "create_from_takeoff", null, { document_id: result.document.id, measurement_id: req.params.measurementId });
    }
    res.status(result.created ? 201 : 200).json({ boq_item_id: result.boq_item_id, created: result.created });
  }));
}
