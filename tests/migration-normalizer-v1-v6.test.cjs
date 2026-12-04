const test = require("node:test");
const assert = require("node:assert/strict");
const NormalizerPromise = import("../app-v7/migration-normalizer-v1-v6.js").then(() => globalThis.ArtisanIAMigrationNormalizerV7);

function backupWith(sources = {}, documents = [], documentsTrash = []) {
  return {
    format: "artisania-v1-v6-full-backup",
    version: 1,
    createdAt: "2026-12-04T10:00:00.000Z",
    localStorage: Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, JSON.stringify(value)])),
    documents,
    documentsTrash,
    manifest: { documentsStatus: "included" }
  };
}

test("converts a complete V1-V6 backup into normalized V7 records without target IDs", async () => {
  const N = await NormalizerPromise;
  const source = backupWith({
    "artisania.v1": {
      v: 1,
      company: { nom: "Atelier Martin", forme: "EI", siren: "123456789", adresse: "12 rue du Bois", tvaIntra: "FR123", franchiseTva: false, validite: 30, acompte: 30 },
      prices: [{ id: "price-1", cat: "Bois", label: "Pose de chevrons", unit: "m", pu: "12,50", verified: true }],
      quotes: [
        { id: "quote-1", num: "DEV-001", date: "2026-11-20", statut: "envoye", tva: { taux: 20 }, validite: 30, acompte: 30,
          client: { nom: "Jean Martin", adresse: "1 rue du Bois", tel: "0600000000", email: "jean@example.fr" },
          chantier: { titre: "Charpente" }, lignes: [{ id: "line-1", cat: "Bois", designation: "Chevrons", qte: 2, unite: "m", pu: "100,00", prixId: "price-1" }] },
        { id: "quote-example", num: "DEV-EX", exemple: true, source: "exemple", client: { nom: "Client (exemple)" }, lignes: [] }
      ]
    },
    "artisania.business.v2": {
      version: 2,
      clients: [{ id: "client-1", name: "Jean Martin", address: "1 rue du Bois", phone: "0600000000", email: "jean@example.fr" }],
      prospects: [{ id: "prospect-1", name: "Sophie Durand", status: "new", nextDate: "04/12/2026" }],
      jobs: [{ id: "job-1", clientId: "client-1", title: "Charpente", start: "2026-12-01", status: "planned" }],
      tasks: [{ id: "task-1", clientId: "client-1", jobId: "job-1", title: "Commander le bois", date: "2026-12-05", priority: "high", actions: [{ id: "action-1", title: "Appeler le fournisseur", date: "04/12/2026", time: "09:30", status: "todo" }] }],
      suppliers: [{ id: "supplier-1", name: "Bois du Sud", phone: "0611111111" }],
      materials: [{ id: "material-1", supplierId: "supplier-1", name: "Chevron Douglas", reference: "CH-01", unit: "m", price: "4,20" }],
      events: [{ id: "event-1", clientId: "client-1", jobId: "job-1", title: "Visite", date: "2026-12-06", time: "10:00", place: "Chantier" }],
      notes: [{ id: "note-1", clientId: "client-1", jobId: "job-1", title: "Accès", date: "2026-12-02", content: "Prévoir le portail." }],
      invoices: [{ id: "invoice-1", clientId: "client-1", number: "FA-001", invoiceDate: "2026-11-20", dueDate: "2026-12-20", amount: "1 250,50", status: "Envoyée", payments: [{ id: "payment-1", date: "2026-11-25", amount: "500,00", method: "Virement" }] }],
      expenses: [{ id: "expense-1", supplierId: "supplier-1", title: "Visserie", date: "2026-12-01", amount: "45,20", status: "Payée" }],
      communications: [{ id: "communication-1", personId: "client-1", personName: "Jean Martin", type: "E-mail", date: "2026-12-02", subject: "Chantier", body: "Message", follow: "2026-12-05", taskId: "task-1" }],
      communicationTemplates: [{ id: "template-1", name: "Relance", subject: "Bonjour", body: "Votre devis..." }],
      bankTransactions: [{ id: "bank-1", date: "2026-12-02", description: "Paiement FA-001", amount: 500, linkType: "invoice", linkId: "invoice-1" }],
      purchaseLists: [{ id: "list-1", jobId: "job-1", title: "Bois chantier", lines: [{ id: "list-line-1", materialId: "material-1", title: "Chevron", quantity: 3, unitPrice: "4,20" }] }],
      purchaseOrders: []
    },
    "artisania.purchases.v5.1": {
      lists: [{ id: "list-1", title: "Copie de la liste" }, { id: "list-2", title: "Quincaillerie", lines: [{ id: "list-line-2", title: "Vis", quantity: 100 }] }],
      orders: [{ id: "order-1", number: "ACH-001", supplierId: "supplier-1", jobId: "job-1", listId: "list-1", date: "2026-12-03", lines: [{ id: "order-line-1", title: "Chevron", quantity: 3, unitPrice: "4,20", receivedQuantity: 1 }] }]
    },
    "artisania.communication.v5.2": {
      logs: [{ id: "communication-1", subject: "Copie" }, { id: "communication-2", personId: "prospect-1", personName: "Sophie Durand", type: "SMS", date: "2026-12-03", subject: "Visite" }],
      templates: [{ id: "template-1", name: "Copie" }]
    },
    "artisania.bank.v5.3": {
      transactions: [{ id: "bank-1", description: "Copie" }, { id: "bank-2", date: "2026-12-03", description: "Achat bois", amount: "-25,50", linkType: "expense", linkId: "expense-1" }]
    },
    "artisania.contact-agent.v6": {
      version: 1,
      settings: { businessName: "Atelier Martin", welcome: "Bienvenue", ack: "Demande reçue" },
      requests: [{ id: "request-1", name: "Sophie Durand", phone: "0622222222", message: "Besoin d'une réparation", clientId: "client-1", prospectId: "prospect-1", priority: "high", status: "new", createdAt: "2026-12-03T10:00:00.000Z" }]
    },
    "artisania.brain.memory.v1": {
      version: 1, entities: [
        { id: "memory-1", type: "client", source: "v2", sourceId: "client-1", data: { name: "Jean Martin" }, confidence: 0.9, links: [{ type: "related", id: "memory-2" }] },
        { id: "memory-2", type: "job", source: "v2", sourceId: "job-1", data: { title: "Charpente" }, confidence: 0.8, links: [] }
      ]
    }
  }, [
    { id: "doc-1", name: "facture.pdf", mime: "application/pdf", size: 2048, sha: "abc", clientId: "client-1", jobId: "job-1", base64: "JVBERi0=" }
  ], [
    { id: "doc-2", name: "archive.pdf", mime: "application/pdf", size: 512, deletedAt: "2026-12-01", base64: "JVBERi0=" }
  ]);

  const plan = N.createPlan(source);
  assert.equal(plan.sourceFormat, "artisania-v1-v6-full-backup");
  assert.equal(plan.readyForImport, true);
  assert.equal(plan.transferred, false);
  assert.equal(plan.targetIdsGenerated, false);
  assert.equal(plan.companySettings[0].legal_name, "Atelier Martin");
  assert.equal(plan.agentSettings.business_name, "Atelier Martin");
  assert.equal(plan.agentSettings.acknowledgement_message, "Demande reçue");
  assert.equal(plan.collections.clients.length, 1);
  assert.equal(plan.collections.priceItems[0].unit_price_cents, 1250);
  assert.equal(plan.collections.quotes.length, 1);
  assert.equal(plan.excludedExamples.length, 1);
  assert.equal(plan.collections.quoteLines[0].line_total_cents, 20000);
  assert.equal(plan.collections.quotes[0].total_cents, 24000);
  assert.equal(plan.collections.tasks[0].job_legacy_id, "job-1");
  assert.equal(plan.collections.taskActions[0].due_date, "2026-12-04");
  assert.equal(plan.collections.invoices[0].amount_cents, 125050);
  assert.equal(plan.collections.invoicePayments[0].amount_cents, 50000);
  assert.equal(plan.collections.expenses[0].amount_cents, 4520);
  assert.equal(plan.collections.purchaseLists.length, 2);
  assert.equal(plan.collections.purchaseListLines.length, 2);
  assert.equal(plan.collections.purchaseOrders[0].order_number, "ACH-001");
  assert.equal(plan.collections.purchaseOrderLines[0].received_quantity, 1);
  assert.equal(plan.collections.communications.length, 2);
  assert.equal(plan.collections.communicationTemplates.length, 1);
  assert.equal(plan.collections.bankTransactions.length, 2);
  assert.equal(plan.collections.bankTransactions[1].amount_cents, -2550);
  assert.equal(plan.collections.bankTransactions[1].linked_expense_legacy_id, "expense-1");
  assert.equal(plan.collections.inboundRequests[0].client_legacy_id, "client-1");
  assert.equal(plan.collections.documents.length, 2);
  assert.equal(plan.collections.documents[0].size_bytes, 5);
  assert.equal(plan.collections.documents[1].state, "trash");
  assert.equal(plan.documentBlobs.length, 2);
  assert.equal(plan.collections.brainEntities.length, 2);
  assert.equal(plan.collections.brainEntities[0].entity_type, "client");
  assert.equal(plan.collections.brainEntities[0].source_type, "v2");
  assert.equal(plan.collections.brainLinks.length, 1);
  assert.equal(plan.errorCount, 0);
  assert.ok(plan.issues.some(issue => issue.level === "info" && issue.message.includes("Copie ignorée")));
});

test("flags missing IDs, required fields and unresolved links instead of guessing", async () => {
  const N = await NormalizerPromise;
  const source = backupWith({
    "artisania.business.v2": {
      version: 2,
      clients: [{ name: "Client sans ID" }],
      prospects: [], jobs: [{ id: "job-1", clientId: "unknown-client", title: "Chantier sans client" }],
      tasks: [{ id: "task-1", title: "", jobId: "unknown-job" }],
      suppliers: [], materials: [], events: [], notes: [], invoices: [], expenses: [],
      communications: [], communicationTemplates: [], bankTransactions: [], purchaseLists: [], purchaseOrders: []
    }
  });
  const plan = N.createPlan(source);
  assert.equal(plan.readyForImport, false);
  assert.ok(plan.errorCount >= 2);
  assert.ok(plan.issues.some(issue => issue.message.includes("sans identifiant historique")));
  assert.ok(plan.issues.some(issue => issue.message.includes("clientId non résolue")));
  assert.ok(plan.issues.some(issue => issue.message.includes("champ(s) requis title")));
  assert.equal(plan.collections.clients.length, 0);
  assert.equal(plan.collections.jobs[0].client_legacy_id, null);
  assert.equal(JSON.parse(plan.collections.jobs[0].legacy_payload_json).clientId, "unknown-client");
});

test("converts French and international currency formats to integer cents", async () => {
  const N = await NormalizerPromise;
  assert.equal(N.eurosToCents("1 234,56"), 123456);
  assert.equal(N.eurosToCents("1,234.56"), 123456);
  assert.equal(N.eurosToCents("-25,50"), -2550);
  assert.equal(N.eurosToCents(12.5), 1250);
  assert.equal(N.eurosToCents("0,01"), 1);
  assert.equal(N.eurosToCents("invalide"), null);
});

test("rejects unsupported backup format without creating any records", async () => {
  const N = await NormalizerPromise;
  const plan = N.createPlan({ version: 2, clients: [{ id: "c1", name: "Client" }] });
  assert.equal(plan.readyForImport, false);
  assert.equal(plan.collections.clients.length, 0);
  assert.equal(plan.errorCount, 1);
});

test("keeps inbound requests compatible with the one-contact SQL constraint", async () => {
  const N = await NormalizerPromise;
  const source = backupWith({
    "artisania.business.v2": {
      version: 2,
      clients: [{ id: "client-1", name: "Client converti" }],
      prospects: [{ id: "prospect-1", name: "Prospect converti" }],
      jobs: [], tasks: [], suppliers: [], materials: [], events: [], notes: [],
      invoices: [], expenses: [], communications: [], communicationTemplates: [],
      bankTransactions: [], purchaseLists: [], purchaseOrders: []
    },
    "artisania.contact-agent.v6": {
      version: 1,
      requests: [{ id: "request-1", name: "Client converti", message: "Demande", clientId: "client-1", prospectId: "prospect-1" }]
    }
  });
  const plan = N.createPlan(source);
  const request = plan.collections.inboundRequests[0];
  assert.equal(request.client_legacy_id, "client-1");
  assert.equal(request.prospect_legacy_id, null);
  assert.ok(plan.issues.some(issue => issue.level === "warning" && issue.message.includes("simultanément un client et un prospect")));
  assert.ok(JSON.parse(request.legacy_payload_json).prospectId === "prospect-1");
  assert.equal(plan.readyForImport, true);
  assert.equal(plan.requiresReview, true);
});

test("validates foreign references from quote and purchase lines", async () => {
  const N = await NormalizerPromise;
  const source = backupWith({
    "artisania.v1": {
      v: 1, prices: [{ id: "price-1", label: "Bois" }],
      quotes: [{ id: "quote-1", num: "DEV-001", lignes: [
        { id: "quote-line-1", designation: "Bois", qte: 1, pu: 10, prixId: "missing-price" }
      ] }]
    },
    "artisania.business.v2": {
      version: 2, clients: [], prospects: [], jobs: [], tasks: [], suppliers: [],
      materials: [], events: [], notes: [], invoices: [], expenses: [], communications: [],
      communicationTemplates: [], bankTransactions: [],
      purchaseLists: [{ id: "list-1", title: "Achats", lines: [
        { id: "list-line-1", title: "Vis", materialId: "missing-material", quantity: 1 }
      ] }],
      purchaseOrders: []
    }
  });
  const plan = N.createPlan(source);
  assert.ok(plan.issues.some(issue => issue.level === "warning" && issue.message.includes("prixId non résolue")));
  assert.ok(plan.issues.some(issue => issue.level === "warning" && issue.message.includes("materialId non résolue")));
  assert.equal(plan.collections.quoteLines[0].price_legacy_id, null);
  assert.equal(plan.collections.purchaseListLines[0].material_legacy_id, null);
  assert.equal(JSON.parse(plan.collections.quoteLines[0].legacy_payload_json).prixId, "missing-price");
  assert.equal(JSON.parse(plan.collections.purchaseListLines[0].legacy_payload_json).materialId, "missing-material");
  assert.equal(plan.requiresReview, true);
});

test("blocks duplicate source IDs and invalid or duplicated document binaries", async () => {
  const N = await NormalizerPromise;
  const source = backupWith({
    "artisania.business.v2": {
      version: 2,
      clients: [{ id: "client-1", name: "Premier" }, { id: "client-1", name: "Copie" }],
      prospects: [], jobs: [], tasks: [], suppliers: [], materials: [], events: [], notes: [],
      invoices: [], expenses: [], communications: [], communicationTemplates: [],
      bankTransactions: [], purchaseLists: [], purchaseOrders: []
    }
  }, [
    { id: "doc-1", name: "document.pdf", mime: "application/pdf", size: 3, base64: "YWJj" }
  ], [
    { id: "doc-1", name: "copie.pdf", mime: "application/pdf", size: 3, base64: "YWJj" },
    { id: "doc-2", name: "incorrect.pdf", mime: "application/pdf", size: 3, base64: "not base64!" }
  ]);
  const plan = N.createPlan(source);
  assert.equal(plan.readyForImport, false);
  assert.ok(plan.issues.some(issue => issue.level === "warning" && issue.message.includes("Identifiant historique répété dans la même source")));
  assert.ok(plan.issues.some(issue => issue.level === "error" && issue.message.includes("Identifiant documentaire présent plusieurs fois")));
  assert.ok(plan.issues.some(issue => issue.level === "error" && issue.message.includes("Encodage base64 invalide")));
  assert.equal(plan.collections.documents.length, 2);
  assert.equal(plan.documentBlobs.length, 1);
});

test("resolves ambiguous communication links without violating tenant relation constraints", async () => {
  const N = await NormalizerPromise;
  const source = backupWith({
    "artisania.business.v2": {
      version: 2,
      clients: [{ id: "shared-id", name: "Client" }],
      prospects: [{ id: "shared-id", name: "Prospect" }],
      jobs: [], tasks: [], suppliers: [], materials: [], events: [], notes: [],
      invoices: [], expenses: [], communicationTemplates: [], bankTransactions: [],
      purchaseLists: [], purchaseOrders: [],
      communications: [{ id: "communication-1", personId: "shared-id", personName: "Contact", type: "Email" }]
    }
  });
  const plan = N.createPlan(source);
  const communication = plan.collections.communications[0];
  assert.equal(communication.client_legacy_id, "shared-id");
  assert.equal(communication.prospect_legacy_id, null);
  assert.ok(plan.issues.some(issue => issue.level === "warning" && issue.message.includes("existe comme client et prospect")));
  assert.equal(plan.readyForImport, true);
  assert.equal(plan.requiresReview, true);
});
