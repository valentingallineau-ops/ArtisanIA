const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.goto('http://127.0.0.1:4173', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#ai2-launch');
    await page.click('#ai2-launch');
    await page.waitForSelector('#aiv6-launch');
    await page.click('#aiv6-launch');
    await page.click('[data-act="new"]');
    await page.locator('[name="name"]').fill('Client V6 Test');
    await page.locator('[name="phone"]').fill('0612345678');
    await page.locator('[name="email"]').fill('v6-test@example.fr');
    await page.locator('[name="city"]').fill('Carcassonne');
    await page.locator('[name="message"]').fill('Fuite urgente sous un évier, besoin d’une intervention rapide.');
    await page.locator('#v6-form button[type="submit"]').click();
    await page.locator('[data-open]').filter({ hasText: 'Client V6 Test' }).waitFor();
    const data = await page.evaluate(() => ({
      requests: JSON.parse(localStorage.getItem('artisania.contact-agent.v6') || '{"requests":[]}').requests,
      crm: JSON.parse(localStorage.getItem('artisania.business.v2') || '{"prospects":[]}').prospects
    }));
    assert.equal(data.requests.length, 1);
    assert.equal(data.requests[0].priority, 'Urgente');
    assert.equal(data.crm.length, 1);
    assert.equal(data.crm[0].name, 'Client V6 Test');
    await page.locator('[data-act="follow"]').click();
    const tasks = await page.evaluate(() => JSON.parse(localStorage.getItem('artisania.business.v2')).tasks);
    assert.equal(tasks.length, 1);
    assert.match(tasks[0].title, /Rappeler Client V6 Test/);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
