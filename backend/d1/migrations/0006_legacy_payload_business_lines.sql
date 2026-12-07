ALTER TABLE quote_lines ADD COLUMN legacy_payload_json TEXT CHECK (legacy_payload_json IS NULL OR json_valid(legacy_payload_json));
ALTER TABLE invoice_payments ADD COLUMN legacy_payload_json TEXT CHECK (legacy_payload_json IS NULL OR json_valid(legacy_payload_json));
