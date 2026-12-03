#!/usr/bin/env python3
"""SQLite compatibility and tenant-boundary smoke tests for the D1 V7 schema."""
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "backend" / "d1" / "migrations" / "0001_platform_core.sql"
WIDGET_RATE_LIMITS = ROOT / "backend" / "d1" / "migrations" / "0003_widget_rate_limits.sql"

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

    required = {
        "tenants", "memberships", "platform_roles", "clients", "prospects",
        "jobs", "tasks", "task_actions", "calendar_events", "quotes",
        "quote_lines", "invoices", "invoice_payments", "expenses", "suppliers",
        "materials", "purchase_lists", "purchase_orders", "communications",
        "bank_transactions", "widget_installations", "inbound_requests",
        "documents", "import_jobs", "migration_id_map", "brain_entities", "brain_links",
        "widget_rate_limits",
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
    print("D1 schema smoke tests passed: tables, tenant-scoped legacy IDs, cross-tenant FK isolation, relation checks, and tenant-local relations.")

if __name__ == "__main__":
    main()
