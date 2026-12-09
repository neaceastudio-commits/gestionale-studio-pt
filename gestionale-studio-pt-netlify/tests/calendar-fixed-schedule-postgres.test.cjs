'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { PGlite } = require(require.resolve('@electric-sql/pglite', { paths: [path.join(__dirname, '../tools/coaching-editor')] }));

const migrations = path.join(__dirname, '../supabase/migrations');
const migration = fs.readdirSync(migrations).find(file => /_calendar_fixed_schedule_history\.sql$/.test(file));

test('only service role can read the restricted snapshot, and PTs get only their original slots', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema calendar_private;
    grant usage on schema calendar_private to service_role;
    create table public.calendar_audit_log(id bigint primary key, entity_id text, entity_type text,
      action text, before_data jsonb, actor_email text, after_data jsonb);
    revoke all on public.calendar_audit_log from public, anon, authenticated, service_role;
    create table public.operator_effective_roles(operator_id text, active boolean, system_roles text[], legacy_roles text[]);
    insert into public.operator_effective_roles values
      ('owner', true, array['direzione'], '{}'), ('pt', true, '{}', array['PT']),
      ('other', true, '{}', array['PT']), ('inactive', false, '{}', array['PT']);
    insert into public.calendar_audit_log values
      (1,'session-a','appointments','appointment_moved',
        '{"date":"2026-12-09","start_time":"09:00:00","service_id":"pt11","operator_id":"pt","client_ids":["a"],"status":"prenotato","unused":"private"}',
        'private@example.test','{"unneeded":"private"}'),
      (2,'session-b','appointments','appointment_moved',
        '{"date":"2026-12-09","start_time":"09:00:00","service_id":"pt12","operator_id":"other","client_ids":["b"]}', null, null),
      (3,'other-day','appointments','appointment_deleted',
        '{"date":"2026-12-10","service_id":"pt11","operator_id":"pt"}', null, null),
      (4,'other-service','appointments','appointment_moved',
        '{"date":"2026-12-09","service_id":"nutrition","operator_id":"pt"}', null, null);
  `);
  await db.exec(fs.readFileSync(path.join(migrations,migration),'utf8'));
  const input = `select * from public.calendar_fixed_schedule_history($1,$2,$3::date,$4::date)`;
  const call = (id, role, end='2026-12-09') => db.query(input,[id,role,'2026-12-09',end]);

  for (const role of ['anon','authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(call('owner','owner'), error=>error.code==='42501');
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  await assert.rejects(db.query('select * from public.calendar_audit_log'), error=>error.code==='42501');
  const director = await call('owner','owner');
  assert.deepEqual(director.rows.map(row=>row.entity_id),['session-b','session-a']);
  const trainer = await call('pt','pt');
  assert.deepEqual(trainer.rows.map(row=>row.entity_id),['session-a']);
  assert.deepEqual(Object.keys(trainer.rows[0].before_data).sort(),['client_ids','date','operator_id','service_id','start_time','status']);
  assert.equal((await call('pt','owner')).rows.length,0);
  assert.equal((await call('inactive','pt')).rows.length,0);
  assert.equal((await call('owner','owner','2026-12-16')).rows.length,0);
});
