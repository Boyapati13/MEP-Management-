CREATE TABLE IF NOT EXISTS drawing_takeoff_scales (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  revision_key TEXT NOT NULL,
  page INTEGER NOT NULL,
  aspect_ratio REAL NOT NULL,
  metres_per_height REAL NOT NULL,
  scale_key TEXT NOT NULL,
  points TEXT NOT NULL,
  reference_metres REAL NOT NULL,
  PRIMARY KEY (document_id, revision_key, page)
);

CREATE TABLE IF NOT EXISTS drawing_takeoff_measurements (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  revision_key TEXT NOT NULL,
  page INTEGER NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('length', 'area', 'count')),
  points TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  boq_item_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drawing_takeoff_sheet
ON drawing_takeoff_measurements (document_id, revision_key, page);
