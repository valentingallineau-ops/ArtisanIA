-- Resumable, tenant-scoped migration execution metadata.
-- No business payload or document binary is stored in these control tables.

CREATE TABLE IF NOT EXISTS import_job_batches (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  import_job_id TEXT NOT NULL,
  batch_number INTEGER NOT NULL CHECK (batch_number > 0),
  collection TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','running','completed','failed','cancelled')),
  total_records INTEGER NOT NULL DEFAULT 0 CHECK (total_records >= 0),
  processed_records INTEGER NOT NULL DEFAULT 0 CHECK (processed_records >= 0),
  imported_records INTEGER NOT NULL DEFAULT 0 CHECK (imported_records >= 0),
  skipped_records INTEGER NOT NULL DEFAULT 0 CHECK (skipped_records >= 0),
  failed_records INTEGER NOT NULL DEFAULT 0 CHECK (failed_records >= 0),
  checksum_sha256 TEXT,
  cursor_source_id TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, import_job_id, batch_number),
  UNIQUE (tenant_id, import_job_id, id),
  FOREIGN KEY (tenant_id, import_job_id)
    REFERENCES import_jobs(tenant_id, id) ON DELETE RESTRICT,
  CHECK (processed_records <= total_records),
  CHECK (imported_records + skipped_records + failed_records <= processed_records)
);

CREATE INDEX IF NOT EXISTS idx_import_batches_job_status
  ON import_job_batches(tenant_id, import_job_id, status, batch_number);

CREATE TABLE IF NOT EXISTS import_job_records (
  tenant_id TEXT NOT NULL,
  import_job_id TEXT NOT NULL,
  batch_id TEXT,
  source_key TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','imported','skipped','failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  record_hash_sha256 TEXT,
  error_json TEXT CHECK (error_json IS NULL OR json_valid(error_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, import_job_id, source_key, source_type, source_id),
  FOREIGN KEY (tenant_id, import_job_id)
    REFERENCES import_jobs(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, import_job_id, batch_id)
    REFERENCES import_job_batches(tenant_id, import_job_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_import_records_job_status
  ON import_job_records(tenant_id, import_job_id, status);

CREATE INDEX IF NOT EXISTS idx_import_records_batch
  ON import_job_records(tenant_id, batch_id, status);

-- A target row may be mapped from only one legacy source within a tenant.
CREATE UNIQUE INDEX IF NOT EXISTS idx_migration_map_target_unique
  ON migration_id_map(tenant_id, target_type, target_id);
