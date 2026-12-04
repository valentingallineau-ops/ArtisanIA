/* ArtisanIA V7 — convertisseur déterministe V1–V6 vers le modèle métier V7.
 * Pur : aucun accès navigateur, aucun appel réseau, aucune écriture.
 * Les identifiants cible sont volontairement laissés au futur importeur serveur.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ArtisanIAMigrationNormalizerV7 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const KEY = {
    v1: "artisania.v1",
    business: "artisania.business.v2",
    purchases: "artisania.purchases.v5.1",
    communications: "artisania.communication.v5.2",
    bank: "artisania.bank.v5.3",
    contact: "artisania.contact-agent.v6",
    brain: "artisania.brain.memory.v1"
  };

  const COLLECTIONS = [
    "priceItems", "clients", "prospects", "jobs", "tasks", "taskActions",
    "calendarEvents", "notes", "quotes", "quoteLines", "invoices",
    "invoicePayments", "expenses", "suppliers", "materials",
    "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines",
    "communications", "communicationTemplates", "bankTransactions",
    "inboundRequests", "documents", "brainEntities", "brainLinks"
  ];

  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const list = value => Array.isArray(value) ? value : [];
  const str = value => value == null ? "" : String(value).trim();
  const nullable = value => str(value) || null;
  const raw = value => {
    try { return JSON.stringify(value == null ? null : value); }
    catch (_) { return "null"; }
  };

  function parseSource(storage, key, issues) {
    const source = storage && storage[key];
    if (source == null) return null;
    if (typeof source !== "string") {
      issues.push({ level: "error", source: key, message: "La valeur de la source n'est pas une chaîne JSON." });
      return null;
    }
    try {
      const parsed = JSON.parse(source);
      if (!object(parsed)) throw new Error("objet attendu");
      return parsed;
    } catch (_) {
      issues.push({ level: "error", source: key, message: "JSON invalide ; cette source ne sera pas convertie." });
      return null;
    }
  }

  function eurosToCents(value) {
    if (value == null || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) : null;
    let input = str(value).replace(/[€\s\u00a0]/g, "");
    if (!input || !/^[+-]?[0-9.,]+$/.test(input)) return null;
    const comma = input.lastIndexOf(",");
    const dot = input.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      if (comma > dot) input = input.replace(/\./g, "").replace(",", ".");
      else input = input.replace(/,/g, "");
    } else if (comma >= 0) {
      input = input.replace(",", ".");
    }
    const amount = Number(input);
    return Number.isFinite(amount) ? Math.round(amount * 100) : null;
  }

  function normalizeDate(value, source, field, issues) {
    const input = str(value);
    if (!input) return null;
    if (/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(input)) {
      const datePart = input.slice(0, 10);
      const [year, month, day] = datePart.split("-").map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return datePart;
      issues.push({ level: "warning", source, message: "Date ISO invalide dans le champ " + field + " : " + input + "." });
      return null;
    }
    const french = input.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
    if (french) {
      const day = Number(french[1]), month = Number(french[2]), year = Number(french[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
        return year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
      }
    }
    issues.push({ level: "warning", source, message: "Date non reconnue dans le champ " + field + " : " + input + ". La valeur d'origine reste dans le payload historique." });
    return null;
  }

  function normalizeTime(value) {
    const input = str(value);
    const match = input.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!match) return null;
    const hour = Number(match[1]), minute = Number(match[2]);
    return hour <= 23 && minute <= 59 ? String(hour).padStart(2, "0") + ":" + match[2] : null;
  }

  function sourceRecords(primary, secondary, type, primaryKey, secondaryKey, issues) {
    const result = [];
    const seen = new Map();
    const add = (rows, sourceKey) => list(rows).forEach((record, index) => {
      if (!object(record)) {
        issues.push({ level: "error", source: sourceKey, collection: type, message: "Élément " + (index + 1) + " invalide ; objet attendu." });
        return;
      }
      const id = str(record.id);
      if (!id) {
        issues.push({ level: "error", source: sourceKey, collection: type, message: "Élément " + (index + 1) + " sans identifiant historique ; import idempotent impossible, élément mis en attente." });
        return;
      }
      if (seen.has(id)) {
        const canonicalSource = seen.get(id);
        const sameSourceCollision = canonicalSource === sourceKey;
        issues.push({
          level: sameSourceCollision ? "warning" : "info",
          source: sourceKey,
          collection: type,
          message: sameSourceCollision
            ? "Identifiant historique répété dans la même source : " + id + ". Une occurrence est mise en attente."
            : "Copie ignorée pour l'identifiant " + id + " ; source canonique : " + canonicalSource + "."
        });
        return;
      }
      seen.set(id, sourceKey);
      result.push({ record, sourceKey, legacyId: id });
    });
    add(primary, primaryKey);
    add(secondary, secondaryKey);
    return result;
  }

  function createPlan(backup) {
    const issues = [];
    if (!object(backup) || backup.format !== "artisania-v1-v6-full-backup" || backup.version !== 1) {
      return {
        sourceFormat: null, readyForImport: false, collections: Object.fromEntries(COLLECTIONS.map(key => [key, []])),
        companySettings: null, agentSettings: null, documentBlobs: [], excludedExamples: [], issues: [{ level: "error", source: "backup", message: "Format de sauvegarde complète V1–V6 non reconnu." }],
        errorCount: 1, warningCount: 0, requiresReview: false, targetIdsGenerated: false, transferred: false,
        stats: Object.fromEntries(COLLECTIONS.map(key => [key, 0]))
      };
    }

    const storage = object(backup.localStorage) ? backup.localStorage : {};
    const v1 = parseSource(storage, KEY.v1, issues);
    const business = parseSource(storage, KEY.business, issues);
    const purchases = parseSource(storage, KEY.purchases, issues);
    const communications = parseSource(storage, KEY.communications, issues);
    const bank = parseSource(storage, KEY.bank, issues);
    const contact = parseSource(storage, KEY.contact, issues);
    const brain = parseSource(storage, KEY.brain, issues);

    if (v1 && v1.v !== 1) issues.push({ level: "error", source: KEY.v1, message: "Version V1 inattendue." });
    if (business && business.version !== 2) issues.push({ level: "error", source: KEY.business, message: "Version CRM différente de V2." });
    if (contact && contact.version !== 1) issues.push({ level: "error", source: KEY.contact, message: "Version de l'agent de contact différente de V1." });
    if (brain && brain.version !== 1) issues.push({ level: "error", source: KEY.brain, message: "Version de mémoire différente de V1." });

    const v1Valid = v1 && v1.v === 1 ? v1 : {};
    const b = business && business.version === 2 ? business : {};
    const p = purchases || {};
    const c = communications || {};
    const bt = bank || {};
    const ct = contact && contact.version === 1 ? contact : {};
    const mem = brain && brain.version === 1 ? brain : {};

    const rows = Object.fromEntries(COLLECTIONS.map(key => [key, []]));
    const excludedExamples = [];
    const documentBlobs = [];

    function add(target, entry, sourceKey, mapper, options = {}) {
      const { record, legacyId } = entry;
      const mapped = mapper(record, legacyId, sourceKey);
      if (!mapped) return;
      const required = options.required || [];
      const missing = required.filter(field => mapped[field] == null || mapped[field] === "");
      if (missing.length) {
        issues.push({ level: "error", source: sourceKey, collection: target, message: "Enregistrement " + legacyId + " incomplet : champ(s) requis " + missing.join(", ") + "." });
        return;
      }
      mapped.legacy_id = legacyId;
      mapped.source_key = sourceKey;
      mapped.legacy_payload_json = raw(record);
      rows[target].push(mapped);
    }

    const clientEntries = sourceRecords(b.clients, [], "clients", KEY.business, KEY.business, issues);
    const prospectEntries = sourceRecords(b.prospects, [], "prospects", KEY.business, KEY.business, issues);
    const jobEntries = sourceRecords(b.jobs, [], "jobs", KEY.business, KEY.business, issues);
    const taskEntries = sourceRecords(b.tasks, [], "tasks", KEY.business, KEY.business, issues);
    const supplierEntries = sourceRecords(b.suppliers, [], "suppliers", KEY.business, KEY.business, issues);
    const materialEntries = sourceRecords(b.materials, [], "materials", KEY.business, KEY.business, issues);
    const eventEntries = sourceRecords(b.events, [], "calendarEvents", KEY.business, KEY.business, issues);
    const noteEntries = sourceRecords(b.notes, [], "notes", KEY.business, KEY.business, issues);
    const invoiceEntries = sourceRecords(b.invoices, [], "invoices", KEY.business, KEY.business, issues);
    const expenseEntries = sourceRecords(b.expenses, [], "expenses", KEY.business, KEY.business, issues);
    const purchaseListEntries = sourceRecords(b.purchaseLists, p.lists, "purchaseLists", KEY.business, KEY.purchases, issues);
    const purchaseOrderEntries = sourceRecords(b.purchaseOrders, p.orders, "purchaseOrders", KEY.business, KEY.purchases, issues);
    const communicationEntries = sourceRecords(b.communications, c.logs, "communications", KEY.business, KEY.communications, issues);
    const templateEntries = sourceRecords(b.communicationTemplates, c.templates, "communicationTemplates", KEY.business, KEY.communications, issues);
    const bankEntries = sourceRecords(b.bankTransactions, bt.transactions, "bankTransactions", KEY.business, KEY.bank, issues);
    const requestEntries = sourceRecords([], ct.requests, "inboundRequests", KEY.contact, KEY.contact, issues);
    const priceEntries = sourceRecords([], v1Valid.prices, "priceItems", KEY.v1, KEY.v1, issues);
    const quoteEntries = sourceRecords([], v1Valid.quotes, "quotes", KEY.v1, KEY.v1, issues);
    const brainEntries = sourceRecords([], mem.entities, "brainEntities", KEY.brain, KEY.brain, issues);

    const clientIds = new Set(clientEntries.map(item => item.legacyId));
    const prospectIds = new Set(prospectEntries.map(item => item.legacyId));
    const jobIds = new Set(jobEntries.map(item => item.legacyId));
    const taskIds = new Set(taskEntries.map(item => item.legacyId));
    const supplierIds = new Set(supplierEntries.map(item => item.legacyId));
    const materialIds = new Set(materialEntries.map(item => item.legacyId));
    const priceIds = new Set(priceEntries.map(item => item.legacyId));
    const invoiceIds = new Set(invoiceEntries.map(item => item.legacyId));
    const expenseIds = new Set(expenseEntries.map(item => item.legacyId));
    const purchaseListIds = new Set(purchaseListEntries.map(item => item.legacyId));

    const relation = (id, ids, field, sourceKey, collection) => {
      const value = nullable(id);
      if (value && !ids.has(value)) {
        issues.push({ level: "warning", source: sourceKey, collection, message: "Référence " + field + " non résolue (" + value + "). Le lien métier est détaché ; la référence reste conservée dans les données historiques." });
        return null;
      }
      return value;
    };

    if (ct.settings && object(ct.settings)) {
      rows.agentSettings = {
        business_name: nullable(ct.settings.businessName),
        welcome_message: nullable(ct.settings.welcome),
        acknowledgement_message: nullable(ct.settings.ack),
        settings_json: raw(ct.settings),
        source_key: KEY.contact,
        legacy_payload_json: raw(ct.settings)
      };
    }

    if (v1Valid.v === 1 && object(v1Valid.company)) {
      const company = v1Valid.company;
      rows.companySettings = [{
        legal_name: nullable(company.nom), legal_form: nullable(company.forme), siren: nullable(company.siren),
        rcs: nullable(company.rcs), capital: nullable(company.capital), address: nullable(company.adresse),
        phone: nullable(company.tel), email: nullable(company.email), vat_number: nullable(company.tvaIntra),
        vat_exempt: company.franchiseTva == null ? null : (company.franchiseTva ? 1 : 0),
        insurer: nullable(company.assureur), insurance_policy: nullable(company.police),
        insurance_label: nullable(company.rcpro), mediator: nullable(company.mediateur),
        quote_validity_days: Number.isFinite(Number(company.validite)) ? Number(company.validite) : null,
        default_deposit_percent: Number.isFinite(Number(company.acompte)) ? Number(company.acompte) : null,
        payment_terms: nullable(company.paiement), settings_json: raw(company), legacy_payload_json: raw(company),
        source_key: KEY.v1
      }];
    }

    priceEntries.forEach(entry => add("priceItems", entry, entry.sourceKey, (record) => ({
      category: nullable(record.cat), label: nullable(record.label || record.name), unit: nullable(record.unit),
      unit_price_cents: eurosToCents(record.pu ?? record.price), verified: record.verified ? 1 : 0,
      updated_at: normalizeDate(record.updated || record.updatedAt, entry.sourceKey, "updated", issues)
    }), { required: ["label"] }));

    clientEntries.forEach(entry => add("clients", entry, entry.sourceKey, record => ({
      name: nullable(record.name), address: nullable(record.address), phone: nullable(record.phone),
      email: nullable(record.email), notes: nullable(record.notes),
      created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["name"] }));

    prospectEntries.forEach(entry => add("prospects", entry, entry.sourceKey, record => ({
      name: nullable(record.name), phone: nullable(record.phone), email: nullable(record.email),
      origin: nullable(record.origin), need: nullable(record.need), status: nullable(record.status),
      next_contact_at: normalizeDate(record.nextDate, entry.sourceKey, "nextDate", issues),
      notes: nullable(record.notes), created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["name"] }));

    jobEntries.forEach(entry => add("jobs", entry, entry.sourceKey, record => ({
      client_legacy_id: relation(record.clientId, clientIds, "clientId", entry.sourceKey, "jobs"),
      title: nullable(record.title), address: nullable(record.address), status: nullable(record.status),
      start_date: normalizeDate(record.start, entry.sourceKey, "start", issues),
      end_date: normalizeDate(record.end, entry.sourceKey, "end", issues), notes: nullable(record.notes),
      created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["title"] }));

    taskEntries.forEach(entry => {
      add("tasks", entry, entry.sourceKey, record => ({
        client_legacy_id: relation(record.clientId, clientIds, "clientId", entry.sourceKey, "tasks"),
        job_legacy_id: relation(record.jobId, jobIds, "jobId", entry.sourceKey, "tasks"),
        title: nullable(record.title), due_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
        priority: nullable(record.priority), status: nullable(record.status), notes: nullable(record.notes),
        created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
      }), { required: ["title"] });
      const task = rows.tasks[rows.tasks.length - 1];
      if (!task || task.legacy_id !== entry.legacyId) return;
      list(entry.record.actions).forEach((action, index) => {
        if (!object(action)) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "taskActions", message: "Action invalide dans la tâche " + entry.legacyId + "." });
          return;
        }
        const actionId = str(action.id) || "task-" + entry.legacyId + "-action-" + (index + 1);
        if (!action.id) issues.push({ level: "warning", source: entry.sourceKey, collection: "taskActions", message: "Action sans identifiant ; identifiant technique stable calculé à partir de la tâche et de sa position." });
        if (!str(action.title)) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "taskActions", message: "Action sans titre dans la tâche " + entry.legacyId + "." });
          return;
        }
        rows.taskActions.push({
          legacy_id: actionId, source_key: entry.sourceKey, parent_legacy_id: entry.legacyId,
          title: str(action.title), due_date: normalizeDate(action.date, entry.sourceKey, "action.date", issues),
          due_time: normalizeTime(action.time), status: nullable(action.status), legacy_payload_json: raw(action)
        });
      });
    });

    eventEntries.forEach(entry => add("calendarEvents", entry, entry.sourceKey, record => ({
      client_legacy_id: relation(record.clientId, clientIds, "clientId", entry.sourceKey, "events"),
      job_legacy_id: relation(record.jobId, jobIds, "jobId", entry.sourceKey, "events"),
      title: nullable(record.title), event_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
      event_time: normalizeTime(record.time), place: nullable(record.place), status: nullable(record.status),
      notes: nullable(record.notes), created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["title"] }));

    noteEntries.forEach(entry => add("notes", entry, entry.sourceKey, record => ({
      client_legacy_id: relation(record.clientId, clientIds, "clientId", entry.sourceKey, "notes"),
      job_legacy_id: relation(record.jobId, jobIds, "jobId", entry.sourceKey, "notes"),
      title: nullable(record.title), note_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
      content: nullable(record.content), created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["title"] }));

    quoteEntries.forEach(entry => {
      const record = entry.record;
      const example = record.exemple === true || record.source === "exemple" || /\(exemple\)/i.test(str(record.client && record.client.nom));
      if (example) {
        excludedExamples.push({ legacy_id: entry.legacyId, source_key: entry.sourceKey, reason: "Devis de démonstration ; exclu des données actives par défaut.", legacy_payload_json: raw(record) });
        return;
      }
      const lines = list(record.lignes);
      const subtotal = lines.reduce((sum, line) => sum + ((Number(line && line.qte) || 0) * (eurosToCents(line && line.pu) || 0)), 0);
      const subtotalCents = Math.round(subtotal);
      const vatRate = Number(record.tva && record.tva.taux);
      const vatCents = Number.isFinite(vatRate) ? Math.round(subtotalCents * vatRate / 100) : 0;
      add("quotes", entry, entry.sourceKey, q => ({
        client_legacy_id: relation(q.clientId, clientIds, "clientId", entry.sourceKey, "quotes"),
        job_legacy_id: relation(q.jobId, jobIds, "jobId", entry.sourceKey, "quotes"),
        quote_number: nullable(q.num), quote_date: normalizeDate(q.date, entry.sourceKey, "date", issues),
        status: nullable(q.statut), vat_rate_basis_points: Number.isFinite(vatRate) ? Math.round(vatRate * 100) : null,
        validity_days: Number.isFinite(Number(q.validite)) ? Number(q.validite) : null,
        deposit_percent: Number.isFinite(Number(q.acompte)) ? Number(q.acompte) : null,
        subtotal_cents: subtotalCents, vat_cents: vatCents, total_cents: subtotalCents + vatCents,
        client_name_snapshot: nullable(q.client && q.client.nom), client_address_snapshot: nullable(q.client && q.client.adresse),
        client_phone_snapshot: nullable(q.client && q.client.tel), client_email_snapshot: nullable(q.client && q.client.email),
        job_title_snapshot: nullable(q.chantier && q.chantier.titre), notes: nullable(q.notes),
        sent_at: nullable(q.sentAt), is_example: 0
      }), { required: ["quote_number"] });
      const quote = rows.quotes[rows.quotes.length - 1];
      if (!quote || quote.legacy_id !== entry.legacyId) return;
      lines.forEach((line, index) => {
        if (!object(line) || !str(line.designation)) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "quoteLines", message: "Ligne de devis sans désignation dans " + entry.legacyId + "." });
          return;
        }
        const quantity = Number(line.qte);
        const unitCents = eurosToCents(line.pu) ?? 0;
        rows.quoteLines.push({
          legacy_id: str(line.id) || "quote-" + entry.legacyId + "-line-" + (index + 1),
          source_key: entry.sourceKey, parent_legacy_id: entry.legacyId,
          category: nullable(line.cat), designation: str(line.designation),
          quantity: Number.isFinite(quantity) ? quantity : 1, unit: nullable(line.unite),
          unit_price_cents: unitCents, price_legacy_id: relation(line.prixId, priceIds, "prixId", entry.sourceKey, "quoteLines"),
          indicative: line.indicatif ? 1 : 0, note: nullable(line.note),
          line_total_cents: Math.round((Number.isFinite(quantity) ? quantity : 1) * unitCents),
          legacy_payload_json: raw(line)
        });
      });
    });

    invoiceEntries.forEach(entry => {
      add("invoices", entry, entry.sourceKey, record => ({
        client_legacy_id: relation(record.clientId, clientIds, "clientId", entry.sourceKey, "invoices"),
        invoice_number: nullable(record.number), invoice_date: normalizeDate(record.invoiceDate, entry.sourceKey, "invoiceDate", issues),
        due_date: normalizeDate(record.dueDate, entry.sourceKey, "dueDate", issues),
        amount_cents: eurosToCents(record.amount) ?? 0, status: nullable(record.status), notes: nullable(record.notes),
        created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
      }));
      const invoice = rows.invoices[rows.invoices.length - 1];
      if (!invoice || invoice.legacy_id !== entry.legacyId) return;
      list(entry.record.payments).forEach((payment, index) => {
        if (!object(payment)) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "invoicePayments", message: "Paiement invalide dans la facture " + entry.legacyId + "." });
          return;
        }
        const amount = eurosToCents(payment.amount);
        if (amount == null || amount < 0) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "invoicePayments", message: "Montant de paiement invalide dans la facture " + entry.legacyId + "." });
          return;
        }
        rows.invoicePayments.push({
          legacy_id: str(payment.id) || "invoice-" + entry.legacyId + "-payment-" + (index + 1),
          source_key: entry.sourceKey, parent_legacy_id: entry.legacyId,
          payment_date: normalizeDate(payment.date, entry.sourceKey, "payment.date", issues),
          amount_cents: amount, method: nullable(payment.method), note: nullable(payment.note),
          legacy_payload_json: raw(payment)
        });
      });
      if (Number(recordPaidAmount(entry.record)) > 0 && !list(entry.record.payments).length) {
        issues.push({ level: "warning", source: entry.sourceKey, collection: "invoices", message: "Facture " + entry.legacyId + " possède un paidAmount historique sans détail de paiement ; aucun paiement fictif n'est créé." });
      }
    });

    expenseEntries.forEach(entry => add("expenses", entry, entry.sourceKey, record => ({
      supplier_legacy_id: relation(record.supplierId, supplierIds, "supplierId", entry.sourceKey, "expenses"),
      title: nullable(record.title), expense_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
      category: nullable(record.category), amount_cents: eurosToCents(record.amount) ?? 0,
      status: nullable(record.status), notes: nullable(record.notes),
      created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["title"] }));

    supplierEntries.forEach(entry => add("suppliers", entry, entry.sourceKey, record => ({
      name: nullable(record.name), category: nullable(record.category), contact: nullable(record.contact),
      phone: nullable(record.phone), email: nullable(record.email), website: nullable(record.website),
      terms: nullable(record.terms), notes: nullable(record.notes),
      created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["name"] }));

    materialEntries.forEach(entry => add("materials", entry, entry.sourceKey, record => ({
      supplier_legacy_id: relation(record.supplierId, supplierIds, "supplierId", entry.sourceKey, "materials"),
      name: nullable(record.name), reference: nullable(record.reference), category: nullable(record.category),
      unit: nullable(record.unit), unit_price_cents: eurosToCents(record.price),
      price_checked_at: normalizeDate(record.updated, entry.sourceKey, "updated", issues),
      notes: nullable(record.notes), created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt)
    }), { required: ["name"] }));

    purchaseListEntries.forEach(entry => {
      add("purchaseLists", entry, entry.sourceKey, record => ({
        job_legacy_id: relation(record.jobId, jobIds, "jobId", entry.sourceKey, "purchaseLists"),
        title: nullable(record.title), status: nullable(record.status), notes: nullable(record.notes),
        created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt)
      }), { required: ["title"] });
      const parent = rows.purchaseLists[rows.purchaseLists.length - 1];
      if (!parent || parent.legacy_id !== entry.legacyId) return;
      list(entry.record.lines).forEach((line, index) => {
        if (!object(line) || !str(line.title)) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "purchaseListLines", message: "Ligne sans désignation dans la liste " + entry.legacyId + "." });
          return;
        }
        rows.purchaseListLines.push({
          legacy_id: str(line.id) || "list-" + entry.legacyId + "-line-" + (index + 1),
          source_key: entry.sourceKey, parent_legacy_id: entry.legacyId,
          material_legacy_id: relation(line.materialId, materialIds, "materialId", entry.sourceKey, "purchaseListLines"), title: str(line.title),
          reference: nullable(line.reference), unit: nullable(line.unit),
          quantity: Number.isFinite(Number(line.quantity)) ? Number(line.quantity) : 0,
          unit_price_cents: eurosToCents(line.unitPrice), supplier_label: nullable(line.supplier),
          note: nullable(line.note), legacy_payload_json: raw(line)
        });
      });
    });

    purchaseOrderEntries.forEach(entry => {
      add("purchaseOrders", entry, entry.sourceKey, record => ({
        purchase_list_legacy_id: relation(record.listId, purchaseListIds, "listId", entry.sourceKey, "purchaseOrders"),
        job_legacy_id: relation(record.jobId, jobIds, "jobId", entry.sourceKey, "purchaseOrders"),
        supplier_legacy_id: relation(record.supplierId, supplierIds, "supplierId", entry.sourceKey, "purchaseOrders"),
        order_number: nullable(record.number), order_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
        status: nullable(record.status), notes: nullable(record.notes),
        created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt)
      }), { required: ["order_number"] });
      const parent = rows.purchaseOrders[rows.purchaseOrders.length - 1];
      if (!parent || parent.legacy_id !== entry.legacyId) return;
      list(entry.record.lines).forEach((line, index) => {
        if (!object(line) || !str(line.title)) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "purchaseOrderLines", message: "Ligne sans désignation dans la commande " + entry.legacyId + "." });
          return;
        }
        rows.purchaseOrderLines.push({
          legacy_id: str(line.id) || "order-" + entry.legacyId + "-line-" + (index + 1),
          source_key: entry.sourceKey, parent_legacy_id: entry.legacyId,
          material_legacy_id: relation(line.materialId, materialIds, "materialId", entry.sourceKey, "purchaseOrderLines"), title: str(line.title),
          reference: nullable(line.reference), unit: nullable(line.unit),
          quantity: Number.isFinite(Number(line.quantity)) ? Number(line.quantity) : 0,
          unit_price_cents: eurosToCents(line.unitPrice) ?? 0,
          received_quantity: Number.isFinite(Number(line.receivedQuantity)) ? Number(line.receivedQuantity) : 0,
          supplier_label: nullable(line.supplier), note: nullable(line.note), legacy_payload_json: raw(line)
        });
      });
    });

    communicationEntries.forEach(entry => add("communications", entry, entry.sourceKey, record => {
      const personId = nullable(record.personId);
      const isClient = Boolean(personId && clientIds.has(personId));
      const isProspect = Boolean(personId && prospectIds.has(personId));
      if (personId && !isClient && !isProspect) {
        issues.push({ level: "warning", source: entry.sourceKey, collection: "communications", message: "Contact " + personId + " non résolu pour l'échange " + entry.legacyId + "." });
      }
      if (isClient && isProspect) {
        issues.push({ level: "warning", source: entry.sourceKey, collection: "communications", message: "Le contact " + personId + " existe comme client et prospect. Le lien client est retenu pour respecter l'unicité de la relation." });
      }
      return {
        client_legacy_id: isClient ? personId : null, prospect_legacy_id: isProspect && !isClient ? personId : null,
        contact_name_snapshot: nullable(record.personName), communication_type: nullable(record.type),
        communication_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
        subject: nullable(record.subject), body: nullable(record.body),
        follow_up_date: normalizeDate(record.follow, entry.sourceKey, "follow", issues),
        follow_up_done: record.done ? 1 : 0, task_legacy_id: relation(record.taskId, taskIds, "taskId", entry.sourceKey, "communications")
      };
    }));

    templateEntries.forEach(entry => add("communicationTemplates", entry, entry.sourceKey, record => ({
      name: nullable(record.name), subject: nullable(record.subject), body: nullable(record.body),
      created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt)
    }), { required: ["name"] }));

    bankEntries.forEach(entry => add("bankTransactions", entry, entry.sourceKey, record => {
      const type = str(record.linkType).toLowerCase();
      let linkedInvoice = null, linkedExpense = null;
      if (record.linkId && type === "invoice") linkedInvoice = relation(record.linkId, invoiceIds, "linkId", entry.sourceKey, "bankTransactions");
      else if (record.linkId && type === "expense") linkedExpense = relation(record.linkId, expenseIds, "linkId", entry.sourceKey, "bankTransactions");
      else if (record.linkId) issues.push({ level: "warning", source: entry.sourceKey, collection: "bankTransactions", message: "Type de rapprochement inconnu (" + type + ") pour la transaction " + entry.legacyId + "." });
      const amount = eurosToCents(record.amount);
      return {
        transaction_date: normalizeDate(record.date, entry.sourceKey, "date", issues),
        description: nullable(record.description), amount_cents: amount,
        category: nullable(record.category), status: nullable(record.status),
        linked_invoice_legacy_id: linkedInvoice, linked_expense_legacy_id: linkedExpense,
        fingerprint: nullable(record.fingerprint), notes: nullable(record.notes)
      };
    }, { required: ["description", "amount_cents"] }));

    requestEntries.forEach(entry => add("inboundRequests", entry, entry.sourceKey, record => {
      const clientReference = relation(record.clientId, clientIds, "clientId", entry.sourceKey, "inboundRequests");
      const prospectReference = relation(record.prospectId, prospectIds, "prospectId", entry.sourceKey, "inboundRequests");
      let clientLegacyId = clientReference;
      let prospectLegacyId = prospectReference;
      if (clientLegacyId && prospectLegacyId) {
        issues.push({
          level: "warning", source: entry.sourceKey, collection: "inboundRequests",
          message: "La demande " + entry.legacyId + " référence simultanément un client et un prospect. Le lien client est retenu ; les deux références restent dans les données historiques."
        });
        prospectLegacyId = null;
      }
      return {
      client_legacy_id: clientLegacyId,
      prospect_legacy_id: prospectLegacyId,
      source: nullable(record.source) || "manual", name: nullable(record.name), phone: nullable(record.phone),
      email: nullable(record.email), city: nullable(record.city), address: nullable(record.address),
      subject: nullable(record.subject), availability: nullable(record.availability), message: nullable(record.message),
      priority: nullable(record.priority), status: nullable(record.status) || "new",
      internal_note: nullable(record.note), acknowledgement_draft: nullable(record.reply),
      created_at: nullable(record.createdAt || record.date), updated_at: nullable(record.updatedAt || record.createdAt || record.date)
      };
    }, { required: ["name", "message"] }));

    const documentRows = [...list(backup.documents).map(record => ({ record, state: "active", sourceKey: "artisania.documents.v4/docs" })),
      ...list(backup.documentsTrash).map(record => ({ record, state: "trash", sourceKey: "artisania.documents.v4/trash" }))];
    const seenDocumentIds = new Set();
    documentRows.forEach((entry, index) => {
      const record = entry.record;
      if (!object(record) || !str(record.id) || !str(record.name)) {
        issues.push({ level: "error", source: entry.sourceKey, collection: "documents", message: "Document " + (index + 1) + " invalide ou sans identifiant/nom." });
        return;
      }
      const documentId = str(record.id);
      if (seenDocumentIds.has(documentId)) {
        issues.push({ level: "error", source: entry.sourceKey, collection: "documents", message: "Identifiant documentaire présent plusieurs fois dans les documents actifs et/ou la corbeille : " + documentId + ". Arbitrage requis avant import." });
        return;
      }
      seenDocumentIds.add(documentId);
      const metadata = { ...record };
      delete metadata.base64;
      rows.documents.push({
        legacy_id: str(record.id), source_key: entry.sourceKey,
        client_legacy_id: relation(record.clientId, clientIds, "clientId", entry.sourceKey, "documents"),
        job_legacy_id: relation(record.jobId, jobIds, "jobId", entry.sourceKey, "documents"),
        supplier_legacy_id: relation(record.supplierId, supplierIds, "supplierId", entry.sourceKey, "documents"),
        name: str(record.name), mime_type: nullable(record.mime), size_bytes: Math.max(0, Number(record.size) || 0),
        sha256: nullable(record.sha), category: nullable(record.category),
        document_date: normalizeDate(record.docDate, entry.sourceKey, "docDate", issues),
        invoice_number: nullable(record.invoiceNumber), amount_cents: eurosToCents(record.amount),
        notes: nullable(record.notes), state: entry.state,
        deleted_at: entry.state === "trash" ? nullable(record.deletedAt) : null,
        created_at: nullable(record.createdAt), updated_at: nullable(record.updatedAt || record.createdAt),
        legacy_payload_json: raw(metadata)
      });
      if (typeof record.base64 === "string") {
        const encoded = record.base64.replace(/\s+/g, "");
        const validBase64 = encoded.length % 4 === 0 &&
          /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded);
        if (!validBase64) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "documents", message: "Encodage base64 invalide pour le document " + documentId + "." });
          return;
        }
        const decodedBytes = encoded.length
          ? (encoded.length / 4) * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0)
          : 0;
        if (decodedBytes > 25 * 1024 * 1024) {
          issues.push({ level: "error", source: entry.sourceKey, collection: "documents", message: "Le fichier " + documentId + " dépasse la limite historique de 25 Mo." });
          return;
        }
        const declaredBytes = Number(record.size);
        if (Number.isFinite(declaredBytes) && declaredBytes >= 0 && declaredBytes !== decodedBytes) {
          issues.push({ level: "warning", source: entry.sourceKey, collection: "documents", message: "La taille déclarée (" + declaredBytes + " octets) ne correspond pas à la taille encodée (" + decodedBytes + " octets) pour le document " + documentId + "." });
        }
        rows.documents[rows.documents.length - 1].size_bytes = decodedBytes;
        documentBlobs.push({ legacy_id: documentId, source_key: entry.sourceKey, base64: encoded, size_bytes: decodedBytes, sha256: nullable(record.sha) });
      } else {
        issues.push({ level: "warning", source: entry.sourceKey, collection: "documents", message: "Fichier binaire absent pour le document " + documentId + " ; seules les métadonnées sont disponibles." });
      }
    });

    brainEntries.forEach(entry => add("brainEntities", entry, entry.sourceKey, record => ({
      entity_type: nullable(record.type) || "legacy",
      source_type: nullable(record.source),
      source_id: nullable(record.sourceId),
      data_json: raw(record.data || record),
      confidence: Number.isFinite(Number(record.confidence)) ? Number(record.confidence) : 1,
      status: nullable(record.status) || "confirmed"
    }), { required: ["entity_type"] }));

    const brainIds = new Set(brainEntries.map(entry => entry.legacyId));
    const seenBrainLinks = new Set();
    brainEntries.forEach(entry => list(entry.record.links).forEach((link, index) => {
      if (!object(link) || !str(link.id) || !str(link.type)) {
        issues.push({ level: "warning", source: entry.sourceKey, collection: "brainLinks", message: "Lien de mémoire invalide dans l'entité " + entry.legacyId + "." });
        return;
      }
      if (!brainIds.has(str(link.id))) {
        issues.push({ level: "warning", source: entry.sourceKey, collection: "brainLinks", message: "Entité cible de mémoire introuvable (" + str(link.id) + ")." });
        return;
      }
      const signature = entry.legacyId + "|" + str(link.type) + "|" + str(link.id);
      if (seenBrainLinks.has(signature)) return;
      seenBrainLinks.add(signature);
      rows.brainLinks.push({
        legacy_id: "brain-link:" + encodeURIComponent(signature),
        source_key: entry.sourceKey, from_entity_legacy_id: entry.legacyId,
        to_entity_legacy_id: str(link.id), link_type: str(link.type), legacy_payload_json: raw(link)
      });
    }));

    const stats = Object.fromEntries(COLLECTIONS.map(key => [key, rows[key].length]));
    stats.companySettings = rows.companySettings ? rows.companySettings.length : 0;
    stats.agentSettings = rows.agentSettings ? 1 : 0;
    stats.excludedExamples = excludedExamples.length;
    stats.documentBlobs = documentBlobs.length;
    const errorCount = issues.filter(item => item.level === "error").length;
    const warningCount = issues.filter(item => item.level === "warning").length;
    return {
      sourceFormat: backup.format,
      sourceVersion: backup.version,
      createdAt: nullable(backup.createdAt),
      readyForImport: errorCount === 0,
      requiresReview: warningCount > 0 || excludedExamples.length > 0,
      companySettings: rows.companySettings || [],
      agentSettings: rows.agentSettings || null,
      collections: Object.fromEntries(COLLECTIONS.map(key => [key, rows[key]])),
      documentBlobs,
      excludedExamples,
      issues,
      errorCount,
      warningCount,
      stats,
      targetIdsGenerated: false,
      transferred: false
    };
  }

  function recordPaidAmount(record) {
    const amount = eurosToCents(record && record.paidAmount);
    return amount == null ? 0 : amount;
  }

  return { KEY, COLLECTIONS, eurosToCents, normalizeDate, createPlan };
});
