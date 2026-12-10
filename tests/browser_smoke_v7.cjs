const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  let signedIn = false;
  const tenant = { id: "tenant-test-1", name: "Atelier de test", role: "owner", plan: "free", planLabel: "Gratuit - prototype", subscriptionStatus: "free" };
  const clients = [];
  const jobs = [];
  const tasks = [];
  const suppliers = [];
  const invoices = [];
  const expenses = [];
  const requests = [];
  const communications = [];
  const documents = [{ id: "document-test", name: "Facture-importee.pdf", mime_type: "application/pdf", size_bytes: 1234, category: "facture", document_date: "2026-12-01", storage_status: "stored", created_at: "2026-12-03T10:00:00.000Z" }];
  const teamMembers = [{ user_id: "user-test", name: "Test", email: "artisan@example.test", role: "owner", status: "active", created_at: "2026-12-03" }, { user_id: "user-colleague", name: "Camille", email: "camille@example.test", role: "member", status: "active", created_at: "2026-12-04" }];
  const teamInvitations = [];
  const widgets = [];
  let tenantCreated = false;
  const platformTenants = [{ id: tenant.id, name: tenant.name, status: "active", plan_key: "free", subscription_status: "free", member_count: 1, created_at: "2026-12-03" }];
  const pageApi = async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, method = req.method();
    const send = (status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/api/auth/sign-in/email" && method === "POST") { signedIn = true; return send(200, { token: "mock-session" }); }
    if (path === "/api/auth/sign-out" && method === "POST") { signedIn = false; return send(200, { success: true }); }
    if (path === "/api/v1/me" && method === "GET") return signedIn ? send(200, { user: { id: "user-test", name: "Test", email: "artisan@example.test" }, memberships: [] }) : send(401, { error: "authentication_required" });
    if (path === "/api/v1/tenants" && method === "GET") return send(200, { tenants: signedIn && tenantCreated ? [tenant] : [] });
    if (path === "/api/v1/tenants" && method === "POST") { tenantCreated = true; platformTenants[0].name = tenant.name; return send(201, { tenant }); }
    if (path === "/api/v1/platform/me" && method === "GET") return signedIn ? send(200, { user: { id: "user-admin" }, role: "platform_admin" }) : send(401, { error: "authentication_required" });
    if (path === "/api/v1/platform/overview" && method === "GET") return send(200, { overview: { tenants: 1, active_users: 1, inbound_requests: 2, active_subscriptions: 1 } });
    if (path === "/api/v1/platform/tenants" && method === "GET") return send(200, { tenants: platformTenants });
    if (path === "/api/v1/platform/audit-events" && method === "GET") return send(200, { events: [{ action: "tenant.created", entity_type: "tenant", entity_id: tenant.id, created_at: "2026-12-03" }] });
    const statusMatch = path.match(/^\/api\/v1\/platform\/tenants\/([^/]+)\/status$/);
    if (statusMatch && method === "PATCH") { platformTenants[0].status = JSON.parse(req.postData()).status; return send(200, { tenant: { id: tenant.id, status: platformTenants[0].status } }); }
    const inviteAcceptMatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations\/accept$/);
    if (inviteAcceptMatch && method === "POST") return send(200, { membership: { tenant_id: tenant.id, role: "member", status: "active" } });
    const inviteMatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations$/);
    if (inviteMatch && method === "GET") return send(200, { invitations: teamInvitations });
    if (inviteMatch && method === "POST") {
      const input = JSON.parse(req.postData());
      const invitation = { id: "invite-"+(teamInvitations.length+1), email: input.email, role: input.role, expires_at: "2026-12-17T10:00:00.000Z", created_at: "2026-12-10T10:00:00.000Z", status: "pending" };
      teamInvitations.push(invitation);
      return send(201, { invitation, token: "A".repeat(43) });
    }
    const revokeInviteMatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations\/([^/]+)$/);
    if (revokeInviteMatch && method === "DELETE") {
      const invitation = teamInvitations.find(item => item.id === revokeInviteMatch[2]);
      if (!invitation) return send(404, { error: "invitation_not_found" });
      invitation.status = "revoked";
      return send(200, { invitation: { id: invitation.id, status: "revoked" } });
    }
    const teamMatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/members$/);
    if (teamMatch && method === "GET") return send(200, { members: teamMembers });
    if (teamMatch && method === "PATCH") { const input = JSON.parse(req.postData()); const member = teamMembers.find(item => item.user_id === input.user_id); if (!member) return send(404, { error: "member_not_found" }); Object.assign(member, input); return send(200, { member }); }
    const documentContentMatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/documents\/([^/]+)\/content$/);
    if (documentContentMatch && method === "GET") return route.fulfill({
      status: 200,
      headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="Facture-importee.pdf"' },
      body: Buffer.from("%PDF-1.4 test document")
    });
    const resourceMatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/(clients|prospects|jobs|tasks|suppliers|inbound-requests|invoices|expenses|documents|communications|widget-installations)$/);
    if (resourceMatch) {
      const resource = resourceMatch[2];
      if (resource === "clients" && method === "GET") return send(200, { clients });
      if (resource === "clients" && method === "POST") { const item = { id: "client-test", ...JSON.parse(req.postData()) }; clients.push(item); return send(201, { client: item }); }
      if (resource === "prospects" && method === "GET") return send(200, { prospects: [] });
      if (resource === "jobs" && method === "GET") return send(200, { jobs });
      if (resource === "jobs" && method === "POST") { const item = { id: "job-test", ...JSON.parse(req.postData()) }; jobs.push(item); return send(201, { job: item }); }
      if (resource === "tasks" && method === "GET") return send(200, { tasks });
      if (resource === "tasks" && method === "POST") { const item = { id: "task-test", ...JSON.parse(req.postData()) }; tasks.push(item); return send(201, { task: item }); }
      if (resource === "suppliers" && method === "GET") return send(200, { suppliers });
      if (resource === "suppliers" && method === "POST") { const item = { id: "supplier-test", ...JSON.parse(req.postData()) }; suppliers.push(item); return send(201, { supplier: item }); }
      if (resource === "inbound-requests" && method === "GET") return send(200, { requests });
      if (resource === "inbound-requests" && method === "POST") { const item = { id: "request-test", ...JSON.parse(req.postData()) }; requests.push(item); return send(201, { request: item }); }
      if (resource === "invoices" && method === "GET") return send(200, { invoices });
      if (resource === "invoices" && method === "POST") { const item = { id: "invoice-test", ...JSON.parse(req.postData()) }; invoices.push(item); assert.equal(item.amount_cents, 125000); return send(201, { invoice: item }); }
      if (resource === "expenses" && method === "GET") return send(200, { expenses });
      if (resource === "expenses" && method === "POST") { const item = { id: "expense-test", ...JSON.parse(req.postData()) }; expenses.push(item); assert.equal(item.amount_cents, 4599); return send(201, { expense: item }); }
      if (resource === "communications" && method === "GET") return send(200, { communications });
      if (resource === "documents" && method === "GET") return send(200, { documents });
      if (resource === "communications" && method === "POST") { const item = { id: "communication-test", ...JSON.parse(req.postData()) }; communications.push(item); return send(201, { communication: item }); }
      if (resource === "widget-installations" && method === "GET") return send(200, { widgets });
      if (resource === "widget-installations" && method === "POST") { const item = { id: "widget-test", public_id: "a".repeat(64), status: "disabled", ...JSON.parse(req.postData()) }; widgets.push(item); return send(201, { widget: item }); }
    }
    const widgetPatch = path.match(/^\/api\/v1\/tenants\/([^/]+)\/widget-installations\/([^/]+)$/);
    if (widgetPatch && method === "PATCH") { const item = widgets[0]; Object.assign(item, JSON.parse(req.postData())); return send(200, { widget: item }); }
    return send(404, { error: "not_found", path, method });
  };
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route("http://127.0.0.1:8787/**", pageApi);
    await page.goto("http://127.0.0.1:4173/app-v7/", { waitUntil: "domcontentloaded" });
    assert.ok(await page.locator(".brand-mark").evaluate(img => img.complete && img.naturalWidth > 0), "The ArtisanIA brand icon must load in the artisan app.");
    await page.locator("#login-form [name=email]").fill("artisan@example.test");
    await page.locator("#login-form [name=password]").fill("Local-test-password!");
    await page.locator("#login-form button[type=submit]").click();
    await page.getByText("Créons votre espace entreprise.").waitFor();
    await page.locator("#company-form [name=name]").fill(tenant.name);
    await page.locator("#company-form button[type=submit]").click();
    await page.getByRole("heading", { name: "Vue d'ensemble" }).waitFor();
    await page.getByText("Gratuit - prototype · Sans facturation", { exact: true }).waitFor();
    await page.locator('[data-view="clients"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="name"]').fill("Client navigateur V7");
    await page.locator("#save-record-button").click();
    await page.getByText("Client navigateur V7", { exact: true }).waitFor();
    await page.locator('[data-view="jobs"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="title"]').fill("Chantier lié V7");
    await page.locator('#dialog-fields [name="client_id"]').selectOption("client-test");
    await page.locator("#save-record-button").click();
    await page.getByText("Chantier lié V7", { exact: true }).waitFor();
    await page.locator('[data-view="tasks"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="title"]').fill("Relancer le client V7");
    await page.locator('#dialog-fields [name="job_id"]').selectOption("job-test");
    await page.locator("#save-record-button").click();
    await page.getByText("Relancer le client V7", { exact: true }).waitFor();
    await page.locator('[data-view="suppliers"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="name"]').fill("Fournisseur V7");
    await page.locator("#save-record-button").click();
    await page.getByText("Fournisseur V7", { exact: true }).waitFor();
    await page.locator('[data-view="invoices"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="invoice_number"]').fill("FA-V7-001");
    await page.locator('#dialog-fields [name="client_id"]').selectOption("client-test");
    await page.locator('#dialog-fields [name="amount_eur"]').fill("1250");
    await page.locator("#save-record-button").click();
    await page.getByText("FA-V7-001", { exact: true }).waitFor();
    await page.locator('[data-view="expenses"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="title"]').fill("Achat visserie V7");
    await page.locator('#dialog-fields [name="supplier_id"]').selectOption("supplier-test");
    await page.locator('#dialog-fields [name="amount_eur"]').fill("45.99");
    await page.locator("#save-record-button").click();
    await page.getByText("Achat visserie V7", { exact: true }).waitFor();
    await page.locator('[data-view="inbound-requests"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="name"]').fill("Contact manuel V7");
    await page.locator('#dialog-fields [name="message"]').fill("Demande de rénovation de toiture.");
    await page.locator("#save-record-button").click();
    await page.getByText("Contact manuel V7", { exact: true }).waitFor();
    await page.locator('[data-view="documents"]').click();
    await page.getByText("Facture-importee.pdf", { exact: true }).waitFor();
    assert.equal(await page.locator("#create-record-button").isVisible(), false, "The document library is read-only in this release.");
    const documentDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Télécharger" }).click();
    const downloadedDocument = await documentDownload;
    assert.equal(downloadedDocument.suggestedFilename(), "Facture-importee.pdf");
    await page.locator('[data-view="communications"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="client_id"]').selectOption("client-test");
    await page.locator('#dialog-fields [name="subject"]').fill("Appel de suivi V7");
    await page.locator('#dialog-fields [name="body"]').fill("Le client souhaite recevoir une proposition.");
    await page.locator("#save-record-button").click();
    await page.getByText("Appel de suivi V7", { exact: true }).waitFor();
    await page.locator('[data-view="team"]').click();
    await page.getByText("Camille", { exact: true }).waitFor();
    assert.equal(await page.locator("#team-list .team-member").count(), 2);
    assert.equal(await page.locator("#team-list").getByRole("button", { name: "Enregistrer" }).count(), 1);
    await page.locator('#team-list select[aria-label="Rôle de Camille"]').selectOption("admin");
    await page.locator("#team-list").getByRole("button", { name: "Enregistrer" }).click();
    await page.getByText("Les autorisations de Camille ont été mises à jour.", { exact: true }).waitFor();
    assert.equal(teamMembers.find(item => item.user_id === "user-colleague").role, "admin");
    await page.locator('#team-invitation-form [name="email"]').fill("nouveau@atelier.fr");
    await page.locator('#team-invitation-form [name="role"]').selectOption("admin");
    await page.locator("#team-invitation-submit").click();
    await page.getByText("Lien créé. Il ne sera plus affiché après avoir quitté cette page : copiez-le maintenant.", { exact: true }).waitFor();
    assert.equal(await page.locator("#team-invitation-link").inputValue().then(value => value.includes("invitation=")), true);
    assert.equal(teamInvitations[0].email, "nouveau@atelier.fr");
    const invitationLink = await page.locator("#team-invitation-link").inputValue();
    assert.ok(invitationLink.includes("#tenant=tenant-test-1&invitation="), "Invitation token must be carried in the URL fragment.");
    const invitationPage = await context.newPage();
    await invitationPage.route("http://127.0.0.1:8787/**", pageApi);
    await invitationPage.goto(invitationLink, { waitUntil: "domcontentloaded" });
    await invitationPage.getByText("Invitation acceptée. Vous avez maintenant accès à cette entreprise.", { exact: true }).waitFor();
    await invitationPage.waitForFunction(() => !location.hash.includes("invitation"));
    await invitationPage.close();
    await page.locator("#team-invitation-list").getByRole("button", { name: "Révoquer" }).click();
    await page.locator("#team-invitation-list").getByText("Révoquée", { exact: true }).waitFor();
    await page.locator('[data-view="migration"]').evaluate(element => element.click());
    const migrationSources = {
      v1: JSON.stringify({ v: 1, company: { nom: "Atelier de test" }, prices: [{ id: "price-1", label: "Tarif test", pu: 10 }], quotes: [] }),
      v2: JSON.stringify({
        version: 2,
        clients: [{ id: "client-a", name: "Client A" }, { id: "client-b", name: "Client B" }],
        prospects: [{ id: "prospect-a", name: "Prospect A" }],
        jobs: [{ id: "job-a", title: "Chantier A" }],
        tasks: [], suppliers: [], materials: [], events: [], notes: [],
        invoices: [{ id: "invoice-a", number: "FA-TEST", amount: 100 }], expenses: [{ id: "expense-a", title: "Dépense test", amount: 10 }],
        communications: [{ id: "communication-a" }], communicationTemplates: [],
        bankTransactions: [], purchaseLists: [{ id: "list-a", title: "Liste test A" }, { id: "list-b", title: "Liste test B" }],
        purchaseOrders: [{ id: "order-a", number: "ACH-TEST" }]
      })
    };
    await page.evaluate(sources => {
      localStorage.setItem("artisania.v1", sources.v1);
      localStorage.setItem("artisania.business.v2", sources.v2);
    }, migrationSources);
    const beforeMigrationScan = await page.evaluate(() => ({
      v1: localStorage.getItem("artisania.v1"),
      v2: localStorage.getItem("artisania.business.v2")
    }));
    await page.locator("#migration-scan-local").click();
    await page.getByText("Analyse et conversion préparatoire terminées. Aucun transfert n'a été effectué.", { exact: true }).waitFor();
    await page.getByText("Aucune erreur bloquante détectée par le convertisseur.", { exact: false }).waitFor();
    assert.equal(await page.locator("#migration-count-clients").textContent(), "2");
    assert.equal(await page.locator("#migration-count-prospects").textContent(), "1");
    assert.equal(await page.locator("#migration-count-purchaseLists").textContent(), "2");
    assert.equal(await page.locator("#migration-count-prices").textContent(), "1");
    assert.equal(await page.locator("#migration-total").textContent(), "12");
    const afterMigrationScan = await page.evaluate(() => ({
      v1: localStorage.getItem("artisania.v1"),
      v2: localStorage.getItem("artisania.business.v2")
    }));
    assert.deepEqual(afterMigrationScan, beforeMigrationScan, "Migration preview must not modify legacy localStorage.");

    const conflictingBackup = {
      format: "artisania-v1-v6-full-backup",
      version: 1,
      localStorage: {
        "artisania.v1": JSON.stringify({ v: 1, company: { nom: "Autre atelier" }, prices: [], quotes: [] })
      },
      documents: [],
      documentsTrash: [],
      manifest: { documentsStatus: "included" }
    };
    await page.locator("#migration-file").setInputFiles({
      name: "sauvegarde-conflit.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(conflictingBackup))
    });
    await page.getByText("Conflit(s) entre sources détecté(s) — arbitrage obligatoire avant tout transfert.", { exact: true }).waitFor();
    assert.ok(await page.getByText(/source prioritaire de cet aperçu est le stockage local de cet appareil/).count() > 0);
    const afterConflictPreview = await page.evaluate(() => ({
      v1: localStorage.getItem("artisania.v1"),
      v2: localStorage.getItem("artisania.business.v2")
    }));
    assert.deepEqual(afterConflictPreview, beforeMigrationScan, "Conflicting backup preview must remain read-only.");
    await page.locator('[data-view="widget-installations"]').click();
    await page.locator("#create-record-button").click();
    await page.locator('#dialog-fields [name="label"]').fill("Site atelier");
    await page.locator('#dialog-fields [name="allowed_origins"]').fill("https://atelier.example");
    await page.locator("#save-record-button").click();
    await page.getByText("Site atelier", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Activer" }).click();
    await page.getByText("Widget activé pour les domaines autorisés.").waitFor();

    const sitePage = await context.newPage();
    await sitePage.goto("http://127.0.0.1:4173/site-v7/", { waitUntil: "domcontentloaded" });
    await sitePage.locator("main h1").waitFor();
    assert.ok(await sitePage.locator(".mark").evaluate(img => img.complete && img.naturalWidth > 0), "The ArtisanIA brand icon must load on the public site.");
    await sitePage.close();

    signedIn = false;
    const adminPage = await context.newPage();
    await adminPage.route("http://127.0.0.1:8787/**", pageApi);
    await adminPage.goto("http://127.0.0.1:4173/admin-v7/", { waitUntil: "domcontentloaded" });
    assert.ok(await adminPage.locator(".mark").evaluate(img => img.complete && img.naturalWidth > 0), "The ArtisanIA brand icon must load in the admin console.");
    await adminPage.locator('#admin-login-form [name="email"]').fill("admin@example.test");
    await adminPage.locator('#admin-login-form [name="password"]').fill("Local-admin-password!");
    await adminPage.locator('#admin-login-form button[type="submit"]').click();
    await adminPage.locator("#admin-dashboard:not([hidden])").waitFor();
    await adminPage.getByText("Atelier de test", { exact: true }).waitFor();
    await adminPage.getByText("free · free", { exact: true }).waitFor();
    adminPage.once("dialog", dialog => dialog.accept());
    await adminPage.getByRole("button", { name: "Suspendre" }).click();
    await adminPage.getByText("suspended", { exact: true }).waitFor();
    console.log("V7 browser smoke test passed: artisan login, onboarding, client, widget and platform admin.");
  } finally {
    await browser.close();
  }
})();
