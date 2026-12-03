-- Short-lived, privacy-preserving counters for the public contact widget.
-- IP values are never stored: the Worker stores a keyed SHA-256 digest only.
CREATE TABLE IF NOT EXISTS widget_rate_limits (
  tenant_id TEXT NOT NULL,
  widget_id TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  ip_hash TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, widget_id, bucket, ip_hash),
  FOREIGN KEY (tenant_id, widget_id)
    REFERENCES widget_installations(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_widget_rate_limits_bucket
  ON widget_rate_limits(bucket);
