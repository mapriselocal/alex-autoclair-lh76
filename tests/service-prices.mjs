// Local review only. Block external requests; never send analytics or WhatsApp messages.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = process.env.TEST_SITE_URL || 'http://127.0.0.1:8765';
const paths = ['/', '/diagnostic-auto-le-havre/', '/inspection-auto-avant-achat-le-havre/',
  '/recherche-auto-sur-mesure-le-havre/', '/cles-auto-le-havre/'];
const tariff = /\b(?:prix|tarifs?|coûts?|prices?|цена|тариф)\b|\d+\s*(?:€|euros?\b)/iu;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await context.route('**/*', route =>
      route.request().url().startsWith(root + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    for (const [index, path] of paths.entries()) {
      const response = await page.goto(root + path);
      assert.equal(response.status(), 200, path);
      const banner = page.locator('[data-aac-reject]');
      if (await banner.isVisible()) await banner.click();
      const title = await page.title();
      const body = await page.locator('body').innerText();
      assert.ok(!tariff.test(body), `Visible tariff on ${path}`);
      const descriptions = await page.locator('meta[name="description"],meta[property="og:description"]').evaluateAll(
        nodes => nodes.map(n => n.getAttribute('content')));
      assert.ok(descriptions.every(t => !tariff.test(t)), `Tariff metadata: ${path}`);
      assert.ok(await page.locator('a[href^="https://wa.me"],a[href^="tel:"]').count() > 0, `Missing contact: ${path}`);
      // Load all lazy images before the full-page screenshot.
      await page.evaluate(async () => {
        for (const img of document.images) img.loading = 'eager';
        await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
      });
      const missing = await page.locator('img').evaluateAll(nodes =>
        nodes.filter(n => n.getBoundingClientRect().width > 0 && !n.naturalWidth).map(n => n.src));
      assert.deepEqual(missing, [], `Missing image: ${path}`);
      // Allow decoded images to be painted before capturing a full-page screenshot.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.waitForTimeout(500);
      const label = index ? path.replaceAll('/', '') : 'accueil';
      if (!index) await page.screenshot({path: `/tmp/review-${viewport.width}-accueil-viewport.png`,animations:'disabled'});
      await page.screenshot({path: `/tmp/review-${viewport.width}-${label}.png`,fullPage:true,animations:'disabled'});
      const layout = await page.evaluate(() => ({
        viewport: window.innerWidth, content: document.documentElement.scrollWidth
      }));
      assert.ok(layout.content <= layout.viewport, `Horizontal overflow on ${path}: ${layout.content} > ${layout.viewport}`);
      assert.equal(await page.locator('h1').count(), 1, `H1 count: ${path}`);
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://alexautoclair76.fr' + path);
      const schemas = await page.locator('script[type="application/ld+json"]').allTextContents();
      assert.ok(schemas.length > 0);
      for (const schema of schemas) JSON.parse(schema);
      if (index <= 2) {
        const text = await page.locator('main').innerText();
        for (const town of ['Montivilliers', 'Harfleur', 'Sainte-Adresse']) assert.ok(text.includes(town), `Missing town ${town} on ${path}`);
        assert.ok(text.includes('PDF'), `Missing PDF report on ${path}`);
      }
      console.log('PASS', viewport.width, path, title, 'layout:', JSON.stringify(layout));
      if (!index) {
        for (const lang of ['en', 'ru', 'fr']) {
          await page.locator(`[data-lang="${lang}"]`).click();
          assert.equal(await page.locator('html').getAttribute('lang'), lang);
          assert.ok(!tariff.test(await page.locator('body').innerText()), `Tariff in ${lang}`);
          assert.equal(await page.locator('.price-badge').count(), 0);
        }
        for (const servicePath of paths.slice(1)) {
          assert.equal(await page.locator(`a.service-card[href="${servicePath}"]`).count(), 1);
        }
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
