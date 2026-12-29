const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { accessCode, verifyAccessToken } = require('../netlify/functions/lib/pt-auth');
const { handler } = require(process.env.PT_LAUNCHER_TEST_HANDLER || '../netlify/functions/pt-launcher-session');
const { handler: calendarActivity } = require('../netlify/functions/calendar-activity');

const root = path.resolve(__dirname, '..');
const launcherRoot = process.env.LAUNCHER_TEST_ROOT || path.resolve(root, '../../neacea-launcher');
const calendarAssetOrigin = process.env.CALENDAR_ASSET_ORIGIN;
const fetchAsset = globalThis.fetch;
const studio = 'https://studio.neacea.com';
const calendar = 'https://calendario.neacea.com';
const direction = 'https://cruscotto-pt.neacea.com';
const calendarFunctions = 'https://new-calendar-neacea.netlify.app';
const operator = { id: 'staff_test', email: 'test@example.test', nome: 'Profilo', cognome: 'Prova' };
const serviceKey = 'synthetic-launcher-service-key-for-browser-tests';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

test('the Launcher opens the Calendar with editable assigned sessions and the Studio agenda in read-only mode', async (t) => {
  const { default: studioSession } = await import(pathToFileURL(path.join(launcherRoot, 'netlify/functions/studio-session.mjs')));
  process.env.PT_ACCESS_SECRET = 'synthetic-key-for-browser-tests';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-directory-for-browser-tests';
  process.env.PT_LAUNCHER_SERVICE_KEY = serviceKey;
  globalThis.Netlify = { env: { get: () => serviceKey } };
  t.after(() => { delete globalThis.Netlify; });
  let role = 'owner';
  let enabled = true;
  let accessVersion = 1;
  let reviews=0;
  process.env.RENEWAL_APPROVER_ID=operator.id;
  process.env.CALENDAR_RENEWALS_V2='enabled';
  process.env.CALENDAR_RENEWALS_REVIEW='enabled';
  const liveUI = process.env.LAUNCHER_STATIC_ROOT;
  // Il backend locale del Launcher precede il catalogo dinamico.
  // Usiamo il catalogo della Dashboard solo per la lista di destinazioni.
  const catalog = liveUI && (await import(pathToFileURL(process.env.LAUNCHER_CATALOG))).catalog;
  const logout = liveUI ? 'Esci da Studio' : 'Esci dal Launcher';
  let loginCount = 0;
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Rome' }).format();
  const colleague = { id:'staff_colleague', nome:'Anna', cognome:'Studio' };
  const clients = [
    { id:'my-client', nome:'Cliente', cognome:'Assegnato', active:true, pt_assegnato:operator.id },
    { id:'private-client', nome:'Nome', cognome:'Riservato', active:true, pt_assegnato:colleague.id },
  ];
  const appointments = [
    { id:'my-appointment', client_ids:['my-client'], operator_id:operator.id, start_time:'10:00:00' },
    { id:'other-appointment', client_ids:['private-client'], operator_id:colleague.id, start_time:'11:00:00', notes:'Nota riservata' },
  ].map(row => ({date, service_id:'pt11', duration_min:60, status:'prenotato', ...row}));
  const code = accessCode(operator.email, operator.id);
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/pt-launcher-session')) {
      const body = JSON.parse(options.body);
      if (body.action === 'login') loginCount++;
      const result = await handler({ httpMethod: options.method, headers: options.headers, body: options.body });
      return new Response(result.body, { status: result.statusCode, headers: result.headers });
    }
    if (url.pathname.endsWith('/operator_effective_roles')) {
      return Response.json([{ ...operator, operator_id: operator.id, legacy_roles: role === 'owner' ? ['PT', 'Direzione'] : ['PT'] }]);
    }
    if(url.pathname.endsWith('/rpc/calendar_renewal_review')){
      assert.equal(options.method,'POST');
      assert.deepEqual(JSON.parse(options.body),{p_action:'cards',p_input:{actor:operator.id}});
      reviews++;
      return Response.json([]);
    }
    if(['clients','calendar_expected_renewal_clients','calendar_expected_renewals','rpc/calendar_reserved_review'].some(t=>url.pathname.endsWith('/'+t)))return Response.json([]);
    if(url.pathname.endsWith('/appointments')) return Response.json(appointments);
    assert.ok(url.pathname.endsWith('/operators'));
    return Response.json([{ id: operator.id, active: true, portal_access_enabled: enabled, portal_access_version: accessVersion }]);
  });

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const roots = new Map([[studio, liveUI || launcherRoot], [calendar, path.join(root, 'app/calendario-studio')], [direction, process.env.DIRECTION_TEST_ROOT || path.join(root, 'app/cruscotto-pt')]]);
  const errors = [];
  const bridgeRequests = [];
  async function context(options) {
    const ctx = await browser.newContext({ timezoneId:'Europe/Rome', serviceWorkers:'block', ...options });
    ctx.setDefaultTimeout(10000);
    ctx.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    await ctx.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const name = url.pathname;
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (url.origin === studio && name.endsWith('/studio-session')) {
        const headers = await request.allHeaders();
        if (request.method() === 'GET') bridgeRequests.push({ app: url.searchParams.get('app'), dest: request.isNavigationRequest() && request.frame().parentFrame() ? 'iframe' : 'other', hasCookie: Boolean(headers.cookie) });
        const response = await studioSession(new Request(url, {
          method: request.method(), headers, body: request.postData() ?? undefined,
        }));
        let body = await response.text();
        if (catalog && request.method()==='POST' && response.ok) {
          const data=JSON.parse(body);
          if(data.profile) body=JSON.stringify({...data,apps:catalog(data.profile.accessLevel)});
        }
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body });
      }
      if (name.endsWith('/calendar-runtime')) return route.fulfill({ json: { CALENDAR_FLEX_MODE: false } });
      if (['/calendar-activity', '/calendar-private-data', '/studio-calendar-activity', '/pt-access-email'].some(suffix => name.endsWith(suffix))) {
        const input = request.postDataJSON();
        if (name.endsWith('/calendar-activity') && ['session','expected_renewals'].includes(input.operation)) {
          const result = await calendarActivity({httpMethod:'POST', body:request.postData()});
          return route.fulfill({status:result.statusCode,headers:result.headers,body:result.body});
        }
        const claims = verifyAccessToken(input?.accessToken || input?.token);
        if (!claims || !enabled) return route.fulfill({ status: 401, headers: cors, json: { error: 'Sessione non valida' } });
        const actor = { ...operator, role: claims.accessLevel };
        if (name.endsWith('/pt-access-email')) {
          assert.equal(input.action, 'verify_token');
          return route.fulfill({ headers: cors, json: { success: true, operatorId: actor.id, email: actor.email } });
        }
        if (input.operation === 'session') return route.fulfill({ headers: cors, json: { actor } });
        if (input.operation === 'studio_agenda') {
          const result = await calendarActivity({httpMethod:'POST', body:request.postData()});
          return route.fulfill({status:result.statusCode, headers:result.headers, body:result.body});
        }
        const rows = {
          operators:[operator,colleague].map(row => ({ ...row, active:true, roles:['PT'] })),
          clients:claims.accessLevel === 'pt' ? clients.slice(0,1) : clients,
          appointments:claims.accessLevel === 'pt' ? appointments.filter(row => row.operator_id === actor.id) : appointments,
        }[input.table] || [];
        return route.fulfill({ headers: cors, json: rows });
      }
      if (name.startsWith('/.netlify/') || name.startsWith('/rest/') || url.origin === calendarFunctions) {
        return route.fulfill({ headers: cors, json: [] });
      }
      const site = roots.get(url.origin);
      if (!site) return route.fulfill({ body: '' });
      const file = path.join(site, name === '/' ? 'index.html' : name.slice(1));
      const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript' };
      try {
        if (url.origin === calendar && calendarAssetOrigin) {
          const asset = await fetchAsset(new URL(name + url.search, calendarAssetOrigin));
          assert.equal(asset.status, 200, name);
          return route.fulfill({contentType:types[path.extname(file)], body:Buffer.from(await asset.arrayBuffer())});
        }
        return await route.fulfill({ contentType: types[path.extname(file)], body: await readFile(file) });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return route.fulfill({ status: 404, body: '' });
      }
    });
    return ctx;
  }

  async function login(page, remember) {
    await page.goto(studio);
    await page.getByLabel('Email PT').fill(operator.email);
    await page.getByLabel(liveUI?'Codice PT del Calendario':'Codice Portale PT').fill(code);
    if (remember) await page.getByLabel('Ricorda questo dispositivo').check();
    await page.getByRole('button', { name: 'Accedi', exact: true }).click();
    await page.getByRole('button', { name: logout }).waitFor();
  }

  const first = await context();
  const desktop = await first.newPage();
  await login(desktop, true);
  const stored = await first.storageState();
  assert.equal(stored.cookies[0].httpOnly, true);
  assert.equal(stored.cookies[0].secure, true);
  assert.ok(stored.cookies[0].expires > Date.now() / 1000 + 13 * 86400);
  await first.close();

  const reopened = await context({ storageState: stored, viewport: { width: 390, height: 844 } });
  const launcher = await reopened.newPage();
  await launcher.goto(studio);
  await launcher.getByText(liveUI?'Profilo Prova · Direzione':'Profilo Prova · Calendario e Cruscotto PT').waitFor();
  assert.equal(await launcher.locator('.studio-access').evaluate(panel => panel.scrollWidth <= panel.clientWidth), true);
  const [ownerCalendar] = await Promise.all([launcher.waitForEvent('popup'), launcher.locator(liveUI?'a[href="https://calendario.neacea.com/#accesso-studio"]':'[data-studio-app="calendario"]').click()]);
  try {
    await ownerCalendar.getByRole('button', { name: 'Altro', exact: true }).click();
    await ownerCalendar.getByRole('button', { name: 'Registro attività' }).waitFor();
  } catch (error) {
    t.diagnostic(JSON.stringify({ bridgeRequests, errors, url: ownerCalendar.url(), view: await ownerCalendar.locator('#view-dashboard').innerText() }));
    throw error;
  }
  assert.equal(ownerCalendar.url(), `${calendar}/`);
  await ownerCalendar.getByText('Buongiorno, Profilo', { exact: true }).waitFor();
  const status = (page,operation) => page.evaluate(async operation=>{
    const accessToken=sessionStorage.getItem('neacea-calendar-audit-session');
    const r=await fetch('/.netlify/functions/calendar-activity',{method:'POST',body:JSON.stringify({accessToken,operation,payload:{action:'list'},calendarRevision:SupabaseSync.clientWriteRevision})});
    return [r.status,(await r.json()).actor?.role];
  },operation);
  assert.deepEqual(await status(ownerCalendar,'session'),[200,'owner']);
  assert.ok(bridgeRequests.some(r=>r.app==='calendario'&&r.hasCookie&&r.dest==='iframe'));
  const [ownerDirection] = await Promise.all([launcher.waitForEvent('popup'), launcher.locator(liveUI?'a[href="https://cruscotto-pt.neacea.com/#accesso-studio"]':'[data-studio-app="cruscotto"]').click()]);
  await ownerDirection.getByText('Direzione verificata · salvataggi abilitati').waitFor();
  await ownerDirection.locator('#syncStatus').filter({ hasText: /Aggiornato/ }).waitFor();
  assert.equal(ownerDirection.url(), `${direction}/`);
  assert.equal(loginCount, 1);
  assert.equal((await status(ownerCalendar,'expected_renewals'))[0],200);
  assert.ok(reviews>0);
  const allowedReads=reviews;
  accessVersion++;
  assert.equal((await status(ownerCalendar,'session'))[0],401);
  assert.equal((await status(ownerCalendar,'expected_renewals'))[0],401);
  await launcher.getByRole('button', { name: logout }).click();
  await launcher.getByLabel('Email PT').waitFor();
  assert.equal((await reopened.cookies(studio)).length, 0);
  await reopened.close();

  role = 'pt';
  operator.nome = 'Ugo';
  const trainerContext = await context();
  const trainer = await trainerContext.newPage();
  await login(trainer, false);
  assert.equal((await trainerContext.cookies(studio))[0].expires, -1);
  const [trainerCalendar] = await Promise.all([trainer.waitForEvent('popup'), trainer.locator(liveUI?'a[href="https://calendario.neacea.com/#accesso-studio"]':'[data-studio-app="calendario"]').click()]);
  await trainerCalendar.waitForFunction(() => document.querySelector('#portal-pt-badge')?.textContent.includes('Ugo'));
  assert.equal(trainerCalendar.url(), `${calendar}/?mode=pt`);
  assert.equal(await trainerCalendar.locator('[data-view="operators"]').isVisible(), false);
  await trainerCalendar.getByText('Buongiorno, Ugo', { exact: true }).waitFor();
  assert.deepEqual(await status(trainerCalendar,'session'),[200,'pt']);
  assert.equal((await status(trainerCalendar,'expected_renewals'))[0],403);
  assert.equal(reviews,allowedReads,'Nessuna lettura aggiuntiva con sessione revocata o PT');
  const dashboard = trainerCalendar.locator('#view-dashboard');
  const own = dashboard.locator('.appt-row.calendar-agenda-managed');
  const other = dashboard.locator('.appt-row.calendar-agenda-readonly');
  await other.getByText('Anna Studio', { exact:true }).waitFor();
  assert.equal(await other.getAttribute('onclick'), null);
  assert.equal(await own.getByText('Cliente Assegnato', { exact:true }).count(), 1);
  assert.doesNotMatch(await dashboard.innerText(), /Nome Riservato|Nota riservata/);
  await own.click();
  await trainerCalendar.getByRole('button', {name:'Modifica', exact:true}).waitFor();
  await trainerCalendar.evaluate(() => UI.closeModal());

  await trainerCalendar.setViewportSize({width:390,height:844});
  await trainerCalendar.getByRole('button',{name:'Giorno',exact:true}).click();
  const agendaList = trainerCalendar.locator('.calendar-day-agenda');
  await agendaList.locator('.calendar-agenda-readonly').getByText('Anna Studio').waitFor();
  assert.equal(await agendaList.locator('.calendar-agenda-readonly button, .calendar-agenda-readonly[data-day-appointment]').count(),0);
  assert.equal(await agendaList.locator('.calendar-agenda-managed[data-day-appointment] button.agenda-time').count(),1);
  await trainerCalendar.getByRole('button',{name:'Settimana',exact:true}).click();
  await trainerCalendar.locator('.week-event.calendar-agenda-readonly').getByText('Anna Studio').waitFor();
  await trainerCalendar.getByRole('button',{name:'Altro',exact:true}).click();
  await trainerCalendar.getByRole('button',{name:'Sale',exact:true}).click();
  await trainerCalendar.locator('.room-svc-tag.calendar-agenda-readonly[title="Anna Studio"]').first().waitFor();
  await trainerCalendar.setViewportSize({width:1280,height:720});
  await trainerCalendar.reload();
  await trainerCalendar.locator('#portal-pt-badge').filter({ hasText: /PT: Ugo/ }).waitFor();
  await trainerCalendar.getByText('Buongiorno, Ugo', { exact: true }).waitFor();
  appointments[0].operator_id = colleague.id;
  await trainerCalendar.evaluate(() => App.refreshFromSupabase({force:true}));
  await dashboard.locator('.appt-row.calendar-agenda-readonly').nth(1).waitFor();
  assert.equal(await dashboard.locator('.appt-row.calendar-agenda-managed').count(),0);
  assert.doesNotMatch(await dashboard.innerText(), /Cliente Assegnato/);
  const deniedDirection = await trainerContext.newPage();
  await deniedDirection.goto(`${direction}/#accesso-studio`);
  await deniedDirection.getByText(/Per salvare, accedi con il codice/).waitFor();
  assert.equal(await deniedDirection.evaluate(() => sessionStorage.getItem('neacea-studio-audit-session')), null);
  enabled = false;
  await trainer.reload();
  await trainer.getByLabel('Email PT').waitFor();
  assert.equal((await trainerContext.cookies(studio)).length, 0);
  assert.equal(loginCount, 2);
  assert.deepEqual(errors, []);
  t.diagnostic('Assets: ' + (calendarAssetOrigin || 'candidate'));
});
