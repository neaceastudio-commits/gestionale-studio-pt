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
    if (url.pathname.endsWith('/calendar-activity')) {
      const input = request.postDataJSON();
      if (input?.operation === 'session') return route.fulfill({ json: { actor } });
      if (input?.operation === 'fixed_schedule_variations') {
        return route.fulfill({ json: { variations: [{ date: '2026-12-08', time: '09:00', operatorId: 'pt',
          names: ['Atleta Esempio'], kind: 'moved', destination: { id: 'moved', date: '2026-12-07', time: '11:00', status: 'fatto' } }] } });
      }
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
  const warning = timeline.locator('.fixed-schedule-grid-row').filter({ hasText: 'Atleta Esempio' });
  await warning.waitFor();
  await warning.scrollIntoViewIfNeeded();
  // Spostamento tra due giorni diversi. Verifica direzione, data civile e stato,
  // oltre al collegamento della riga mobile alla seduta realmente spostata.
  const moved = warning.locator('.fixed-schedule-row');
  assert.equal(await moved.locator('strong').innerText(),'09:00 · Atleta Esempio');
  const change = await moved.locator('span').innerText();
  assert.match(change,/^Prima 08\/12\/2026 09:00 → Ora 07\/12\/2026 11:00 · svolta · Trainer Demo$/);
  assert.equal(await timeline.locator('.cal-event').count(), 1, 'a warning is not a booking');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await day.locator('.calendar-day-agenda').getByText('Cliente Demo', { exact: true }).isVisible());
  assert.ok(await day.locator('.calendar-day-agenda').getByText(/Atleta Esempio/).isVisible());
  assert.match(await day.locator('.calendar-day-agenda').innerText(), /09:00[^]*10:00/);
  const destination = day.locator('.calendar-day-agenda button[data-fixed-schedule-appointment="moved"]');
  assert.equal(await destination.getAttribute('data-fixed-schedule-date'),'2026-12-07');
  assert.equal(await destination.locator('span').innerText(),change);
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
