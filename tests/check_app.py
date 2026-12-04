from html.parser import HTMLParser
from pathlib import Path
import re
import json
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
html = (ROOT / "index.html").read_text(encoding="utf-8")
module = (ROOT / "modules-v2.js").read_text(encoding="utf-8")
worker = (ROOT / "sw.js").read_text(encoding="utf-8")
purchases = (ROOT / "purchases-v5.1.js").read_text(encoding="utf-8")
communications = (ROOT / "communications-v5.2.js").read_text(encoding="utf-8")
cashflow = (ROOT / "cashflow-v5.3.js").read_text(encoding="utf-8")
quality = (ROOT / "quality-v5.5.js").read_text(encoding="utf-8")
agent_v6 = (ROOT / "contact-agent-v6.js").read_text(encoding="utf-8")
manifest = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))

class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.sources = []
        self.title_count = 0
    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.title_count += 1
        if tag == "script":
            src = dict(attrs).get("src")
            if src:
                self.sources.append(src)

parser = Scripts()
parser.feed(html)
assert parser.sources.count("modules-v2.js") == 1, parser.sources
assert "modules-v2.js" in worker.split("const SHELL", 1)[1].split(";", 1)[0]
assert "purchases-v5.1.js" in worker.split("const SHELL", 1)[1].split(";", 1)[0]
assert '<script src="purchases-v5.1.js"></script>' in html
assert '<script src="communications-v5.2.js"></script>' in html
assert "artisania.communication.v5.2" in communications
assert "mailto:" in communications and "sms:" in communications
assert "communications" in module and "communicationTemplates" in module
assert "communications-v5.2.js" in worker
assert "artisania-v6-agent-contact" in worker
assert '<script src="cashflow-v5.3.js"></script>' in html
assert "artisania.bank.v5.3" in cashflow and "bankTransactions" in module
assert "cashflow-v5.3.js" in worker and "artisania-v6-agent-contact" in worker
assert "function parseCsv" in cashflow and "function importedRows" in cashflow
assert "TextDecoder" in cashflow and "windows-1252" in cashflow
assert "create-task" in communications and "communicationId" in communications
assert "confirm-payment" in cashflow and "Règlement confirmé depuis le rapprochement V5.4" in cashflow
assert (ROOT / "README_V5.md").is_file()
assert '<script src="quality-v5.5.js"></script>' in html
assert '<script src="contact-agent-v6.js"></script>' in html
assert "artisania.contact-agent.v6" in agent_v6 and "connectCRM" in agent_v6
assert "contact-agent-v6.js" in worker
assert "aucune communication" in agent_v6.lower() or "envoyée automatiquement" in agent_v6.lower()
assert "artisania-v6-agent-contact" in worker and "quality-v5.5.js" in worker
assert "function audit" in quality and "function overview" in quality
assert "data-v55" in quality and "read-only" in quality.lower()
assert "artisania.purchases.v5.1" in purchases
assert "purchaseLists" in purchases and "purchaseOrders" in purchases
assert "function openList" in purchases and "function openOrder" in purchases
assert "function openOrderDetail" in purchases and "function printOrder" in purchases
assert "hookBackupImport" not in purchases, "Undefined import hook must not be referenced"
assert "purchaseLists=Array.isArray(v.purchaseLists)" in module and "purchaseOrders=Array.isArray(v.purchaseOrders)" in module
assert "function priceComparison" in purchases and "function exportOrdersCsv" in purchases
assert "function requestMaterialPrice" in purchases and "data-act=\"requestprice\"" in purchases
assert "function exportCatalogCsv" in purchases and "data-act=\"exportcatalog\"" in purchases
assert "ArtisanIA" in html.split("</head>", 1)[0]
assert parser.title_count == 1, f"Expected one real HTML title element, got {parser.title_count}"
assert "artisans" in manifest["description"].lower()
assert manifest["lang"] == "fr"
assert all((ROOT / icon["src"]).is_file() for icon in manifest["icons"])
assert "artisania.business.v2" in module
assert "artisania.v1" in html, "Original quote storage key missing"
assert 'data-act="export-full-v1-v6"' in html, "Complete V1-V6 backup action missing"
assert "artisania-v1-v6-full-backup" in html, "Portable full backup format missing"
assert "documentsTrash" in html and "75*1024*1024" in html, "Full backup must preserve the document trash with a bounded export size"
assert "function migrateQuotes" in module
assert "function runCommand" in module
assert "invoices:[]" in module and "expenses:[]" in module
assert "Factures à suivre" in module
assert "overdueInvoices=unpaid.filter" in module and "Factures échues" in module
assert "if(!save())" in module

assert 'class="top-in"' in html, "Launcher host element missing"
assert "$('.top-in')?.append(launch)" in module, "Business-space launcher is not attached"
assert html.count('<script src="modules-v2.js"></script>') == 1
assert "quoteId:quoteKey" in module, "Quote-to-job migration key missing"
assert all(label in module for label in ["Prospects", "Chantiers", "Planning", "Factures à suivre"])

shell_match = re.search(r"const SHELL = \[(.*?)\];", worker, re.S)
assert shell_match, "Offline cache shell list missing"
shell_files = re.findall(r"['\"]([^'\"]+)['\"]", shell_match.group(1))
for asset in shell_files:
    if asset != "./":
        assert (ROOT / asset).is_file(), f"Offline cache asset missing: {asset}"
assert "modules-v2.js" in shell_files
assert "documents-v4-core.js" in shell_files
assert "documents-v4.js" in shell_files
assert (ROOT / "documents-v4-core.js").is_file()
assert (ROOT / "documents-v4.js").is_file()
assert '<script src="documents-v4-core.js"></script>' in html
assert '<script src="documents-v4.js"></script>' in html

inline_scripts = re.findall(r"<script((?:\s[^>]*)?)>(.*?)</script>", html, re.I | re.S)
assert len(inline_scripts) >= 2, f"Expected inline application scripts, got {len(inline_scripts)}"
for number, (attributes, source) in enumerate(inline_scripts, 1):
    if re.search(r""" \btype=["']application/ld\+json["']""".strip(), attributes, re.I):
        continue
    with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as temp:
        temp.write(source)
        temp.flush()
        subprocess.run(["node", "--check", temp.name], check=True)

subprocess.run(["node", "--check", str(ROOT / "modules-v2.js")], check=True)
subprocess.run(["node", "--check", str(ROOT / "purchases-v5.1.js")], check=True)
subprocess.run(["node", "--check", str(ROOT / "communications-v5.2.js")], check=True)
subprocess.run(["node", "--check", str(ROOT / "cashflow-v5.3.js")], check=True)
subprocess.run(["node", "--check", str(ROOT / "quality-v5.5.js")], check=True)
subprocess.run(["node", "--check", str(ROOT / "contact-agent-v6.js")], check=True)
subprocess.run(["node", "--check", str(ROOT / "sw.js")], check=True)
print("Static checks passed: scripts, launcher, PWA assets, separate storage, quote migration, modules and guarded saves.")
