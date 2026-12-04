const test = require("node:test");
const assert = require("node:assert/strict");
const MigrationPromise = import("../app-v7/migration-v1-v6.js").then(() => globalThis.ArtisanIAMigrationV7);

function storageWith(values) {
  const calls = { reads: [], writes: 0 };
  return {
    calls,
    getItem(key) { calls.reads.push(key); return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; },
    setItem() { calls.writes++; throw new Error("Migration scanner must never write."); },
    removeItem() { throw new Error("Migration scanner must never remove data."); }
  };
}

function fakeIndexedDB(Migration, docs = [], trash = []) {
  const calls = { modes: [] };
  const stores = { docs, trash };
  return {
    calls,
    async databases() { return [{ name: Migration.KEYS.documents, version: 1 }]; },
    open(name) {
      assert.equal(name, Migration.KEYS.documents);
      const database = {
        objectStoreNames: { contains: key => Object.prototype.hasOwnProperty.call(stores, key) },
        transaction(storeName, mode) {
          calls.modes.push(mode);
          assert.equal(mode, "readonly");
          return { objectStore() { return { getAll() {
            const request = { onsuccess: null, onerror: null, result: stores[storeName] };
            queueMicrotask(() => request.onsuccess({ target: request }));
            return request;
          } }; } };
        },
        close() {}
      };
      const request = { result: database, onerror: null, onblocked: null };
      Object.defineProperty(request, "onsuccess", {
        set(fn) { queueMicrotask(() => fn({ target: request })); }
      });
      return request;
    }
  };
}

test("scans every legacy storage read-only and deduplicates V5 copies by legacy ID", async () => {
  const Migration = await MigrationPromise;
  const values = {
    [Migration.KEYS.v1]: JSON.stringify({
      v: 1, company: { nom: "Atelier test" }, prices: [{ id: "p1" }],
      quotes: [{ id: "q1", exemple: true }, { id: "q2" }]
    }),
    [Migration.KEYS.business]: JSON.stringify({
      version: 2,
      clients: [{ id: "c1", name: "Client" }],
      prospects: [{ id: "pr1", agentLeadId: "r1" }],
      jobs: [{ id: "j1", clientId: "missing-client" }],
      tasks: [{ id: "t1", clientId: "c1", jobId: "missing-job" }],
      suppliers: [{ id: "s1" }], materials: [{ id: "m1" }],
      events: [], notes: [], invoices: [{ id: "i1", clientId: "missing-invoice-client" }],
      expenses: [], communications: [{ id: "com1" }], communicationTemplates: [],
      bankTransactions: [{ id: "b1" }],
      purchaseLists: [{ id: "list1" }], purchaseOrders: []
    }),
    [Migration.KEYS.purchases]: JSON.stringify({
      lists: [{ id: "list1" }, { id: "list2" }], orders: [{ id: "order1" }]
    }),
    [Migration.KEYS.communications]: JSON.stringify({
      logs: [{ id: "com1" }, { id: "com2" }], templates: [{ id: "template1" }]
    }),
    [Migration.KEYS.bank]: JSON.stringify({
      transactions: [{ id: "b1" }, { id: "b2" }]
    }),
    [Migration.KEYS.contact]: JSON.stringify({
      version: 1, requests: [{ id: "r1", message: "Demande" }]
    }),
    [Migration.KEYS.brain]: JSON.stringify({
      version: 1, entities: [{ id: "memory1", type: "client" }]
    }),
    "artisania.test": "1"
  };
  const storage = storageWith(values);
  const indexedDB = fakeIndexedDB(Migration,
    [{ id: "doc1", name: "facture.pdf", size: 1024, mime: "application/pdf" }],
    [{ id: "doc2", name: "archive.pdf", size: 512, mime: "application/pdf" }]
  );

  const report = await Migration.scan({ storage, indexedDB });

  assert.equal(report.readOnly, true);
  assert.equal(report.transferred, false);
  assert.equal(report.counts.clients, 1);
  assert.equal(report.counts.quotes, 2);
  assert.equal(report.counts.purchaseLists, 2);
  assert.equal(report.counts.purchaseOrders, 1);
  assert.equal(report.counts.communications, 2);
  assert.equal(report.counts.communicationTemplates, 1);
  assert.equal(report.counts.bankTransactions, 2);
  assert.equal(report.counts.inboundRequests, 1);
  assert.equal(report.counts.documents, 1);
  assert.equal(report.counts.documentsTrash, 1);
  assert.equal(report.counts.brainEntities, 1);
  assert.equal(report.linkedAgentProspects, 1);
  assert.equal(report.duplicateCopies, 3);
  assert.equal(report.documentBytes, 1536);
  assert.equal(report.testKeyPresent, true);
  assert.ok(report.issues.some(item => item.message.includes("devis d'exemple")));
  assert.ok(report.issues.some(item => item.message.includes("Référence clientId non résolue")));
  assert.ok(report.issues.some(item => item.message.includes("Référence jobId non résolue")));
  assert.deepEqual(indexedDB.calls.modes, ["readonly", "readonly"]);
  assert.equal(storage.calls.writes, 0);
});

test("recognizes separate V1 and V4 JSON backups without decoding or uploading document bytes", async () => {
  const Migration = await MigrationPromise;
  const storage = storageWith({});
  const files = [
    { name: "ArtisanIA-sauvegarde.json", size: 200, async text() {
      return JSON.stringify({ v: 1, company: { nom: "Atelier" }, prices: [{ id: "p1" }], quotes: [{ id: "q1" }] });
    } },
    { name: "ArtisanIA-sauvegarde-documents.json", size: 500, async text() {
      return JSON.stringify({ format: "artisania-documents-v4", version: 1, documents: [{ id: "d1", name: "devis.pdf", size: 4096, base64: "AA==" }] });
    } }
  ];
  const report = await Migration.scan({ storage, indexedDB: null, files });
  assert.equal(report.counts.prices, 1);
  assert.equal(report.counts.quotes, 1);
  assert.equal(report.counts.documents, 1);
  assert.equal(report.documentBytes, 4096);
  assert.equal(report.sources.length, 2);
  assert.equal(storage.calls.writes, 0);
});

test("reads a complete V1-V6 backup file as a portable source snapshot", async () => {
  const Migration = await MigrationPromise;
  const storage = storageWith({});
  const business = {
    version: 2,
    clients: [{ id: "portable-client", name: "Client sauvegardé" }],
    prospects: [], jobs: [], tasks: [], suppliers: [], materials: [], events: [], notes: [],
    invoices: [], expenses: [], communications: [], communicationTemplates: [],
    bankTransactions: [], purchaseLists: [], purchaseOrders: []
  };
  const fullBackup = {
    format: "artisania-v1-v6-full-backup",
    version: 1,
    localStorage: {
      [Migration.KEYS.business]: JSON.stringify(business),
      [Migration.KEYS.v1]: JSON.stringify({ v: 1, company: { nom: "Atelier portable" }, prices: [], quotes: [] })
    },
    documents: [{ id: "active-doc", name: "facture.pdf", size: 2048, base64: "AA==" }],
    documentsTrash: [{ id: "trash-doc", name: "archive.pdf", size: 512, base64: "AA==", deletedAt: "2026-12-01" }],
    manifest: { documentsStatus: "included" }
  };
  const file = {
    name: "ArtisanIA-sauvegarde-complete-V1-V6.json",
    size: 5000,
    async text() { return JSON.stringify(fullBackup); }
  };
  const report = await Migration.scan({ storage, indexedDB: null, files: [file] });
  assert.equal(report.counts.clients, 1);
  assert.equal(report.counts.documents, 1);
  assert.equal(report.counts.documentsTrash, 1);
  assert.equal(report.companyFound, true);
  assert.equal(report.documentBytes, 2560);
  assert.ok(report.sources.some(source => source.kind === "Sauvegarde complète V1–V6"));
  assert.ok(!report.issues.some(issue => issue.message.includes("sans risque")));
  assert.equal(report.transferred, false);
  assert.equal(storage.calls.writes, 0);
});

test("reports corrupt JSON and unknown versions without overwriting the source", async () => {
  const Migration = await MigrationPromise;
  const storage = storageWith({
    [Migration.KEYS.business]: "{not-json",
    [Migration.KEYS.v1]: JSON.stringify({ v: 99, quotes: [], prices: [] })
  });
  const report = await Migration.scan({ storage, indexedDB: null });
  assert.ok(report.issues.some(item => item.message.includes("JSON invalide")));
  assert.ok(report.issues.some(item => item.message.includes("Version V1 inattendue")));
  assert.equal(storage.calls.writes, 0);
  assert.equal(report.transferred, false);
});

test("handles a browser without safe IndexedDB database enumeration", async () => {
  const Migration = await MigrationPromise;
  const report = await Migration.scan({
    storage: storageWith({}),
    indexedDB: { open() { throw new Error("must not open an unknown database"); } }
  });
  assert.ok(report.issues.some(item => item.message.includes("sans risque")));
});
