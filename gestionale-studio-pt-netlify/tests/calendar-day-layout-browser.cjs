const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require(require.resolve('playwright', {
  paths: [path.resolve(__dirname, '../tools/coaching-editor')],
}));

const releaseOrigin = process.env.CALENDAR_DAY_LAYOUT_ORIGIN;
if (releaseOrigin) {
  assert.match(releaseOrigin, /^https:\/\/(?:calendario\.neacea\.com|(?:[a-f0-9]{24}--)?new-calendar-neacea\.netlify\.app)$/);
}

test('the day timeline uses the wide column on desktop and can be toggled on mobile', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Europe/Rome' });
  page.setDefaultTimeout(7500);
  await page.clock.setFixedTime(new Date('2026-12-08T10:00:00+01:00'));

  const app = path.resolve(__dirname, '../app/calendario-studio');
  const actor = { id: 'owner', role: 'owner' };
  const tables = {
    clients: [{ id: 'client', nome: 'Cliente', cognome: 'Demo', active: true }],
    operators: [{ id: 'pt', nome: 'Trainer', cognome: 'Demo', active: true, roles: ['PT'] }],
    appointments: [{
      id: 'appointment', client_ids: ['client'], service_id: 'pt11', operator_id: 'pt',
      date: '2026-12-08', start_time: '10:00', duration: 60, status: 'prenotato',
    }],
  };

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/calendar-private-data')) {
      const input = request.postDataJSON();
      if (input.operation === 'session') return route.fulfill({ json: { success: true, actor } });
      assert.equal(input.method, 'GET');
      return route.fulfill({ json: tables[input.table] ?? [] });
    }
    if (url.pathname.endsWith('/calendar-activity') && request.postDataJSON()?.operation === 'session') {
      return route.fulfill({ json: { actor } });
    }
    if (url.pathname.endsWith('/calendar-runtime')) return route.fulfill({ json: { CALENDAR_FLEX_MODE: true } });
    if (url.origin !== 'https://calendar.test' || url.pathname.startsWith('/.netlify/')) return route.abort();
    if (releaseOrigin) {
      const assetUrl = new URL(url.pathname === '/' ? '/' : url.pathname + url.search, releaseOrigin);
      const response = await fetch(assetUrl, { signal: AbortSignal.timeout(15000), redirect: 'error' });
      assert.equal(response.status, 200, url.pathname);
      return route.fulfill({
        contentType: response.headers.get('content-type'),
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    return route.fulfill({ path: path.join(app, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)) });
  });

  await page.goto('https://calendar.test/?view=day&access=OWNER');
  const day = page.locator('#view-day');
  const timeline = day.locator('#calendarDayTimeline');
  const toggle = day.locator('.day-grid-toggle');
  const saturation = day.locator('.day-sidebar');
  await timeline.getByText('Cliente Demo', { exact: true }).waitFor({ state: 'attached' });

  assert.equal(await toggle.isVisible(), false, 'the mobile toggle must stay hidden on desktop');
  const gridBox = await timeline.boundingBox();
  const saturationBox = await saturation.boundingBox();
  assert.ok(gridBox && saturationBox, 'both desktop columns are visible');
  assert.ok(gridBox.width > saturationBox.width, 'the timeline occupies the wider column');
  assert.ok(gridBox.x + gridBox.width <= saturationBox.x && Math.abs(gridBox.y - saturationBox.y) < 1,
    'saturation sits beside the timeline, on its right');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await day.locator('.calendar-day-agenda').getByText('Cliente Demo', { exact: true }).isVisible());
  assert.equal(await toggle.textContent(), 'Griglia oraria');
  assert.ok(await toggle.isVisible());
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await timeline.isVisible(), false);

  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(await timeline.getByText('Cliente Demo', { exact: true }).isVisible());

  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await timeline.isVisible(), false);
  if (releaseOrigin) t.diagnostic('Assets: ' + releaseOrigin);
});
