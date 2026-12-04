/* ArtisanIA V7 — lecture seule et diagnostic des sources V1–V6.
 * Aucun appel réseau, aucune écriture localStorage/IndexedDB, aucun transfert.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ArtisanIAMigrationV7 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MAX_BACKUP_FILE_BYTES = 125 * 1024 * 1024;

  const KEYS = {
    v1: "artisania.v1",
    business: "artisania.business.v2",
    purchases: "artisania.purchases.v5.1",
    communications: "artisania.communication.v5.2",
    bank: "artisania.bank.v5.3",
    contact: "artisania.contact-agent.v6",
    brain: "artisania.brain.memory.v1",
    documents: "artisania.documents.v4"
  };

  const COLLECTIONS = [
    ["clients", "Clients"], ["prospects", "Prospects"], ["jobs", "Chantiers"],
    ["tasks", "Tâches"], ["suppliers", "Fournisseurs"], ["materials", "Matériaux"],
    ["events", "Événements"], ["notes", "Notes"], ["quotes", "Devis"],
    ["invoices", "Factures"], ["expenses", "Dépenses"], ["purchaseLists", "Listes d'achat"],
    ["purchaseOrders", "Commandes fournisseurs"], ["communications", "Communications"],
    ["communicationTemplates", "Modèles de communication"], ["bankTransactions", "Opérations bancaires"],
    ["inboundRequests", "Demandes entrantes"], ["prices", "Tarifs"],
    ["documents", "Documents actifs"], ["documentsTrash", "Documents en corbeille"],
    ["brainEntities", "Éléments de mémoire"]
  ];

  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const array = value => Array.isArray(value) ? value : [];
  const count = value => Array.isArray(value) ? value.length : isObject(value) ? Object.keys(value).length : 0;
  const text = value => String(value == null ? "" : value);

  function parseJSON(raw, label, issues) {
    if (raw == null || raw === "") return null;
    try {
      const parsed = JSON.parse(raw);
      if (!isObject(parsed)) {
        issues.push({ level: "error", source: label, message: "Le contenu JSON n'est pas un objet." });
        return null;
      }
      return parsed;
    } catch (_) {
      issues.push({ level: "error", source: label, message: "Le contenu est illisible (JSON invalide). La source n'a pas été modifiée." });
      return null;
    }
  }

  function emptyCounts() {
    return Object.fromEntries(COLLECTIONS.map(([key]) => [key, 0]));
  }

  function addRecordIssues(key, records, source, issues) {
    const seen = new Set();
    records.forEach((record, index) => {
      if (!isObject(record)) {
        issues.push({ level: "error", source, collection: key, message: "Élément " + (index + 1) + " ignoré dans l'analyse : ce n'est pas un objet." });
      } else if (record.id == null || text(record.id).trim() === "") {
        issues.push({ level: "warning", source, collection: key, message: "Un élément ne possède pas d'identifiant historique ; il devra être vérifié avant import." });
      } else if (seen.has(text(record.id))) {
        issues.push({ level: "warning", source, collection: key, message: "Identifiant historique répété : " + text(record.id) + ". Collision à arbitrer avant import." });
      } else {
        seen.add(text(record.id));
      }
    });
  }

  function mergeByLegacyId(primary, secondary, key, primaryName, secondaryName, issues) {
    const base = array(primary);
    const extra = array(secondary);
    addRecordIssues(key, base, primaryName, issues);
    addRecordIssues(key, extra, secondaryName, issues);
    const ids = new Set(base.filter(isObject).map(item => item.id).filter(id => id != null).map(String));
    let duplicates = 0;
    let supplemental = 0;
    extra.forEach(item => {
      if (!isObject(item) || item.id == null) {
        supplemental++;
        return;
      }
      if (ids.has(String(item.id))) duplicates++;
      else {
        ids.add(String(item.id));
        supplemental++;
      }
    });
    if (duplicates) {
      issues.push({
        level: "info", source: secondaryName, collection: key,
        message: duplicates + " copie(s) avec le même identifiant que la source principale ; elles ne seront pas comptées deux fois."
      });
    }
    return { total: base.length + supplemental, duplicates, supplemental };
  }

  function inspectDocumentRows(rows, key, source, issues) {
    const list = array(rows);
    let bytes = 0;
    list.forEach((item, index) => {
      if (!isObject(item)) {
        issues.push({ level: "error", source, collection: key, message: "Métadonnée documentaire invalide à l'élément " + (index + 1) + "." });
        return;
      }
      const size = Number(item.size ?? item.sizeBytes ?? 0);
      if (Number.isFinite(size) && size > 0) bytes += size;
      if (item.blob && typeof item.blob.size === "number" && item.blob.size > 0) bytes += 0;
      if (!item.id) issues.push({ level: "warning", source, collection: key, message: "Un document n'a pas d'identifiant historique." });
    });
    return { count: list.length, bytes };
  }

  async function readIndexedDocuments(indexedDB, issues) {
    if (!indexedDB || typeof indexedDB.databases !== "function" || typeof indexedDB.open !== "function") {
      issues.push({ level: "warning", source: KEYS.documents, message: "Le navigateur ne permet pas de vérifier sans risque l'existence de la base documentaire. Utilisez aussi l'export « ArtisanIA-sauvegarde-documents.json »." });
      return { available: false, docs: [], trash: [] };
    }
    try {
      const databases = await indexedDB.databases();
      if (!databases.some(item => item && item.name === KEYS.documents)) {
        return { available: true, docs: [], trash: [] };
      }
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(KEYS.documents);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Ouverture IndexedDB impossible."));
        request.onblocked = () => reject(new Error("La base documentaire est occupée par un autre onglet."));
      });
      try {
        const readStore = name => new Promise((resolve, reject) => {
          if (!db.objectStoreNames.contains(name)) return resolve([]);
          const request = db.transaction(name, "readonly").objectStore(name).getAll();
          request.onsuccess = () => resolve(request.result || []);
          request.onerror = () => reject(request.error || new Error("Lecture IndexedDB impossible."));
        });
        const [docs, trash] = await Promise.all([readStore("docs"), readStore("trash")]);
        return { available: true, docs, trash };
      } finally {
        db.close();
      }
    } catch (error) {
      issues.push({ level: "warning", source: KEYS.documents, message: "Lecture documentaire impossible : " + text(error && error.message || error) });
      return { available: false, docs: [], trash: [] };
    }
  }

  function addFileSource(payload, fileName, state, issues) {
    if (!isObject(payload)) {
      issues.push({ level: "error", source: fileName, message: "Fichier non reconnu : un objet JSON était attendu." });
      return;
    }
    if (payload.format === "artisania-v1-v6-full-backup" && payload.version === 1) {
      const active = inspectDocumentRows(payload.documents, "documents", fileName + "/documents", issues);
      const trash = inspectDocumentRows(payload.documentsTrash, "documentsTrash", fileName + "/documentsTrash", issues);
      state.counts.documents = Math.max(state.counts.documents, active.count);
      state.counts.documentsTrash = Math.max(state.counts.documentsTrash, trash.count);
      state.documentBytes = Math.max(state.documentBytes, active.bytes + trash.bytes);
      const sourceCount = isObject(payload.localStorage) ? Object.keys(payload.localStorage).length : 0;
      state.sources.push({ name: fileName, kind: "Sauvegarde complète V1–V6", items: sourceCount + active.count + trash.count });
      if (!isObject(payload.localStorage)) {
        issues.push({ level: "error", source: fileName, message: "La sauvegarde complète ne contient pas de bloc localStorage valide." });
      }
      if (payload.manifest && payload.manifest.documentsStatus === "not_inspected") {
        issues.push({ level: "warning", source: fileName, message: "La base documentaire n'avait pas pu être inspectée lors de la sauvegarde." });
      }
      return;
    }
    if (payload.format === "artisania-documents-v4" && payload.version === 1 && Array.isArray(payload.documents)) {
      const docs = inspectDocumentRows(payload.documents, "documents", fileName, issues);
      state.counts.documents = Math.max(state.counts.documents, docs.count);
      state.documentBytes = Math.max(state.documentBytes, docs.bytes);
      state.sources.push({ name: fileName, kind: "Sauvegarde documentaire V4", items: docs.count });
      return;
    }
    if (payload.v === 1 && Array.isArray(payload.quotes) && Array.isArray(payload.prices)) {
      state.counts.quotes = Math.max(state.counts.quotes, payload.quotes.length);
      state.counts.prices = Math.max(state.counts.prices, payload.prices.length);
      if (isObject(payload.company) && Object.keys(payload.company).length) state.companyFound = true;
      addRecordIssues("quotes", payload.quotes, fileName, issues);
      addRecordIssues("prices", payload.prices, fileName, issues);
      state.sources.push({ name: fileName, kind: "Sauvegarde devis et entreprise V1", items: payload.quotes.length + payload.prices.length });
      return;
    }
    if (payload.version === 2 && Array.isArray(payload.clients)) {
      state.fileBusiness.push({ name: fileName, payload });
      state.sources.push({ name: fileName, kind: "Sauvegarde métier V2", items: Object.values(payload).reduce((sum, value) => sum + (Array.isArray(value) ? value.length : 0), 0) });
      return;
    }
    if (payload.version === 1 && Array.isArray(payload.requests)) {
      state.counts.inboundRequests = Math.max(state.counts.inboundRequests, payload.requests.length);
      addRecordIssues("inboundRequests", payload.requests, fileName, issues);
      state.sources.push({ name: fileName, kind: "Sauvegarde agent de contact V6", items: payload.requests.length });
      return;
    }
    const wrapped = isObject(payload.data) ? payload.data : null;
    if (wrapped) return addFileSource(wrapped, fileName, state, issues);
    issues.push({ level: "warning", source: fileName, message: "Format non reconnu. Le fichier n'a pas été compté comme une source migrable." });
  }

  async function scan(options) {
    const opts = options || {};
    const storage = opts.storage || null;
    const issues = [];
    const state = {
      counts: emptyCounts(), sources: [], fileBusiness: [], companyFound: false,
      documentBytes: 0, purchaseDuplicateCount: 0, communicationDuplicateCount: 0,
      bankDuplicateCount: 0, linkedAgentProspects: 0
    };
    const filePayloads = [];
    for (const file of array(opts.files)) {
      if (!file || typeof file.text !== "function") continue;
      if (Number(file.size || 0) > MAX_BACKUP_FILE_BYTES) {
        issues.push({ level: "error", source: file.name || "Fichier", message: "Fichier supérieur à 125 Mo : non analysé." });
        continue;
      }
      try {
        filePayloads.push({ name: file.name || "Sauvegarde JSON", payload: JSON.parse(await file.text()) });
      } catch (_) {
        issues.push({ level: "error", source: file.name || "Fichier", message: "JSON invalide ou impossible à lire." });
      }
    }
    const fullBackup = filePayloads.find(item => isObject(item.payload) && item.payload.format === "artisania-v1-v6-full-backup");
    const backupStorage = fullBackup && isObject(fullBackup.payload.localStorage) ? fullBackup.payload.localStorage : null;
    const readKey = key => {
      if (storage && typeof storage.getItem === "function") {
        try {
          const raw = storage.getItem(key);
          if (raw != null) return parseJSON(raw, key, issues);
        } catch (error) {
          issues.push({ level: "warning", source: key, message: "Lecture refusée : " + text(error && error.message || error) });
          return null;
        }
      }
      if (backupStorage && typeof backupStorage[key] === "string") {
        return parseJSON(backupStorage[key], "Sauvegarde complète · " + key, issues);
      }
      return null;
    };

    const v1 = readKey(KEYS.v1);
    const business = readKey(KEYS.business);
    const purchases = readKey(KEYS.purchases);
    const communications = readKey(KEYS.communications);
    const bank = readKey(KEYS.bank);
    const contact = readKey(KEYS.contact);
    const brain = readKey(KEYS.brain);

    if (v1) {
      if (v1.v === 1) {
        state.companyFound = isObject(v1.company) && Object.keys(v1.company).length > 0;
        state.counts.prices = count(v1.prices);
        state.counts.quotes = count(v1.quotes);
        addRecordIssues("prices", array(v1.prices), KEYS.v1, issues);
        addRecordIssues("quotes", array(v1.quotes), KEYS.v1, issues);
        const examples = array(v1.quotes).filter(item => isObject(item) && (item.exemple === true || /exemple/i.test(text(item.client && item.client.nom)))).length;
        if (examples) issues.push({ level: "warning", source: KEYS.v1, collection: "quotes", message: examples + " devis d'exemple détecté(s) ; ils seront exclus par défaut du futur import actif." });
        state.sources.push({ name: KEYS.v1, kind: "Données entreprise et devis V1", items: state.counts.quotes + state.counts.prices + (state.companyFound ? 1 : 0) });
      } else {
        issues.push({ level: "error", source: KEYS.v1, message: "Version V1 inattendue ; aucune conversion automatique ne sera tentée." });
      }
    }

    const businessCollections = [
      "clients", "prospects", "jobs", "tasks", "suppliers", "materials", "events", "notes",
      "invoices", "expenses", "communications", "communicationTemplates", "bankTransactions",
      "purchaseLists", "purchaseOrders"
    ];
    if (business) {
      if (business.version !== 2) {
        issues.push({ level: "error", source: KEYS.business, message: "Version CRM différente de V2 ; source mise en attente." });
      } else {
        businessCollections.forEach(key => {
          const value = business[key];
          if (value != null && !Array.isArray(value)) {
            issues.push({ level: "error", source: KEYS.business, collection: key, message: "La collection n'est pas une liste ; elle nécessite une vérification." });
            return;
          }
          state.counts[key] = array(value).length;
          addRecordIssues(key, array(value), KEYS.business, issues);
        });
        state.sources.push({ name: KEYS.business, kind: "CRM principal V2", items: businessCollections.reduce((sum, key) => sum + state.counts[key], 0) });
      }
    }

    if (purchases) {
      const mergedLists = mergeByLegacyId(business && business.version === 2 ? business.purchaseLists : [], purchases.lists, "purchaseLists", KEYS.business, KEYS.purchases, issues);
      const mergedOrders = mergeByLegacyId(business && business.version === 2 ? business.purchaseOrders : [], purchases.orders, "purchaseOrders", KEYS.business, KEYS.purchases, issues);
      state.counts.purchaseLists = Math.max(state.counts.purchaseLists, mergedLists.total);
      state.counts.purchaseOrders = Math.max(state.counts.purchaseOrders, mergedOrders.total);
      state.purchaseDuplicateCount = mergedLists.duplicates + mergedOrders.duplicates;
      state.sources.push({ name: KEYS.purchases, kind: "Complément achats V5.1", items: array(purchases.lists).length + array(purchases.orders).length });
    }

    if (communications) {
      const mergedLogs = mergeByLegacyId(business && business.version === 2 ? business.communications : [], communications.logs, "communications", KEYS.business, KEYS.communications, issues);
      const mergedTemplates = mergeByLegacyId(business && business.version === 2 ? business.communicationTemplates : [], communications.templates, "communicationTemplates", KEYS.business, KEYS.communications, issues);
      state.counts.communications = Math.max(state.counts.communications, mergedLogs.total);
      state.counts.communicationTemplates = Math.max(state.counts.communicationTemplates, mergedTemplates.total);
      state.communicationDuplicateCount = mergedLogs.duplicates + mergedTemplates.duplicates;
      state.sources.push({ name: KEYS.communications, kind: "Complément communication V5.2", items: array(communications.logs).length + array(communications.templates).length });
    }

    if (bank) {
      const merged = mergeByLegacyId(business && business.version === 2 ? business.bankTransactions : [], bank.transactions, "bankTransactions", KEYS.business, KEYS.bank, issues);
      state.counts.bankTransactions = Math.max(state.counts.bankTransactions, merged.total);
      state.bankDuplicateCount = merged.duplicates;
      state.sources.push({ name: KEYS.bank, kind: "Complément trésorerie V5.3", items: array(bank.transactions).length });
    }

    if (contact) {
      if (contact.version === 1 && Array.isArray(contact.requests)) {
        state.counts.inboundRequests = contact.requests.length;
        addRecordIssues("inboundRequests", contact.requests, KEYS.contact, issues);
        const requestIds = new Set(contact.requests.filter(isObject).map(item => text(item.id)).filter(Boolean));
        state.linkedAgentProspects = array(business && business.prospects).filter(item => isObject(item) && requestIds.has(text(item.agentLeadId))).length;
        state.sources.push({ name: KEYS.contact, kind: "Demandes agent de contact V6", items: contact.requests.length });
      } else {
        issues.push({ level: "error", source: KEYS.contact, message: "Format de demandes V6 inattendu." });
      }
    }

    if (brain && brain.version === 1 && Array.isArray(brain.entities)) {
      state.counts.brainEntities = brain.entities.length;
      addRecordIssues("brainEntities", brain.entities, KEYS.brain, issues);
      state.sources.push({ name: KEYS.brain, kind: "Mémoire structurée V3", items: brain.entities.length });
    }

    if (state.fileBusiness.length) {
      state.fileBusiness.forEach(file => {
        const payload = file.payload;
        businessCollections.forEach(key => {
          if (Array.isArray(payload[key])) {
            state.counts[key] = Math.max(state.counts[key], payload[key].length);
            addRecordIssues(key, payload[key], file.name, issues);
          }
        });
        state.sources.push({ name: file.name, kind: "CRM V2 fourni en fichier", items: businessCollections.reduce((sum, key) => sum + array(payload[key]).length, 0) });
      });
    }

    // Report unresolved direct CRM references without trying to guess a match by name.
    if (business && business.version === 2) {
      const clientIds = new Set(array(business.clients).filter(isObject).map(item => text(item.id)).filter(Boolean));
      const jobIds = new Set(array(business.jobs).filter(isObject).map(item => text(item.id)).filter(Boolean));
      const checkRefs = (records, field, targetIds, collection) => array(records).forEach((item, index) => {
        if (!isObject(item) || item[field] == null || item[field] === "") return;
        if (!targetIds.has(text(item[field]))) {
          issues.push({ level: "warning", source: KEYS.business, collection, message: "Référence " + field + " non résolue à l'élément " + (index + 1) + " ; le lien devra être vérifié." });
        }
      });
      checkRefs(business.jobs, "clientId", clientIds, "jobs");
      checkRefs(business.tasks, "clientId", clientIds, "tasks");
      checkRefs(business.tasks, "jobId", jobIds, "tasks");
      checkRefs(business.events, "clientId", clientIds, "events");
      checkRefs(business.events, "jobId", jobIds, "events");
      checkRefs(business.notes, "clientId", clientIds, "notes");
      checkRefs(business.notes, "jobId", jobIds, "notes");
      checkRefs(business.invoices, "clientId", clientIds, "invoices");
    }

    const portableDocumentsComplete = !!(fullBackup &&
      Array.isArray(fullBackup.payload.documents) &&
      Array.isArray(fullBackup.payload.documentsTrash) &&
      !(fullBackup.payload.manifest && fullBackup.payload.manifest.documentsStatus === "not_inspected"));
    const indexed = portableDocumentsComplete &&
      (!opts.indexedDB || typeof opts.indexedDB.databases !== "function")
      ? { available: false, docs: [], trash: [] }
      : await readIndexedDocuments(opts.indexedDB, issues);
    if (indexed.available) {
      const docs = inspectDocumentRows(indexed.docs, "documents", KEYS.documents + "/docs", issues);
      const trash = inspectDocumentRows(indexed.trash, "documentsTrash", KEYS.documents + "/trash", issues);
      state.counts.documents = Math.max(state.counts.documents, docs.count);
      state.counts.documentsTrash = Math.max(state.counts.documentsTrash, trash.count);
      state.documentBytes += docs.bytes + trash.bytes;
      if (docs.count || trash.count) state.sources.push({ name: KEYS.documents, kind: "Documents V4 (IndexedDB, lecture seule)", items: docs.count + trash.count });
    }

    for (const entry of filePayloads) addFileSource(entry.payload, entry.name, state, issues);

    const total = Object.values(state.counts).reduce((sum, value) => sum + value, 0) + (state.companyFound ? 1 : 0);
    const errorCount = issues.filter(item => item.level === "error").length;
    const warningCount = issues.filter(item => item.level === "warning").length;
    return {
      readOnly: true,
      transferred: false,
      counts: state.counts,
      companyFound: state.companyFound,
      total,
      sources: state.sources,
      issues,
      errorCount,
      warningCount,
      documentBytes: state.documentBytes,
      duplicateCopies: state.purchaseDuplicateCount + state.communicationDuplicateCount + state.bankDuplicateCount,
      linkedAgentProspects: state.linkedAgentProspects,
      testKeyPresent: !!(storage && (() => { try { return storage.getItem("artisania.test") != null; } catch (_) { return false; } })())
    };
  }

  return { KEYS, COLLECTIONS, scan };
});
