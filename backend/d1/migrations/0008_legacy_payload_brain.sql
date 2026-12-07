ALTER TABLE brain_entities ADD COLUMN legacy_payload_json TEXT CHECK (legacy_payload_json IS NULL OR json_valid(legacy_payload_json));
ALTER TABLE brain_links ADD COLUMN legacy_payload_json TEXT CHECK (legacy_payload_json IS NULL OR json_valid(legacy_payload_json));
