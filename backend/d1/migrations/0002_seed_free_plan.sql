-- Seed the initial no-cost plan used by new artisan workspaces.
-- This does not activate billing or connect a payment provider.
INSERT OR IGNORE INTO plans (plan_key, label, active, limits_json, created_at)
VALUES ('free', 'Gratuit - prototype', 1, '{"billing":"disabled","purpose":"development"}', '2026-12-03T00:00:00.000Z');
