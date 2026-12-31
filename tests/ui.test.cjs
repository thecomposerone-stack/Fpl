// Browser test of the start page, account switching and the read-only elite preview.
// Uses the real app server and live FPL data.
const { chromium } = require('playwright');
const assert = require('assert');
const BASE = process.env.BASE_URL || 'http://localhost:3000';

const step = (name) => console.log(`::notice title=UI test::OK ${name}`);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 360, height: 780 }, locale: 'ar' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  const shot = (n) => page.screenshot({ path: `shots/${n}.png`, fullPage: true });
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const squad = () =>
    page.evaluate(() => {
      const w = JSON.parse(localStorage.getItem('fpl_edge_accounts_v2'));
      const a = w.accounts.find((x) => x.id === w.activeAccountId);
      return JSON.stringify([a.entryId, a.starterIds, a.benchIds, a.captainId]);
    });
  const nav = (label) => page.locator('nav button', { hasText: label }).click();

  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'دخول برقم الفريق' }).waitFor({ timeout: 120000 });
    assert.strictEqual(await page.locator('nav').count(), 0);
    await shot('1-start');
    step('app opens on the start page');

    await page.getByPlaceholder('Entry ID').fill('1');
    await page.getByRole('button', { name: 'دخول برقم الفريق' }).click();
    await page.locator('nav').waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    await shot('2-home');
    step(`signed in with team ID, home height ${await height()}px`);

    await page.reload();
    await page.locator('nav').waitFor({ timeout: 120000 });
    step('session is remembered after reopening');

    await nav('تشكيلتي');
    const before = await squad();
    await shot('3-team');
    await page.getByRole('button', { name: 'النخبة', exact: true }).click();
    await shot('4-elite');
    assert.strictEqual(await squad(), before);
    await nav('تشكيلتي');
    await page.getByRole('button', { name: 'النخبة', exact: true }).waitFor();
    assert.strictEqual(await page.getByText('تشكيلة النخبة (معاينة)').count(), 0);
    assert.strictEqual(await squad(), before);
    step('elite preview leaves my squad unchanged and tapping my team returns');

    await nav('التوقعات');
    await page.getByRole('button', { name: 'توقعات المباريات' }).waitFor();
    await page.waitForTimeout(3000);
    await shot('5-predictions');
    step('predictions page opens');

    await page.getByRole('button', { name: 'الإعدادات والحساب' }).click();
    await page.getByRole('button', { name: 'تبديل الحساب' }).click();
    await page.getByText('فرقك المحفوظة').waitFor();
    await shot('6-switch');
    await page.locator('button', { hasText: '#1' }).click();
    await page.locator('nav').waitFor();
    step('switch account returns to start page and saved team opens');

    assert.deepStrictEqual(errors, []);
    step('no page errors');
  } catch (err) {
    await shot('failure').catch(() => {});
    console.log(`::error title=UI test::${String(err.message).replace(/\n/g, ' ').slice(0, 800)} | page errors: ${errors.join(' ; ').slice(0, 300)}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
