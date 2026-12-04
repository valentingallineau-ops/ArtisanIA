const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.goto('http://127.0.0.1:4173', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#ai2-launch', { timeout: 10000 });

    await page.click('#ai2-launch');

    // Core client form; assistant natural-language behavior is not used as a CI gate.
    await page.click('[data-tab="clients"]');
    await page.click('[data-new="client"]');
    await page.locator('[name="name"]').fill('Jean Martin');
    await page.locator('[name="phone"]').fill('0612345678');
    await page.locator('[name="email"]').fill('jean@example.fr');
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.getByText('Jean Martin', { exact: true }).waitFor();

    // A prospect marked as converted must also become a client.
    await page.click('[data-tab="prospects"]');
    await page.click('[data-new="prospect"]');
    await page.locator('[name="name"]').fill('Sophie Martin');
    await page.locator('[name="phone"]').fill('0611223344');
    await page.locator('[name="status"]').selectOption({ label: 'Converti' });
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.click('[data-tab="clients"]');
    await page.getByText('Sophie Martin', { exact: true }).waitFor();

    // Exercise the principal business records.
    const records = [
      { tab: 'jobs', type: 'job', fields: { title: 'Rénovation toiture test', status: 'À planifier' } },
      { tab: 'tasks', type: 'task', fields: { title: 'Relancer Sophie test', date: '2026-10-01', priority: 'Haute', status: 'À faire' } },
      { tab: 'suppliers', type: 'supplier', fields: { name: 'Fournisseur test', category: 'Bois' } },
      { tab: 'materials', type: 'material', fields: { name: 'Tuile test', reference: 'T-001', unit: 'u', price: '2.50' } },
      { tab: 'events', type: 'event', fields: { title: 'Visite chantier test', date: '2026-11-21', time: '10:00', place: 'Atelier' } },
      { tab: 'notes', type: 'note', fields: { title: 'Note chantier test', content: 'Vérifier les dimensions avant commande.' } },
      { tab: 'expenses', type: 'expense', fields: { title: 'Achat visserie test', date: '2026-11-20', amount: '45', status: 'Payée' } }
    ];
    for (const record of records) {
      await page.click(`[data-tab="${record.tab}"]`);
      await page.click(`[data-new="${record.type}"]`);
      for (const [name, value] of Object.entries(record.fields)) {
        const field = page.locator(`[name="${name}"]`);
        if (name === 'status' || name === 'priority') await field.selectOption({ label: value });
        else await field.fill(value);
      }
      await page.locator('#ai2-form button[type="submit"]').click();
      const title = record.fields.title || record.fields.name;
      await page.getByText(title, { exact: true }).waitFor();
    }

    // Client changes propagate to records linked by client identity.
    await page.click('[data-tab="clients"]');
    await page.click('[data-new="client"]');
    await page.locator('[name="name"]').fill('Client lié test');
    await page.locator('[name="address"]').fill('1 rue ancienne');
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.click('[data-tab="jobs"]');
    await page.click('[data-new="job"]');
    await page.locator('[name="title"]').fill('Chantier lié test');
    await page.locator('[name="client"]').selectOption({ label: 'Client lié test' });
    assert.equal(await page.locator('[name="address"]').inputValue(), '1 rue ancienne');
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.click('[data-tab="clients"]');
    const linkedClient = page.locator('.ai2-record-list-card').filter({ hasText: 'Client lié test' }).first();
    await linkedClient.click();
    await page.locator('[data-edit="client"]').click();
    await page.locator('[name="name"]').fill('Client renommé test');
    await page.locator('[name="address"]').fill('2 rue nouvelle');
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.click('[data-tab="jobs"]');
    const linkedJob = page.locator('.ai2-record-list-card').filter({ hasText: 'Chantier lié test' }).first();
    await linkedJob.click();
    await page.locator('[data-edit="job"]').click();
    await page.locator('[name="client"]').waitFor();
    assert.equal((await page.locator('#ai2-job-client option:checked').textContent()).trim(), 'Client renommé test');
    assert.equal(await page.locator('[name="address"]').inputValue(), '2 rue nouvelle');
    await page.locator('#ai2-cancel').click();

    // Invoice tracking and overdue detection.
    await page.click('[data-tab="invoices"]');
    await page.click('[data-new="invoice"]');
    await page.locator('[name="number"]').fill('FA-TEST-001');
    await page.locator('[name="client"]').fill('Jean Martin');
    await page.locator('[name="invoiceDate"]').fill('2026-11-20');
    await page.locator('[name="dueDate"]').fill('2026-12-20');
    await page.locator('[name="amount"]').fill('1250');
    await page.locator('[name="status"]').selectOption({ label: 'Envoyée' });
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.getByText('FA-TEST-001', { exact: true }).waitFor();

    await page.click('[data-new="invoice"]');
    await page.locator('[name="number"]').fill('FA-OVERDUE-001');
    await page.locator('[name="client"]').fill('Jean Martin');
    await page.locator('[name="invoiceDate"]').fill('2026-09-01');
    await page.locator('[name="dueDate"]').fill('2026-10-01');
    await page.locator('[name="amount"]').fill('350');
    await page.locator('[name="status"]').selectOption({ label: 'Envoyée' });
    await page.locator('#ai2-form button[type="submit"]').click();

    // Export a backup, then prove that importing it restores the earlier state.
    await page.click('[data-tab="home"]');
    const downloadPromise = page.waitForEvent('download');
    await page.locator('[data-export]').click();
    const download = await downloadPromise;
    const backupPath = '/tmp/artisania-backup-test.json';
    await download.saveAs(backupPath);
    const backup = JSON.parse(await fs.readFile(backupPath, 'utf8'));
    assert.ok(backup.clients.some(client => client.name === 'Sophie Martin'));
    assert.ok(backup.invoices.some(invoice => invoice.number === 'FA-TEST-001'));

    await page.click('[data-tab="clients"]');
    await page.click('[data-new="client"]');
    await page.locator('[name="name"]').fill('Client temporaire test');
    await page.locator('#ai2-form button[type="submit"]').click();
    await page.click('[data-tab="home"]');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ai2-import').setInputFiles(backupPath);
    await page.getByText('Sauvegarde importée.', { exact: true }).waitFor();
    await page.click('[data-tab="clients"]');
    await page.getByText('Sophie Martin', { exact: true }).waitFor();
    await page.getByText('Client temporaire test', { exact: true }).waitFor({ state: 'detached' });

    // Reload proves persistence; dashboard lists overdue items.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#ai2-launch');
    await page.click('#ai2-launch');
    await page.getByText('FA-OVERDUE-001', { exact: true }).first().waitFor();
    await page.click('[data-tab="invoices"]');
    await page.getByText('FA-TEST-001', { exact: true }).waitFor();

    // V5.1 supplier catalog, direct purchase order, receipt and backup round-trip.
    await page.getByRole('button', { name: 'Catalogue V5' }).click();
    await page.locator('[data-act="newsupplier"]').click();
    await page.locator('#v5-supplier [name="name"]').fill('Fournisseur V5 test');
    await page.locator('#v5-supplier button[type="submit"]').click();
    await page.locator('[data-act="newmaterial"]').click();
    await page.locator('#v5-material [name="name"]').fill('Bois V5 test');
    await page.locator('#v5-material [name="reference"]').fill('V5-001');
    await page.locator('#v5-material [name="unit"]').fill('m');
    await page.locator('#v5-material [name="price"]').fill('8.25');
    await page.locator('#v5-material [name="supplier"]').selectOption({ label: 'Fournisseur V5 test' });
    await page.locator('#v5-material button[type="submit"]').click();
    await page.locator('#v5-catalog-list').getByText('Bois V5 test', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Achats' }).click();
    await page.locator('[data-act="neworder"]').click();
    await page.locator('#v5-orderform [name="number"]').fill('ACH-V5-TEST');
    await page.locator('#v5-orderform [name="supplier"]').selectOption({ label: 'Fournisseur V5 test' });
    await page.locator('#v5-orderform [data-addline]').click();
    const orderLine = page.locator('#v5-orderform .v5-line').first();
    await orderLine.locator('[data-material]').selectOption({ label: 'Bois V5 test · V5-001' });
    await orderLine.locator('[data-quantity]').fill('12');
    await page.locator('#v5-orderform button[type="submit"]').click();
    await page.getByText('ACH-V5-TEST').waitFor();
    await page.locator('[data-act="openorder"]').first().click();
    await page.locator('[data-received="0"]').fill('12');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('[data-act="savereceipt"]').click();
    await page.getByText('ACH-V5-TEST').waitFor();
    await page.getByRole('button', { name: 'Catalogue V5' }).click();
    await page.getByText('Comparaison fournisseurs', { exact: true }).waitFor();
    await page.getByText('Fournisseur V5 test', { exact: true }).waitFor();
    const catalogCsvPromise = page.waitForEvent('download');
    await page.locator('[data-act="exportcatalog"]').click();
    const catalogCsvDownload = await catalogCsvPromise;
    assert.match(catalogCsvDownload.suggestedFilename(), /catalogue.*csv$/i);
    await page.getByRole('button', { name: 'Achats' }).click();
    const csvPromise = page.waitForEvent('download');
    await page.locator('[data-act="exportorders"]').click();
    const csvDownload = await csvPromise;
    assert.match(csvDownload.suggestedFilename(), /commandes.*csv$/i);
    // Main backup export must contain purchase records; importing it must restore them. The export refreshes DB from localStorage so V5 additions are included. The core loader must retain the purchase arrays.
    await page.click('[data-tab="home"]');
    const v5BackupPromise = page.waitForEvent('download');
    await page.locator('[data-export]').click();
    const v5BackupDownload = await v5BackupPromise;
    const v5BackupPath = '/tmp/artisania-v5-backup-test.json';
    await v5BackupDownload.saveAs(v5BackupPath);
    const v5Backup = JSON.parse(await fs.readFile(v5BackupPath, 'utf8'));
    assert.ok(v5Backup.purchaseOrders?.some(order => order.number === 'ACH-V5-TEST'));
    assert.ok(v5Backup.materials?.some(material => material.name === 'Bois V5 test'));
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ai2-import').setInputFiles(v5BackupPath);
    await page.getByText('Sauvegarde importée.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Achats' }).click();
    await page.getByText('ACH-V5-TEST').waitFor();

    // V5.2: create communication history entry, follow-up, and save a draft log.
    await page.getByRole('button', { name: 'Communication' }).click();
    await page.locator('[data-act="new"]').click();
    await page.locator('#logform [name="personId"]').selectOption({ label: 'Client · Jean Martin' });
    await page.locator('#logform [name="type"]').selectOption({ label: 'E-mail' });
    await page.locator('#logform [name="subject"]').fill('Relance test V5.2');
    await page.locator('#logform [name="body"]').fill('Message de test communication.');
    await page.locator('#logform [name="follow"]').fill('2026-11-30');
    await page.locator('#logform button[type="submit"]').click();
    await page.locator('#comlist').getByText('Relance test V5.2').first().waitFor();
    await page.locator('[data-act="create-task"]').click();
    const followupTask = await page.evaluate(() => JSON.parse(localStorage.getItem('artisania.business.v2')).tasks.find(task => task.communicationId));
    assert.ok(followupTask, 'V5.4 should create a shared task from the communication follow-up');
    assert.match(followupTask.title, /Relancer Jean Martin/);
    await page.click('[data-tab="tasks"]');
    await page.getByText('Relancer Jean Martin', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Communication' }).click();

    await page.getByRole('button', { name: 'Messages' }).click();
    await page.locator('#draft').waitFor();
    await page.locator('#draft [name="personId"]').selectOption({ label: 'Client · Jean Martin' });
    await page.locator('#draft [name="subject"]').fill('Brouillon test');
    await page.locator('#draft [name="body"]').fill('Bonjour {nom}, message test.');
    await page.getByRole('button', { name: 'Enregistrer l’échange' }).click();
    await page.getByRole('button', { name: 'Communication' }).click();
    await page.getByText('Brouillon test').waitFor();

    // V5.3: import a French bank CSV, deduplicate/track and manually match a movement.
    await page.getByRole('button', { name: 'Trésorerie' }).click();
    const bankCsv = '/tmp/artisania-bank-test.csv';
    await fs.writeFile(bankCsv, 'Date;Libellé;Montant\n30/11/2026;Règlement client Martin;1250,00\n29/11/2026;Achat visserie test;-45,00\n', 'utf8');
    page.once('dialog', async dialog => { console.log('Bank import dialog:', dialog.message()); await dialog.accept(); });
    await page.locator('#bankfile').setInputFiles(bankCsv);
    await page.getByText('Règlement client Martin').waitFor();
    const legacyCsv = '/tmp/artisania-bank-legacy.csv';
    await fs.writeFile(legacyCsv, Buffer.from('Date;Libellé;Montant\n28/11/2026;Café banque;12,50\n', 'latin1'));
    page.once('dialog', async dialog => { console.log('Legacy CSV import dialog:', dialog.message()); await dialog.accept(); });
    await page.locator('#bankfile').setInputFiles(legacyCsv);
    await page.getByText('Café banque').waitFor();
    page.once('dialog', async dialog => { console.log('Duplicate CSV import dialog:', dialog.message()); await dialog.accept(); });
    await page.locator('#bankfile').setInputFiles(bankCsv);

    await page.getByRole('button', { name: 'Transactions' }).click();
    await page.getByText('Achat visserie test').waitFor();
    const bankEdit = page.locator('#banklist .item').filter({ hasText: 'Achat visserie test' }).locator('[data-act="edit"]');
    await bankEdit.click();
    const linkSelect = page.locator('#bank-edit [name="link"]');
    const expenseOption = linkSelect.locator('option').filter({ hasText: 'Achat visserie test' }).first();
    const expenseValue = await expenseOption.getAttribute('value');
    assert.ok(expenseValue);
    await linkSelect.selectOption(expenseValue);
    await page.locator('#bank-edit button[type="submit"]').click();
    await page.getByText('Rapproché').first().waitFor();
    await page.locator('#banklist .item').filter({ hasText: 'Règlement client Martin' }).locator('[data-act="edit"]').click();
    const invoiceSelect = page.locator('#bank-edit [name="link"]');
    const invoiceOption = invoiceSelect.locator('option').filter({ hasText: 'FA-TEST-001' }).first();
    const invoiceValue = await invoiceOption.getAttribute('value');
    assert.ok(invoiceValue);
    await invoiceSelect.selectOption(invoiceValue);
    await page.locator('#bank-edit button[type="submit"]').click();
    await page.locator('#banklist .item').filter({ hasText: 'Règlement client Martin' }).locator('[data-act="edit"]').click();
    await page.locator('#confirm-payment').waitFor();
    const paymentDialogHandler = dialog => dialog.accept();
    page.on('dialog', paymentDialogHandler);
    await page.locator('#confirm-payment').click();
    await page.locator('#bank-edit').waitFor({ state: 'detached' });
    page.off('dialog', paymentDialogHandler);
    await page.click('[data-tab="invoices"]');
    await page.getByText('Payée').first().waitFor();
    await page.getByRole('button', { name: 'Trésorerie' }).click();

    const reconciliationCsv = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Trésorerie' }).click();
    await page.locator('[data-act="export"]').click();
    const reconciliationDownload = await reconciliationCsv;
    assert.match(reconciliationDownload.suggestedFilename(), /rapprochement.*csv$/i);
    await page.click('[data-tab="home"]');
    const bankBackupPromise = page.waitForEvent('download');
    await page.locator('[data-export]').click();
    const bankBackup = await bankBackupPromise;
    const bankBackupPath = '/tmp/artisania-bank-backup.json';
    await bankBackup.saveAs(bankBackupPath);
    const bankBackupJson = JSON.parse(await fs.readFile(bankBackupPath, 'utf8'));
    assert.equal(bankBackupJson.bankTransactions?.length, 3);
    assert.equal(bankBackupJson.invoices?.find(invoice => invoice.number === 'FA-TEST-001')?.status, 'Payée');
    await page.getByRole('button', { name: 'Bilan V5' }).click();
    await page.getByText('Bilan ArtisanIA V5').waitFor();
    await page.getByRole('button', { name: 'Audit' }).click();
    await page.getByText('Contrôle de cohérence').waitFor();
    const auditDownloadPromise = page.waitForEvent('download');
    await page.locator('[data-act="export-audit"]').click();
    const auditDownload = await auditDownloadPromise;
    assert.match(auditDownload.suggestedFilename(), /audit.*csv$/i);
    // Portable complete backup includes all localStorage namespaces and document/trash manifests.
    const fullBackupPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await fullBackupPage.goto('http://127.0.0.1:4173/#entreprise', { waitUntil: 'domcontentloaded' });
    await fullBackupPage.locator('[data-act="export-full-v1-v6"]').waitFor();
    await fullBackupPage.evaluate(() => localStorage.setItem('artisania.business.v2', JSON.stringify({
      version: 2, clients: [{ id: 'portable-client', name: 'Client de sauvegarde' }],
      prospects: [], jobs: [], tasks: [], suppliers: [], materials: [], events: [], notes: [],
      invoices: [], expenses: [], communications: [], communicationTemplates: [],
      bankTransactions: [], purchaseLists: [], purchaseOrders: []
    })));
    const beforeFullBackup = await fullBackupPage.evaluate(() => ({
      v1: localStorage.getItem('artisania.v1'),
      v2: localStorage.getItem('artisania.business.v2'),
      purchases: localStorage.getItem('artisania.purchases.v5.1'),
      communications: localStorage.getItem('artisania.communication.v5.2'),
      bank: localStorage.getItem('artisania.bank.v5.3'),
      contact: localStorage.getItem('artisania.contact-agent.v6')
    }));
    const fullBackupDownloadPromise = fullBackupPage.waitForEvent('download');
    await fullBackupPage.locator('[data-act="export-full-v1-v6"]').click();
    const fullBackupDownload = await fullBackupDownloadPromise;
    const fullBackupPath = '/tmp/artisania-full-v1-v6-backup.json';
    await fullBackupDownload.saveAs(fullBackupPath);
    const fullBackupJson = JSON.parse(await fs.readFile(fullBackupPath, 'utf8'));
    assert.equal(fullBackupJson.format, 'artisania-v1-v6-full-backup');
    assert.equal(fullBackupJson.version, 1);
    assert.ok(fullBackupJson.localStorage['artisania.v1']);
    assert.ok(fullBackupJson.localStorage['artisania.business.v2']);
    assert.ok(Array.isArray(fullBackupJson.documents));
    assert.ok(Array.isArray(fullBackupJson.documentsTrash));
    assert.ok(fullBackupJson.manifest.sources.some(source => source.key === 'artisania.business.v2'));
    const afterFullBackup = await fullBackupPage.evaluate(() => ({
      v1: localStorage.getItem('artisania.v1'),
      v2: localStorage.getItem('artisania.business.v2'),
      purchases: localStorage.getItem('artisania.purchases.v5.1'),
      communications: localStorage.getItem('artisania.communication.v5.2'),
      bank: localStorage.getItem('artisania.bank.v5.3'),
      contact: localStorage.getItem('artisania.contact-agent.v6')
    }));
    assert.deepEqual(afterFullBackup, beforeFullBackup, 'Full backup export must not alter any source storage.');
    await fullBackupPage.close();

    await page.getByRole('button', { name: 'Bilan V5' }).click();
    await page.locator('[data-go="buy"]').click();
    await page.getByText('Achats et besoins').waitFor();
    await page.getByRole('button', { name: 'Bilan V5' }).click();


    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mobile.goto('http://127.0.0.1:4173', { waitUntil: 'domcontentloaded' });
    await mobile.waitForSelector('#ai2-launch');
    await mobile.click('#ai2-launch');
    await mobile.locator('#ai2-root.open').waitFor();

    // Keep the widget browser test on its own page so its fields cannot collide with the app forms.
    const widgetPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await widgetPage.goto('http://127.0.0.1:4173', { waitUntil: 'domcontentloaded' });
    await widgetPage.evaluate(() => new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/widget/v1.js';
      script.dataset.widgetId = 'a'.repeat(64);
      script.dataset.apiBase = 'http://127.0.0.1:8787';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Widget script failed to load.'));
      document.body.appendChild(script);
    }));
    const widgetMounted = await widgetPage.evaluate(() => {
      const host = document.querySelector('[data-artisania-widget-root]');
      return Boolean(host && host.shadowRoot && host.shadowRoot.querySelector('.launcher'));
    });
    assert.equal(widgetMounted, true, 'Public contact widget should mount on the artisan website.');
    await widgetPage.evaluate(() => document.querySelector('[data-artisania-widget-root]').shadowRoot.querySelector('.launcher').click());
    const widgetOpened = await widgetPage.evaluate(() => !document.querySelector('[data-artisania-widget-root]').shadowRoot.querySelector('.panel').hidden);
    assert.equal(widgetOpened, true, 'Public contact widget should open its contact panel.');
    await widgetPage.evaluate(() => document.querySelector('[data-artisania-widget-root]').shadowRoot.querySelector('.close').click());
    await widgetPage.close();

    // V7 login, tenant onboarding shell and first cloud-backed client creation.
    const appV7Page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let signedIn = false;
    const cloudClients = [];
    await appV7Page.route("http://127.0.0.1:8787/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const respond = (status, data) => route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(data)
      });
      if (url.pathname === "/api/v1/me") {
        if (!signedIn) return respond(401, { error: "authentication_required" });
        return respond(200, { user: { id: "user-demo", name: "Test Artisan", email: "artisan@example.invalid" }, memberships: [] });
      }
      if (url.pathname === "/api/auth/sign-up/email" && request.method() === "POST") {
        return respond(503, { error: "signups_disabled" });
      }
      if (url.pathname === "/api/auth/sign-in/email" && request.method() === "POST") {
        signedIn = true;
        return respond(200, { token: "mock-session" });
      }
      if (url.pathname === "/api/auth/sign-out" && request.method() === "POST") {
        signedIn = false;
        return respond(200, { success: true });
      }
      if (url.pathname === "/api/v1/tenants") {
        return respond(200, { tenants: [{ id: "tenant-demo", name: "Atelier de test", role: "owner", plan: "free" }] });
      }
      if (url.pathname.endsWith("/clients") && request.method() === "GET") return respond(200, { clients: cloudClients });
      if (url.pathname.endsWith("/clients") && request.method() === "POST") {
        const input = request.postDataJSON();
        const client = { id: "client-" + (cloudClients.length + 1), ...input };
        cloudClients.push(client);
        return respond(201, { client });
      }
      if (url.pathname.endsWith("/prospects")) return respond(200, { prospects: [] });
      if (url.pathname.endsWith("/jobs")) return respond(200, { jobs: [] });
      if (url.pathname.endsWith("/inbound-requests")) return respond(200, { requests: [] });
      return respond(200, {});
    });
    await appV7Page.goto("http://127.0.0.1:4173/app-v7/", { waitUntil: "domcontentloaded" });
    await appV7Page.locator("#login-form").waitFor();
    assert.equal(await appV7Page.locator("#workspace-view").isVisible(), false);
    assert.equal(await appV7Page.locator("#local-signup-toggle").isVisible(), true);
    await appV7Page.locator("#local-signup-toggle").click();
    await appV7Page.locator('#local-signup-form [name="name"]').fill("Artisan de test");
    await appV7Page.locator('#local-signup-form [name="email"]').fill("new-artisan@example.invalid");
    await appV7Page.locator('#local-signup-form [name="password"]').fill("Test-password-2026!");
    await appV7Page.locator('#local-signup-form [name="password_confirm"]').fill("Different-password!");
    await appV7Page.locator('#local-signup-form button[type="submit"]').click();
    await appV7Page.getByText("Les deux mots de passe ne correspondent pas.").waitFor();
    await appV7Page.locator('#local-signup-form [name="password_confirm"]').fill("Test-password-2026!");
    await appV7Page.locator('#local-signup-form button[type="submit"]').click();
    await appV7Page.getByText("Les inscriptions sont fermées pendant cette phase de test.").waitFor();
    await appV7Page.locator('#login-form [name="email"]').fill("artisan@example.invalid");
    await appV7Page.locator('#login-form [name="password"]').fill("Test-password-2026!");
    await appV7Page.locator('#login-form button[type="submit"]').click();
    await appV7Page.locator("#workspace-view:not([hidden])").waitFor();
    assert.equal(await appV7Page.locator("#company-name").textContent(), "Atelier de test");
    await appV7Page.locator('[data-view="clients"]').click();
    await appV7Page.locator("#create-record-button").click();
    await appV7Page.locator('#dialog-fields [name="name"]').fill("Jean Martin");
    await appV7Page.locator('#dialog-fields [name="phone"]').fill("0612345678");
    await appV7Page.locator("#save-record-button").click();
    await appV7Page.getByText("Jean Martin", { exact: true }).waitFor();
    await appV7Page.locator("#logout-button").click();
    await appV7Page.locator("#login-view:not([hidden])").waitFor();
    await appV7Page.close();

    // Private platform console: server-provided role controls access and actions.
    const adminPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let adminSignedIn = false;
    const adminTenant = { id: "tenant-admin-demo", name: "Atelier démo", status: "active", member_count: 2, plan_key: "free", created_at: "2026-12-01T10:00:00.000Z" };
    await adminPage.route("http://127.0.0.1:8787/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const respond = (status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
      if (url.pathname === "/api/auth/sign-in/email" && request.method() === "POST") {
        adminSignedIn = true;
        return respond(200, { token: "admin-mock-session" });
      }
      if (url.pathname === "/api/auth/sign-out") {
        adminSignedIn = false;
        return respond(200, { success: true });
      }
      if (url.pathname === "/api/v1/platform/me") {
        return adminSignedIn
          ? respond(200, { user: { id: "platform-admin", email: "admin@example.invalid" }, role: "platform_admin" })
          : respond(401, { error: "authentication_required" });
      }
      if (url.pathname === "/api/v1/platform/overview") return respond(200, { overview: { tenants: 1, active_users: 2, inbound_requests: 4, active_subscriptions: 1 } });
      if (url.pathname === "/api/v1/platform/tenants") return respond(200, { tenants: [adminTenant] });
      if (url.pathname === "/api/v1/platform/audit-events") return respond(200, { events: [{ id: "audit-1", action: "tenant.created", entity_type: "tenant", entity_id: adminTenant.id, created_at: "2026-12-01T10:00:00.000Z" }] });
      if (url.pathname.endsWith("/status") && request.method() === "PATCH") {
        adminTenant.status = request.postDataJSON().status;
        return respond(200, { tenant: { id: adminTenant.id, status: adminTenant.status } });
      }
      return respond(404, { error: "not_found" });
    });
    await adminPage.goto("http://127.0.0.1:4173/admin-v7/", { waitUntil: "domcontentloaded" });
    await adminPage.locator('#admin-login-form [name="email"]').fill("admin@example.invalid");
    await adminPage.locator('#admin-login-form [name="password"]').fill("Test-password-2026!");
    await adminPage.locator('#admin-login-form button[type="submit"]').click();
    await adminPage.locator("#admin-dashboard:not([hidden])").waitFor();
    assert.equal(await adminPage.locator("#admin-stat-tenants").textContent(), "1");
    await adminPage.getByRole("button", { name: "Suspendre" }).waitFor();
    adminPage.once("dialog", dialog => dialog.accept());
    await adminPage.getByRole("button", { name: "Suspendre" }).click();
    await adminPage.getByRole("button", { name: "Réactiver" }).waitFor();
    await adminPage.close();

    const deniedAdminPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let ordinarySignedIn = false;
    await deniedAdminPage.route("http://127.0.0.1:8787/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const respond = (status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
      if (url.pathname === "/api/auth/sign-in/email") { ordinarySignedIn = true; return respond(200, {}); }
      if (url.pathname === "/api/v1/platform/me") return ordinarySignedIn
        ? respond(403, { error: "platform_access_required" })
        : respond(401, { error: "authentication_required" });
      if (url.pathname === "/api/auth/sign-out") return respond(200, { success: true });
      return respond(403, { error: "platform_access_required" });
    });
    await deniedAdminPage.goto("http://127.0.0.1:4173/admin-v7/", { waitUntil: "domcontentloaded" });
    await deniedAdminPage.locator('#admin-login-form [name="email"]').fill("artisan@example.invalid");
    await deniedAdminPage.locator('#admin-login-form [name="password"]').fill("Test-password-2026!");
    await deniedAdminPage.locator('#admin-login-form button[type="submit"]').click();
    await deniedAdminPage.locator("#admin-denied:not([hidden])").waitFor();
    await deniedAdminPage.close();

    console.log('Browser smoke test passed: core records, V5 supplier/material catalog, purchase order, receipt tracking, price comparison, CSV export, backup restore, V5.2 communication log/draft, V5.3 CSV bank import/manual reconciliation/backup, and mobile layout.');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
