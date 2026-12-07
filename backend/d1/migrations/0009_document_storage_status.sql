ALTER TABLE documents ADD COLUMN storage_status TEXT NOT NULL DEFAULT 'missing' CHECK (storage_status IN ('missing','stored'));
CREATE TABLE IF NOT EXISTS migration_document_blobs (
  tenant_id TEXT NOT NULL,
  import_job_id TEXT NOT NULL,
  legacy_id TEXT NOT NULL,
  source_key TEXT NOT NULL,
  object_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, import_job_id, legacy_id),
  UNIQUE (tenant_id, object_key),
  FOREIGN KEY (tenant_id, import_job_id) REFERENCES import_jobs(tenant_id, id) ON DELETE RESTRICT
);
