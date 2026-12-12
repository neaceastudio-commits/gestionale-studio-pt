'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const { createHandler } = require('../netlify/functions/lib/acquisition-interviews.cjs');
const root = path.resolve(__dirname, '..');
const editor = path.join(root, 'tools/acquisition-checks');
const { PGlite } = require(require.resolve('@electric-sql/pglite', { paths: [editor] }));
const { chromium } = require(require.resolve('playwright', { paths: [editor] }));
const summary = { servizio: 'PT 1:1', obiettivi: 'Riprendere ad allenarsi',
  disponibilita: 'Martedì e giovedì alle 18', prezzo: '240 € per 8 sedute', prossimoPasso: 'Richiamare lunedì' };

test('Acquisizione salva il primo contatto, riprende la trascrizione e riapre il colloquio archiviato', async () => {
  const pg = new PGlite();
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table acquisizioni (id text primary key, stato text, data jsonb, created_by_operator_id text, updated_at timestamptz not null default now());
  `);
  await pg.exec(fs.readFileSync(path.join(root, 'supabase/migrations/20261212165000_acquisition_interviews.sql'), 'utf8'));
  const sql = async (statement, args = []) => (await pg.query(statement, args)).rows;
  assert.deepEqual(await sql(`select has_table_privilege('anon','acquisition_interviews','SELECT') as anon,
    has_table_privilege('authenticated','acquisition_interviews','UPDATE') as authenticated,
    has_table_privilege('service_role','acquisition_interviews','INSERT') as server,
    relrowsecurity as rls from pg_class where oid = 'acquisition_interviews'::regclass`),
  [{ anon: false, authenticated: false, server: true, rls: true }]);

  const leadRows = (id = null) => sql(`select data || jsonb_build_object('id',id,'stato',stato,'updated_at',updated_at,
    'created_by_operator_id',created_by_operator_id) as row from acquisizioni where $1::text is null or id=$1`, [id]);
  const readLeadRows = async id => (await leadRows(id)).map(({ row }) => row);
  async function db(table, { query = '', method = 'GET', body } = {}) {
    const params = new URLSearchParams(query);
    const eq = name => params.get(name)?.slice(3);
    if (table === 'acquisizioni') {
      return (await readLeadRows(eq('id'))).filter(row => !eq('created_by_operator_id') || row.created_by_operator_id === eq('created_by_operator_id'));
    }
    if (table === 'rpc/studio_write_acquisition') {
      const updated = await sql(`update acquisizioni set stato=$1,updated_at=clock_timestamp()
        where id=$2 and updated_at=$3 returning id`, [body.p_payload.stato, body.p_id, body.p_expected_updated_at]);
      return updated.length ? readLeadRows(body.p_id) : [];
    }
    assert.equal(table, 'acquisition_interviews');
    if (method === 'GET') return sql('select * from acquisition_interviews where lead_id=$1', [eq('lead_id')]);
    if (method === 'POST') return sql(`insert into acquisition_interviews
      select * from jsonb_populate_record(null::acquisition_interviews,
        '{"parts":[],"summary":{},"partial":false}'::jsonb || $1::jsonb)
      on conflict do nothing returning *`, [JSON.stringify(body)]);
    assert.equal(method, 'PATCH');
    const keys = Object.keys(body).filter(key => key !== 'lead_id');
    return sql(`update acquisition_interviews set (${keys.join(',')}) =
      (select ${keys.join(',')} from jsonb_populate_record(null::acquisition_interviews,$1::jsonb))
      where lead_id=$2 and version=$3 returning *`, [JSON.stringify(body), eq('lead_id'), eq('version')]);
  }

  let providerCalls = 0;
  let providerFailure = true;
  const handler = createHandler({
    authenticate: async token => token === 'owner' ? { role: 'owner', id: 'owner' } :
      token === 'other' ? { role: 'pt', id: 'other' } : token === 'creator-pt' ? { role: 'pt', id: 'owner' } : null,
    db,
    recordingAvailable: () => true,
    transcribe: async audio => {
      assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
      providerCalls++;
      if (providerFailure) {
        providerFailure = false;
        throw Object.assign(new Error('Servizio temporaneamente non disponibile'), { status: 502 });
      }
      return 'Ha concordato 240 euro per otto sedute.';
    },
    suggest: async text => { assert.match(text, /240 euro/); return summary; },
  });
  const call = (accessToken, action, leadId, extra = {}) => handler({
    httpMethod: 'POST', body: JSON.stringify({ accessToken, action, leadId, ...extra }),
  });
  const files = new Set(['/index.html', '/studio-private-data.js', '/activation-calendar-integration.js',
    '/lead-interview-offline.js', '/lead-interview-audio.js', '/lead-interview.js']);
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    if (!files.has(pathname)) { response.writeHead(404).end(); return; }
    response.setHeader('content-type', pathname.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/javascript');
    fs.createReadStream(path.join(root, 'app/acquisizione', pathname.slice(1))).pipe(response);
  });
  let browser;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true,
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    const page = await browser.newPage({ viewport: { width: 430, height: 900 }, permissions: ['microphone'] });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/*', async route => {
      const request = route.request();
      const { pathname, searchParams, origin } = new URL(request.url());
      if (pathname.endsWith('/pt-access-email')) return route.fulfill({ json: { success: true, operatorId: 'owner',
        email: 'owner@example.test', accessLevel: 'owner' } });
      if (pathname.endsWith('/calendar-private-data')) {
        const { table, method, body, query } = request.postDataJSON();
        const params = new URLSearchParams(query);
        const id = params.get('id')?.slice(3);
        if (table === 'operators') return route.fulfill({ json: [] });
        assert.equal(table, 'acquisizioni');
        if (method === 'POST') await sql(`insert into acquisizioni(id,stato,data,created_by_operator_id) values($1,$2,$3,'owner')
          on conflict (id) do update set data=excluded.data, stato=excluded.stato`, [body.id, body.stato, JSON.stringify(body)]);
        if (method === 'PATCH') {
          const updated = await sql(`update acquisizioni set data=data || $1::jsonb, updated_at=clock_timestamp()
            where id=$2 and updated_at=$3 returning id`, [JSON.stringify(body), id, params.get('updated_at')?.slice(3)]);
          if (!updated.length) return route.fulfill({ json: [] });
        }
        return route.fulfill({ json: await readLeadRows(id ?? body?.id) });
      }
      if (searchParams.get('module') === 'lead-interview') {
        const result = await handler({ httpMethod: request.method(), body: request.postData() });
        return route.fulfill({ status: result.statusCode, contentType: 'application/json', body: result.body });
      }
      if (origin === base && files.has(pathname)) return route.continue();
      return route.fulfill({ status: 204 });
    });

    await page.goto(base + '/index.html?mode=owner&access=owner');
    await page.locator('#access-gate.hidden').waitFor({ state: 'attached' });
    await page.getByRole('button', { name: 'Nuovo lead' }).click();
    await page.locator('#f-nome').fill('Mario');
    await page.locator('#f-cognome').fill('Esempio');
    await page.locator('#f-telefono').fill('061234567');
    await page.getByRole('button', { name: 'Salva e apri colloquio' }).click();
    const modal = page.getByRole('dialog', { name: 'Colloquio' });
    await modal.getByRole('button', { name: 'Avvia registrazione' }).waitFor();
    assert.equal(await modal.getByRole('button', { name: 'Avvia registrazione' }).isEnabled(), false);
    const [lead] = await readLeadRows();
    assert.equal((await call('other', 'open', lead.id)).statusCode, 404);
    assert.equal((await call('creator-pt', 'open', lead.id)).statusCode, 200);
    assert.equal((await call('', 'open', lead.id)).statusCode, 401);
    assert.equal((await call('owner', 'start', lead.id, { recordingId: '1c72a81e-47f1-46c9-90c5-b1dd5224ca12' })).statusCode, 400);

    await modal.getByRole('checkbox').check();
    await modal.getByRole('button', { name: 'Avvia registrazione' }).click();
    await modal.getByText('Registrazione in corso…').or(modal.locator('#interview-message[data-error=true]')).waitFor();
    assert.equal(await modal.locator('#interview-message').innerText(), 'Registrazione in corso…');
    await page.waitForTimeout(650);
    await modal.getByRole('button', { name: 'Termina registrazione' }).click();
    await modal.getByText('Servizio temporaneamente non disponibile').waitFor();
    assert.equal(providerCalls, 1);
    await modal.getByRole('button', { name: 'Chiudi' }).click();
    await page.reload();
    await page.locator('.prospect-card').filter({ hasText: 'Mario Esempio' }).click();
    await page.locator('#btn-colloquio-scheda').click();
    await modal.getByRole('button', { name: 'Riprendi trascrizione' }).click();
    await modal.getByText('Controlla i campi proposti e salva il riepilogo.').waitFor();
    assert.equal(providerCalls, 2);
    assert.equal(await modal.getByLabel('Prezzo concordato').inputValue(), '240 € per 8 sedute');
    await modal.getByLabel('Disponibilità').fill('Giovedì alle 18');
    await modal.getByRole('button', { name: 'Salva riepilogo' }).click();
    await modal.getByText('Riepilogo salvato.').waitFor();

    const opened = JSON.parse((await call('owner', 'open', lead.id)).body).interview;
    const duplicate = await call('owner', 'part', lead.id, { number: 0, recordingId: opened.recordingId });
    assert.equal(duplicate.statusCode, 200);
    assert.equal(providerCalls, 2);
    const stale = await call('owner', 'save', lead.id, { version: opened.version - 1, summary });
    assert.equal(stale.statusCode, 409);

    await modal.getByRole('button', { name: 'Archivia senza avvio' }).click();
    await modal.waitFor({ state: 'hidden' });
    assert.equal((await readLeadRows(lead.id))[0].stato, 'Archiviato');
    assert.equal(await page.locator('#btn-anamnesi-scheda').isVisible(), false);
    await page.reload();
    await page.getByRole('button', { name: 'Non iniziati' }).click();
    await page.locator('.prospect-card').filter({ hasText: 'Mario Esempio' }).click();
    await page.locator('#btn-colloquio-scheda').click();
    await modal.getByRole('button', { name: 'Proponi riepilogo' }).waitFor();
    assert.equal(await modal.getByLabel('Disponibilità').inputValue(), 'Giovedì alle 18');
    await modal.getByRole('button', { name: 'Chiudi' }).click();
    await page.getByRole('button', { name: 'Riapri lead' }).click();
    await page.getByText('Lead riaperto', { exact: false }).waitFor();
    await page.locator('#btn-colloquio-scheda').click();
    await modal.getByRole('button', { name: 'Decide di iniziare' }).click();
    await page.locator('#btn-anamnesi-scheda').waitFor();
    assert.equal((await readLeadRows(lead.id))[0].stato, 'Pronto a iniziare');

    await page.getByRole('button', { name: 'Nuovo lead' }).click();
    await page.locator('#f-nome').fill('Lucia');
    await page.locator('#f-cognome').fill('Prova');
    await page.locator('#f-email').fill('lucia@example.test');
    await page.getByRole('button', { name: 'Salva e apri colloquio' }).click();
    await modal.getByLabel('Obiettivi').fill('Allenarsi con regolarità');
    await modal.getByRole('button', { name: 'Archivia senza avvio' }).click();
    await modal.waitFor({ state: 'hidden' });
    const manual = (await readLeadRows()).find(row => row.email === 'lucia@example.test');
    const manualData = JSON.parse((await call('owner', 'open', manual.id)).body).interview;
    assert.equal(manual.stato, 'Archiviato');
    assert.equal(manualData.recordingId, null);
    assert.equal(manualData.summary.obiettivi, 'Allenarsi con regolarità');
    assert.equal(providerCalls, 2);

    for (const [id, nome, servizi] of [['coach-only', 'Solo', 'Coaching online'], ['coach-mixed', 'Misto', 'PT,Coaching online']]) {
      await sql(`insert into acquisizioni(id,stato,data,created_by_operator_id) values($1,'Pronto a iniziare',$2,'owner')`,
        [id, JSON.stringify({ nome, cognome: 'Fixture', servizi, impressioni: 'Nota da conservare' })]);
    }
    await page.reload();
    await page.locator('#filter-coaching').click();
    await page.locator('.prospect-card').filter({ hasText: 'Solo Fixture' }).click();
    assert.equal(await page.locator('#btn-conferma-scheda').isVisible(), false);
    assert.equal(await page.locator('#btn-anamnesi-scheda').isVisible(), true);
    assert.equal(await page.getByRole('link', {name:'Apri Gestionale Coaching'}).getAttribute('href'),
      'https://coaching.neacea.com/gestionale/#dashboard');
    await page.getByRole('button', {name:'← Lista'}).click();
    await page.locator('#filter-pt').click();
    await page.locator('.prospect-card').filter({ hasText: 'Misto Fixture' }).locator('.card-name').click();
    await page.getByRole('button', {name:'Sposta in Coaching'}).click();
    await page.locator('#filter-coaching.active').waitFor();
    assert.equal((await readLeadRows('coach-mixed'))[0].impressioni, 'Nota da conservare\n[ACQUISIZIONE_SEZIONE] Coaching');

    await page.reload();
    await page.locator('#filter-coaching').click();
    await page.locator('.prospect-card').filter({ hasText: 'Misto Fixture' }).locator('.card-name').click();
    assert.equal(await page.locator('#btn-conferma-scheda').isVisible(), false);
    await page.getByRole('button', {name:'Riporta nella lista PT'}).click();
    await page.locator('#filter-pt.active').waitFor();
    const mixed = (await readLeadRows('coach-mixed'))[0];
    assert.equal(mixed.impressioni, 'Nota da conservare');
    assert.equal(mixed.servizi, 'PT,Coaching online');
    assert.equal(mixed.stato, 'Pronto a iniziare');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
    await pg.close();
  }
});

test('la rotta del colloquio verifica la versione corrente della sessione PT', async t => {
  const { createHmac } = require('node:crypto');
  const { handler: route } = require('../netlify/functions/acquisition-calendar-activity.js');
  const previous = { secret: process.env.PT_ACCESS_SECRET, key: process.env.SUPABASE_SECRET_KEY };
  process.env.PT_ACCESS_SECRET = 'acquisition-fixture-passthrough';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-only';
  t.after(() => {
    for (const [name, value] of Object.entries({ PT_ACCESS_SECRET: previous.secret, SUPABASE_SECRET_KEY: previous.key })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const calls = [];
  let active = true;
  t.mock.method(globalThis, 'fetch', async url => {
    const table = new URL(url).pathname.split('/').at(-1);
    calls.push(table);
    const results = {
      operator_effective_roles: [{ operator_id: 'pt', email: 'pt@example.test', legacy_roles: ['pt'] }],
      operators: [{ id: 'pt', portal_access_enabled: active, portal_access_version: 2 }],
      acquisizioni: [{ id: 'lead', created_by_operator_id: 'pt' }],
      acquisition_interviews: [],
    };
    assert.ok(Object.hasOwn(results, table), table);
    return new Response(JSON.stringify(results[table]));
  });
  const open = version => {
    const payload = Buffer.from(JSON.stringify({ operatorId: 'pt', email: 'pt@example.test', exp: Date.now() + 60000,
      accessVersion: version })).toString('base64url');
    const signature = createHmac('sha256', process.env.PT_ACCESS_SECRET).update(payload).digest('base64url');
    return route({ httpMethod: 'POST', queryStringParameters: { module: 'lead-interview' },
      body: JSON.stringify({ action: 'open', leadId: 'lead', accessToken: payload + '.' + signature }) });
  };
  assert.equal((await open(1)).statusCode, 401);
  assert.deepEqual(calls.splice(0), ['operator_effective_roles', 'operators']);
  assert.equal((await open(2)).statusCode, 200);
  assert.deepEqual(calls.splice(0), ['operator_effective_roles', 'operators', 'acquisizioni', 'acquisition_interviews']);
  active = false;
  assert.equal((await open(2)).statusCode, 401);
  assert.deepEqual(calls, ['operator_effective_roles', 'operators']);
});
