'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { createHandler } = require('../netlify/functions/lib/studio-private-endpoint.cjs');
const { createHandler: createRegistryHandler } = require('../netlify/functions/calendar-consents.js');
const dependency = name => require(require.resolve(name, { paths: [path.join(__dirname, '../tools/coaching-editor')] }));
const { chromium } = dependency('playwright');
const { PGlite } = dependency('@electric-sql/pglite');

test('a consent survives retry and email failure, and reopens with the Calendar session', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated');
  await db.exec(await fs.readFile(path.join(__dirname, '../docs/supabase-consensi-cliente.sql'), 'utf8'));
  await db.exec(`
    create role service_role bypassrls;
    create table public.clients (id text primary key, nome text, cognome text, email text, active boolean, tipo_servizio text, package_types jsonb);
    grant select, update on public.clients to service_role;
    grant select on public.consensi_cliente to service_role;
    insert into public.clients values
      ('pt-cliente-demo', 'Cliente', 'Dimostrativo', 'cliente@example.test', true, 'PT 1:1', '[]'),
      ('pt-carta-demo', 'Firma', 'Cartacea', 'carta@example.test', true, 'PT 1:1', '[]');
  `);
  for (const migration of ['20261211174038_studio_pt_consent_registry.sql', '20261211174039_studio_pt_consent_insert_only.sql']) {
    await db.exec(await fs.readFile(path.join(__dirname, '../supabase/migrations', migration), 'utf8'));
  }
  const html = await fs.readFile(path.join(__dirname, '../app/consenso-cliente/index.html'), 'utf8');
  const calendar = path.join(__dirname, '../app/calendario-studio');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const writes = [];
  const notifications = [];
  const protectedReads = [];
  const authenticate = async token => ({
      'synthetic-owner-session': { id: 'manager-demo', role: 'owner' },
      'synthetic-pt-session': { id: 'pt-demo', role: 'pt' },
  })[token];
  const gateway = createHandler({
    authenticate,
    db: async (table, { query }) => {
      protectedReads.push(table);
      const id = new URLSearchParams(query).get('id')?.slice(3);
      if (table === 'consensi_cliente') {
        return (await db.query('select * from public.consensi_cliente where id = $1', [id])).rows;
      }
      if (table === 'clients') {
        return id === 'pt-cliente-demo' ? [{ id, nome: 'Cliente', cognome: 'Dimostrativo' }] : [];
      }
      assert.equal(table, 'acquisizioni');
      return [];
    },
  });
  let registryReads = 0;
  const registry = createRegistryHandler({
    authenticate,
    db: async (target, { body }) => {
      if (target === 'rpc/studio_pt_consent_registry') {
        registryReads++;
        return (await db.query('select public.studio_pt_consent_registry($1) as value', [body.p_view])).rows[0].value;
      }
      assert.equal(target, 'rpc/studio_record_pt_paper_consent');
      return (await db.query('select public.studio_record_pt_paper_consent($1,$2,$3,$4,$5) as value',
        [body.p_client, body.p_operator, body.p_request, body.p_expected, body.p_signed_on])).rows[0].value;
    },
  });

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === 'consent.test' && url.pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    if (url.pathname === '/rest/v1/consensi_cliente') {
      assert.equal(request.method(), 'POST');
      assert.equal(url.search, '');
      assert.equal(request.headers().prefer, 'return=minimal');
      const { id, cliente_id, email, data } = request.postDataJSON();
      writes.push(id);
      await db.exec('set role anon');
      try {
        await db.query(
          'insert into public.consensi_cliente (id, cliente_id, email, data) values ($1, $2, $3, $4)',
          [id, cliente_id, email, JSON.stringify(data)],
        );
      } catch (error) {
        assert.equal(error.code, '23505');
        return route.fulfill({ status: 409, headers: { 'Access-Control-Allow-Origin': '*' },
          json: { code: error.code, message: error.message } });
      } finally {
        await db.exec('reset role');
      }
      // The first write committed, but its response was lost on the way to the browser.
      if (writes.length === 1) return route.abort('failed');
      return route.fulfill({ status: 201, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    if (url.hostname === 'consent.test' && url.pathname === '/.netlify/functions/form-notify') {
      notifications.push(request.postDataJSON());
      return route.fulfill({ status: 502, json: { success: false, error: 'Notifica di test non disponibile' } });
    }
    if (['calendario.neacea.com', 'new-calendar-neacea.netlify.app'].includes(url.hostname)) {
      if (url.pathname === '/consenso/') {
        return route.fulfill({ contentType: 'text/html', body: await fs.readFile(path.join(calendar, 'consenso/index.html'), 'utf8') });
      }
      if (['/studio-session.js', '/studio-private-data.js'].includes(url.pathname)) {
        return route.fulfill({ contentType: 'application/javascript', body: await fs.readFile(path.join(calendar, url.pathname.slice(1)), 'utf8') });
      }
      if (url.pathname === '/.netlify/functions/calendar-private-data') {
        const result = await gateway({ httpMethod: request.method(), body: request.postData() });
        return route.fulfill({ status: result.statusCode, headers: result.headers, body: result.body });
      }
      if (url.pathname === '/.netlify/functions/calendar-consents') {
        const result = await registry({ httpMethod: request.method(), body: request.postData() });
        return route.fulfill({ status: result.statusCode, headers: result.headers, body: result.body });
      }
      if (['/consenso/registro.html', '/consenso/registro.js'].includes(url.pathname)) {
        return route.fulfill({
          contentType: url.pathname.endsWith('.html') ? 'text/html' : 'application/javascript',
          body: await fs.readFile(path.join(calendar, url.pathname.slice(1)), 'utf8'),
        });
      }
    }
    if (url.hostname === 'studio.neacea.com' && url.pathname === '/.netlify/functions/studio-session') {
      assert.equal(url.searchParams.get('app'), 'calendario');
      return route.fulfill({ contentType: 'text/html', body: `
        <script>parent.postMessage({type:'neacea-studio-session',token:'synthetic-owner-session',role:'owner'}, 'https://calendario.neacea.com')</script>
      ` });
    }
    return route.fulfill({ status: 204 });
  });

  await page.goto('https://consent.test/?cliente=pt-cliente-demo');
  for (const [field, value] of Object.entries({
    nome: 'Cliente', cognome: 'Dimostrativo', email: 'cliente@example.test', firma: 'Cliente Dimostrativo',
    tutoreNome: 'Tutore Dimostrativo', tutoreRapporto: 'Genitore', tutoreTelefono: '0000000000',
    firmaTutore: 'Tutore Dimostrativo',
  })) await page.fill('#' + field, value);
  for (const field of ['clienteMinorenne', 'c1', 'c2', 'c3', 'c4', 'cMinore']) await page.check('#' + field);
  await page.click('#submitBtn');
  await page.locator('#toast.error').waitFor();
  assert.equal(await page.locator('#doneBox').isVisible(), false);
  assert.equal(await page.locator('#firmaTutore').inputValue(), 'Tutore Dimostrativo');
  assert.equal(notifications.length, 0);

  const notified = page.waitForResponse(response => response.url().endsWith('/.netlify/functions/form-notify'));
  await page.click('#submitBtn');
  await notified;
  assert.deepEqual(writes, [writes[0], writes[0]]);
  await page.locator('#doneBox.show').waitFor();
  assert.equal(await page.locator('#consensoForm').isVisible(), false);
  assert.equal(notifications.length, 1);
  const printUrl = new URL(notifications[0].payload.print_url);
  assert.equal(printUrl.origin, 'https://calendario.neacea.com');
  assert.equal(printUrl.searchParams.get('consenso'), writes[0]);
  assert.equal(printUrl.hash, '#accesso-studio');

  const { rows } = await db.query('select id, cliente_id, data from public.consensi_cliente');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, writes[0]);
  assert.equal(rows[0].cliente_id, 'pt-cliente-demo');
  assert.equal(rows[0].data.firma, 'Cliente Dimostrativo');
  assert.equal(rows[0].data.firma_tutore, 'Tutore Dimostrativo');
  assert.equal(rows[0].data.consensi.minore, true);

  await page.goto('https://calendario.neacea.com/consenso/?consenso=' + writes[0]);
  await page.getByRole('dialog', { name: 'Accesso NEACEA' }).waitFor();
  assert.deepEqual(protectedReads, []);
  await page.evaluate(() => sessionStorage.setItem('neacea-calendar-audit-session', 'synthetic-pt-session'));
  await page.reload();
  await page.getByText('Il consenso archiviato è riservato alla Direzione.').waitFor();
  assert.deepEqual(protectedReads, []);

  await page.goto('https://new-calendar-neacea.netlify.app/consenso/?consenso=' + writes[0]);
  await page.locator('#doc').waitFor();
  assert.equal(new URL(page.url()).origin, printUrl.origin);
  assert.equal(new URL(page.url()).searchParams.get('consenso'), writes[0]);
  assert.equal(await page.locator('#print-button').isEnabled(), true);
  assert.equal(await page.locator('.signature .line').first().textContent(), 'Cliente Dimostrativo');
  assert.ok(protectedReads.includes('consensi_cliente'));
  assert.ok(protectedReads.includes('clients'));

  const registryUrl = 'https://calendario.neacea.com/consenso/registro.html';
  await page.goto(registryUrl);
  await page.getByText('Scegli quali consensi consultare.').waitFor();
  assert.equal(registryReads, 0);
  await page.selectOption('#view', 'online');
  await page.getByText('Cliente Dimostrativo', { exact: true }).waitFor();
  await page.selectOption('#view', 'pending');
  await page.getByText('Firma Cartacea', { exact: true }).waitFor();
  assert.equal(await page.getByText('Cliente Dimostrativo', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Registra firma su carta' }).click();
  await page.getByLabel('Data della firma su carta').fill('2026-06-11');
  await page.getByRole('button', { name: 'Conferma firma' }).click();
  await page.getByText(/Firma su carta registrata/).waitFor();
  assert.equal(await page.getByText('Firma Cartacea', { exact: true }).count(), 0);
  await page.reload();
  await page.getByText('Scegli quali consensi consultare.').waitFor();
  await page.selectOption('#view', 'paper');
  await page.getByText('Firma Cartacea', { exact: true }).waitFor();
  await page.evaluate(() => sessionStorage.setItem('neacea-calendar-audit-session', 'synthetic-pt-session'));
  await page.reload();
  await page.getByText('Registro consensi riservato alla Direzione.').waitFor();
  assert.equal(await page.locator('#filters').isVisible(), false);
});
