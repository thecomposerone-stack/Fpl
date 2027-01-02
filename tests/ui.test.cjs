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
  // viewport JPEGs: small enough to be read back from the run's notices
  const shot = (n) => page.screenshot({ path: `shots/${n}.jpg`, type: 'jpeg', quality: 40 });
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

    await page.getByPlaceholder('رقم الفريق').fill('1');
    await page.getByRole('button', { name: 'دخول برقم الفريق' }).click();
    await page.locator('nav').waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    await shot('2-home');
    step(`signed in with team ID, home height ${await height()}px`);

    await page.reload();
    await page.locator('nav').waitFor({ timeout: 120000 });
    step('session is remembered after reopening');

    await nav('فريقي');
    const before = await squad();
    await shot('3-team');
    await page.getByRole('button', { name: 'النخبة', exact: true }).click();
    await shot('4-elite');
    assert.strictEqual(await squad(), before);
    await nav('فريقي');
    assert.strictEqual(await page.getByText('تشكيلة النخبة (معاينة)').count(), 0);
    assert.strictEqual(await squad(), before);
    step('elite preview leaves my squad unchanged and tapping my team returns');

    await nav('الرئيسية');
    await page.getByRole('button', { name: /حسّن فريقي/ }).click();
    await page.getByRole('button', { name: 'اعتمد هذه التشكيلة' }).waitFor();
    assert.strictEqual(await squad(), before);
    step('improving shows a preview and changes nothing by itself');

    await nav('اللاعبون');
    await shot('5-players');
    await page.getByRole('tab', { name: 'الإصابات والغيابات' }).click();
    await page.waitForTimeout(3000);
    await shot('6-news');

    await nav('المباريات');
    await shot('7-matches');
    await page.getByRole('tab', { name: 'توقعات المباريات' }).click();
    await page.waitForTimeout(3000);
    await shot('8-forecast');
    await page.getByRole('tab', { name: 'النتائج المباشرة' }).click();
    await page.waitForTimeout(3000);
    step('players and matches tabs open');

    await nav('الرئيسية');
    await page.getByRole('button', { name: 'الإعدادات والحساب' }).click();
    await page.getByRole('tab', { name: 'نهاري' }).click();
    assert.strictEqual(await page.locator('html').getAttribute('data-theme'), 'light');
    await shot('9-settings-light');
    await page.getByRole('button', { name: 'إغلاق', exact: true }).click();
    await shot('10-home-light');
    await nav('فريقي');
    await shot('11-team-light');
    await page.getByRole('button', { name: 'الإعدادات والحساب' }).click();
    await page.getByRole('tab', { name: 'ليلي' }).click();
    await page.getByRole('button', { name: 'إغلاق', exact: true }).click();
    step('day and night themes switch');

    await page.getByRole('button', { name: 'الإعدادات والحساب' }).click();
    await page.getByRole('button', { name: 'تبديل الحساب' }).click();
    await page.getByText('فرقك المحفوظة').waitFor();
    await shot('12-switch');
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
