-- Durable storage for the V6 contact-agent preferences, independent of a public widget.
CREATE TABLE IF NOT EXISTS agent_settings (
  tenant_id TEXT PRIMARY KEY,
  business_name TEXT,
  welcome_message TEXT,
  acknowledgement_message TEXT,
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  legacy_payload_json TEXT CHECK (legacy_payload_json IS NULL OR json_valid(legacy_payload_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT
);

-- A legacy record can only map once per tenant and collection, even if a duplicate
-- appears under a second historical source key. The normalizer chooses the canonical source.
CREATE UNIQUE INDEX IF NOT EXISTS idx_migration_map_source_identity
  ON migration_id_map(tenant_id, source_type, source_id);
