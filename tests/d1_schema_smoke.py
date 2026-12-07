#!/usr/bin/env python3
"""SQLite compatibility and tenant-boundary smoke tests for the D1 V7 schema."""
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "backend" / "d1" / "migrations" / "0001_platform_core.sql"
WIDGET_RATE_LIMITS = ROOT / "backend" / "d1" / "migrations" / "0003_widget_rate_limits.sql"
IMPORT_BATCHES = ROOT / "backend" / "d1" / "migrations" / "0004_resumable_import_batches.sql"
MIGRATION_TARGETS = ROOT / "backend" / "d1" / "migrations" / "0005_migration_targets.sql"

def expect_integrity_error(db, sql, params):
    try:
        db.execute(sql, params)
    except sqlite3.IntegrityError:
        return
    raise AssertionError("Expected SQLite integrity constraint to reject: " + sql)

def main():
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(SCHEMA.read_text(encoding="utf-8"))
    db.executescript(WIDGET_RATE_LIMITS.read_text(encoding="utf-8"))
    db.executescript(IMPORT_BATCHES.read_text(encoding="utf-8"))
    db.executescript(MIGRATION_TARGETS.read_text(encoding="utf-8"))

    required = {
        "tenants", "memberships", "platform_roles", "clients", "prospects",
        "jobs", "tasks", "task_actions", "calendar_events", "quotes",
        "quote_lines", "invoices", "invoice_payments", "expenses", "suppliers",
        "materials", "purchase_lists", "purchase_orders", "communications",
        "bank_transactions", "widget_installations", "inbound_requests",
        "documents", "import_jobs", "migration_id_map", "import_job_batches", "import_job_records",
        "brain_entities", "brain_links", "widget_rate_limits", "agent_settings",
    }
    found = {row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )}
    missing = required - found
    assert not missing, f"Missing tables: {sorted(missing)}"

    now = "2026-12-03T12:00:00Z"
    db.execute("INSERT INTO tenants(id,name,created_at,updated_at) VALUES (?,?,?,?)",
               ("tenant-a", "Entreprise A", now, now))
    db.execute("INSERT INTO tenants(id,name,created_at,updated_at) VALUES (?,?,?,?)",
               ("tenant-b", "Entreprise B", now, now))

    # Import progress is tenant-bound, resumable and idempotent by source identity.
    db.execute(
        "INSERT INTO import_jobs(tenant_id,id,source_format,source_version,status,manifest_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        ("tenant-a", "import-a", "artisania-v1-v6-full-backup", "1", "preview", "{}", now, now),
    )
    db.execute(
        "INSERT INTO import_jobs(tenant_id,id,source_format,source_version,status,manifest_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        ("tenant-a", "import-b", "artisania-v1-v6-full-backup", "1", "preview", "{}", now, now),
    )

    # SQLite's changes() lets the confirmation audit row be conditional on
    # the immediately preceding state transition inside one D1 batch.
    db.execute(
        "UPDATE import_jobs SET status='confirmed' WHERE tenant_id=? AND id=? AND status='preview'",
        ("tenant-a", "import-a"),
    )
    db.execute(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) "
        "SELECT ?, ?, ?, 'migration.preview_confirmed', 'import_job', ?, '{}', ? WHERE changes() > 0",
        ("audit-import-a", "tenant-a", "user-a", "import-a", now),
    )
    first_audit_count = db.execute(
        "SELECT COUNT(*) FROM audit_events WHERE tenant_id=? AND entity_id=? AND action='migration.preview_confirmed'",
        ("tenant-a", "import-a"),
    ).fetchone()[0]
    assert first_audit_count == 1, "A successful migration confirmation must create its audit row."
    db.execute(
        "UPDATE import_jobs SET status='confirmed' WHERE tenant_id=? AND id=? AND status='preview'",
        ("tenant-a", "import-a"),
    )
    db.execute(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) "
        "SELECT ?, ?, ?, 'migration.preview_confirmed', 'import_job', ?, '{}', ? WHERE changes() > 0",
        ("audit-import-a-duplicate", "tenant-a", "user-a", "import-a", now),
    )
    second_audit_count = db.execute(
        "SELECT COUNT(*) FROM audit_events WHERE tenant_id=? AND entity_id=? AND action='migration.preview_confirmed'",
        ("tenant-a", "import-a"),
    ).fetchone()[0]
    assert second_audit_count == 1, "A no-op confirmation must not create a duplicate audit row."

    db.execute(
        "INSERT INTO import_jobs(tenant_id,id,source_format,source_version,status,manifest_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        ("tenant-a", "import-c", "artisania-v1-v6-full-backup", "1", "preview", "{}", now, now),
    )
    db.execute(
        "UPDATE import_jobs SET status='cancelled' WHERE tenant_id=? AND id=? AND status='preview'",
        ("tenant-a", "import-c"),
    )
    db.execute(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) "
        "SELECT ?, ?, ?, 'migration.preview_cancelled', 'import_job', ?, '{}', ? WHERE changes() > 0",
        ("audit-import-c", "tenant-a", "user-a", "import-c", now),
    )
    cancel_audit_count = db.execute(
        "SELECT COUNT(*) FROM audit_events WHERE tenant_id=? AND entity_id=? AND action='migration.preview_cancelled'",
        ("tenant-a", "import-c"),
    ).fetchone()[0]
    assert cancel_audit_count == 1, "A successful migration cancellation must create its audit row."
    db.execute(
        "UPDATE import_jobs SET status='cancelled' WHERE tenant_id=? AND id=? AND status='preview'",
        ("tenant-a", "import-c"),
    )
    db.execute(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) "
        "SELECT ?, ?, ?, 'migration.preview_cancelled', 'import_job', ?, '{}', ? WHERE changes() > 0",
        ("audit-import-c-duplicate", "tenant-a", "user-a", "import-c", now),
    )
    assert db.execute(
        "SELECT COUNT(*) FROM audit_events WHERE tenant_id=? AND entity_id=? AND action='migration.preview_cancelled'",
        ("tenant-a", "import-c"),
    ).fetchone()[0] == 1, "A no-op cancellation must not create a duplicate audit row."
    db.execute(
        "INSERT INTO import_job_batches(tenant_id,id,import_job_id,batch_number,collection,status,total_records,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        ("tenant-a", "batch-a", "import-a", 1, "clients", "pending", 1, now, now),
    )
    db.execute(
        "INSERT INTO import_job_batches(tenant_id,id,import_job_id,batch_number,collection,status,total_records,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        ("tenant-a", "batch-b", "import-b", 1, "clients", "pending", 1, now, now),
    )
    db.execute(
        "INSERT INTO import_job_records(tenant_id,import_job_id,batch_id,source_key,source_type,source_id,target_type,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        ("tenant-a", "import-a", "batch-a", "artisania.business.v2", "client", "local-client-1", "clients", "pending", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO import_job_batches(tenant_id,id,import_job_id,batch_number,collection,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-b", "batch-cross-tenant", "import-a", 1, "clients", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO import_job_records(tenant_id,import_job_id,batch_id,source_key,source_type,source_id,target_type,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        ("tenant-b", "import-a", "batch-a", "artisania.business.v2", "client", "foreign-record", "clients", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO import_job_records(tenant_id,import_job_id,batch_id,source_key,source_type,source_id,target_type,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        ("tenant-a", "import-a", "batch-b", "artisania.business.v2", "client", "wrong-job-batch", "clients", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO import_job_records(tenant_id,import_job_id,batch_id,source_key,source_type,source_id,target_type,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        ("tenant-a", "import-a", "batch-a", "artisania.business.v2", "client", "local-client-1", "clients", now, now),
    )
    db.execute(
        "INSERT INTO migration_id_map(tenant_id,source_key,source_type,source_id,target_type,target_id,created_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-a", "artisania.business.v2", "client", "local-client-1", "clients", "client-a", now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO migration_id_map(tenant_id,source_key,source_type,source_id,target_type,target_id,created_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-a", "artisania.business.v2.backup", "client", "local-client-1", "clients", "client-a-duplicate", now),
    )
    db.execute(
        "INSERT INTO agent_settings(tenant_id,business_name,welcome_message,acknowledgement_message,settings_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-a", "Atelier A", "Bonjour", "Demande reçue", "{}", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO agent_settings(tenant_id,business_name,settings_json,created_at,updated_at) VALUES (?,?,?,?,?)",
        ("tenant-missing", "Atelier B", "{}", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO migration_id_map(tenant_id,source_key,source_type,source_id,target_type,target_id,created_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-a", "artisania.business.v2", "client", "local-client-2", "clients", "client-a", now),
    )

    db.execute(
        "INSERT INTO widget_installations(tenant_id,id,public_id,label,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-a", "widget-a", "a" * 64, "Site A", "active", now, now),
    )
    db.execute(
        "INSERT INTO widget_rate_limits(tenant_id,widget_id,bucket,ip_hash,request_count,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-a", "widget-a", 123, "hashed-ip", 1, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO widget_rate_limits(tenant_id,widget_id,bucket,ip_hash,request_count,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-b", "widget-a", 123, "other-hash", 1, now),
    )
    db.execute("INSERT INTO clients(tenant_id,id,legacy_id,name,created_at,updated_at) VALUES (?,?,?,?,?,?)",
               ("tenant-a", "client-a", "local-1", "Client A", now, now))
    db.execute("INSERT INTO clients(tenant_id,id,legacy_id,name,created_at,updated_at) VALUES (?,?,?,?,?,?)",
               ("tenant-b", "client-b", "local-1", "Client B", now, now))

    # Same legacy ID is valid in different tenants, but not twice in one tenant.
    expect_integrity_error(
        db,
        "INSERT INTO clients(tenant_id,id,legacy_id,name,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-a", "client-a-duplicate", "local-1", "Doublon", now, now),
    )

    # A tenant-B job cannot point to tenant-A's client.
    expect_integrity_error(
        db,
        "INSERT INTO jobs(tenant_id,id,client_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-b", "job-b", "client-a", "Chantier interdit", now, now),
    )
    db.execute(
        "INSERT INTO jobs(tenant_id,id,client_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-a", "job-a", "client-a", "Chantier A", now, now),
    )
    db.execute(
        "INSERT INTO tasks(tenant_id,id,client_id,job_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
        ("tenant-a", "task-a", "client-a", "job-a", "Rappeler le client", now, now),
    )
    db.execute(
        "INSERT INTO task_actions(tenant_id,id,task_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-a", "action-a", "task-a", "Confirmer le rendez-vous", now, now),
    )

    # A request cannot simultaneously resolve to a client and a prospect.
    db.execute(
        "INSERT INTO prospects(tenant_id,id,name,created_at,updated_at) VALUES (?,?,?,?,?)",
        ("tenant-a", "prospect-a", "Prospect A", now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO inbound_requests(tenant_id,id,client_id,prospect_id,name,message,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        ("tenant-a", "request-invalid", "client-a", "prospect-a", "Contact", "Besoin", now, now),
    )

    # Bank movement cannot be linked to both an invoice and an expense.
    db.execute(
        "INSERT INTO invoices(tenant_id,id,amount_cents,created_at,updated_at) VALUES (?,?,?,?,?)",
        ("tenant-a", "invoice-a", 10000, now, now),
    )
    db.execute(
        "INSERT INTO expenses(tenant_id,id,title,amount_cents,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        ("tenant-a", "expense-a", "Achat", 5000, now, now),
    )
    expect_integrity_error(
        db,
        "INSERT INTO bank_transactions(tenant_id,id,description,amount_cents,linked_invoice_id,linked_expense_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        ("tenant-a", "bank-invalid", "Mouvement", 5000, "invoice-a", "expense-a", now, now),
    )

    violations = list(db.execute("PRAGMA foreign_key_check"))
    assert not violations, f"Foreign key violations: {violations}"
    print("D1 schema smoke tests passed: tenant isolation, business relations, idempotent source mapping, resumable import batches, and atomic migration confirmation/cancellation audit semantics.")

if __name__ == "__main__":
    main()
