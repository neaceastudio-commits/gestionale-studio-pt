'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { PGlite } = require(require.resolve('@electric-sql/pglite', { paths: [path.join(__dirname, '../tools/coaching-editor')] }));
const file = name => path.join(__dirname, '..', name);

test('public consent access is insert only while archived signatures and paper confirmations stay server-only', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.clients (id text primary key, nome text, cognome text, email text, active boolean, tipo_servizio text, package_types jsonb);
    grant select, update on public.clients to service_role;
    insert into public.clients values
      ('client-a','Ada','Demo','ada@example.test',true,'PT 1:1','["PT 1:1"]'),
      ('client-b','Bruno','Demo','bruno@example.test',true,'PT 1:2','["PT 1:2"]'),
      ('client-c','Ciro','Demo','ciro@example.test',true,'Nutrizione','["Nutrizione"]');
  `);
  await db.exec(await fs.readFile(file('docs/supabase-consensi-cliente.sql'), 'utf8'));
  await db.exec('grant select,insert,update,delete on public.consensi_cliente to anon,authenticated,service_role');
  await db.exec(`
    insert into public.consensi_cliente (id,email,data) values
    ('historical',' ADA@example.test ', '{"nome":"Ada","cognome":"Demo","firma":"Ada Demo"}'),
    ('uncertain','ada@example.test', '{"nome":"Ada","cognome":"Altro","firma":"Ada Altro"}');
  `);
  if (!process.env.PT_CONSENT_BASELINE) {
    for (const migration of ['20261211174038_studio_pt_consent_registry.sql', '20261211174039_studio_pt_consent_insert_only.sql']) {
      await db.exec(await fs.readFile(file('supabase/migrations/' + migration), 'utf8'));
    }
  }
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.consensi_cliente'), { code: '42501' });
  await assert.rejects(db.query("update public.consensi_cliente set email='bad@example.test'"), { code: '42501' });
  await assert.rejects(db.query("delete from public.consensi_cliente"), { code: '42501' });
  await assert.rejects(db.query("select public.studio_pt_consent_registry('online')"), { code: '42501' });
  const id = 'cons_1d3c3cf0-dee9-4aea-924d-75d772d91231';
  const form = JSON.stringify({ nome: 'Bruno', cognome: 'Demo', email: 'bruno@example.test', firma: 'Bruno Demo', minorenne: false, consensi: { salute: true, attivita: true, rischio: true, privacy: true }, source: 'consenso-cliente' });
  const insert = "insert into public.consensi_cliente (id,cliente_id,email,data) values ($1,$2,'bruno@example.test',$3)";
  await db.query(insert, [id, 'client-b', form]);
  await assert.rejects(db.query(insert, [id, 'client-b', form]), { code: '23505', constraint: 'consensi_cliente_pkey' });
  await assert.rejects(db.query(insert, ['historical', 'client-b', form]), { code: '42501' });
  await assert.rejects(db.query(insert, ['cons_2d3c3cf0-dee9-4aea-924d-75d772d91231', 'client-b', '{}']), { code: '42501' });
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.consensi_cliente'), { code: '42501' });
  await assert.rejects(db.query(insert, [id, 'client-b', form]), { code: '42501' });
  await db.exec('set role service_role');
  const load = async view => (await db.query('select public.studio_pt_consent_registry($1) as result', [view])).rows[0].result;
  assert.deepEqual((await load('online')).map(row => [row.client_id, row.online_id]), [['client-a', 'historical'], ['client-b', id]]);
  assert.deepEqual((await load('review')).map(row => row.online_id), ['uncertain']);
  const paperId = '20d5ec6e-098b-4a56-9fb0-f699e008c140';
  const cancelId = '55dcfe3b-1273-4f82-bdd7-cb8f057d8fb1';
  const record = (request, expected, signedOn) => db.query(
    "select public.studio_record_pt_paper_consent('client-a','owner-demo',$1,$2,$3) as result", [request, expected, signedOn],
  );
  assert.equal((await record(paperId, null, '2026-06-11')).rows[0].result, 'saved');
  assert.equal((await record(paperId, null, '2026-06-11')).rows[0].result, 'saved');
  assert.equal((await load('paper'))[0].paper_date, '2026-06-11');
  assert.equal((await record(cancelId, null, null)).rows[0].result, 'conflict');
  assert.equal((await record(cancelId, paperId, null)).rows[0].result, 'saved');
  assert.deepEqual(await load('paper'), []);
  assert.equal((await load('online'))[0].online_id, 'historical');
});
