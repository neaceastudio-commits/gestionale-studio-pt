const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { start } = require('./helpers/calendar-postgres.cjs');

async function fixture(pair = false) {
  process.env.EMBEDDED_POSTGRES_MODULE ||= require.resolve('embedded-postgres', {
    paths: [path.resolve(__dirname, '../tools/coaching-editor')],
  });
  const { client: db, close } = await start();
  try {
    await db.query(`
      alter table appointments alter column client_ids type jsonb using to_jsonb(client_ids);
      alter table clients alter column package_types type jsonb using to_jsonb(package_types);
      alter table clients add column giorni_settimana jsonb, add column stato_abbonamento text;
      insert into operators(id,nome,roles) values
        ('owner','Direzione',array['owner']),('pt','Precedente',array['PT']),('other','Nuovo',array['PT']),('sub','Sostituto',array['PT']);
      create view operator_effective_roles as
        select id operator_id,nome,cognome,email,active,roles legacy_roles,'[]'::jsonb system_roles from operators;
      grant select on operator_effective_roles to service_role;
      create table schede_allenamento (id text primary key, cliente_id text, data jsonb);
      create table carichi_allenamento (id text primary key, cliente_id text, data jsonb);
      create table pt_session_records (id text primary key, appointment_id text, cliente_id text, operator_id text);
      insert into schede_allenamento values ('plan','a','{"nome":"Scheda condivisa"}');
      insert into carichi_allenamento values ('load','a','{"carico":"25"}');
      insert into pt_session_records values ('registration','history','a','pt');
      grant select on pt_session_records to service_role;
    `);
    for (const id of pair ? ['a','b'] : ['a']) {
      const cycle = {version:1,cycles:[{id:'cycle-'+id,startDate:'2099-10-01',sessionsTotal:12,days:['Lunedì','Mercoledì','Giovedì'],operatorId:'pt'}]};
      await db.query(`insert into clients(id,nome,package_types,sessions_total,sessions_remaining,pt_assegnato,package_start,data_conferma,giorni_settimana,notes)
        values ($1,$1,$2,12,12,'pt','2099-10-01','2099-10-01','["Lunedì","Mercoledì","Giovedì"]',$3)`,
        [id, JSON.stringify([pair?'PT 1:2':'PT 1:1']), '[NEACEA-PACKAGE-LEDGER-V1]'+JSON.stringify(cycle)+'[/NEACEA-PACKAGE-LEDGER-V1]']);
    }
    const migrations = [
      '20260912212042_calendar_activity_audit.sql',
      '20260912225335_calendar_audit_assignment_partial_unique.sql',
      '20260913211931_calendar_flex_mode.sql',
      '20260921101845_calendar_early_package_session.sql',
      '20261004152442_calendar_pt_session_correction.sql',
      '20261009070726_calendar_pt_pair_rules.sql',
      '20261128103049_calendar_pt_client_transfer.sql',
    ];
    for (const file of migrations) await db.query(fs.readFileSync(path.join(__dirname,'../supabase/migrations',file),'utf8'));
  } catch (error) {
    await close();
    throw error;
  }
  const q = async (sql, args = []) => {
    await db.query('set role service_role');
    try { return await db.query(sql,args); } finally { await db.query('reset role'); }
  };
  const rpc = async (name,args) => (await q(
    `select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) result`,args
  )).rows[0].result;
  const all = async table => (await q(`select to_jsonb(t) row from ${table} t order by id`)).rows.map(r=>r.row);
  const write = (appointment, expected) => rpc('calendar_audit_write', ['owner','owner','calendar',randomUUID(),'save',
    JSON.stringify({appointment,...(expected?{expected}:{})})]);
  const [{ today, tomorrow }] = (await db.query(`select ((now() at time zone 'Europe/Rome')::date)::text today,
    ((now() at time zone 'Europe/Rome')::date + 1)::text tomorrow`)).rows;
  const transfer = (requestId, payload = {}, actor = 'owner') =>
    rpc('calendar_pt_client_transfer', [actor,requestId,JSON.stringify({
      action:'schedule',clientId:'a',previousTrainerId:'pt',trainerId:'other',effectiveDate:today,...payload,
    })]);
  const status = () => transfer(null, { action:'status' });
  const runCron = () => q('select calendar_process_pt_client_transfers()');
  const scheduleDue = id => db.query('update calendar_pt_client_transfers set effective_date = $2 where request_id = $1',[id,today]);
  const appointment = (id, time, extra = {}) => write({
    id, service_id:'pt11', client_ids:['a'], operator_id:'pt', date:'2099-11-02',
    start_time:time,duration_min:45,buffer_min:0,status:'prenotato',
    notes:'[CICLO-PACCHETTO-ID cycle-a] [CICLO-PACCHETTO 2099-10-01]',...extra,
  });
  const snapshot = async () => (await db.query(`select
    (select jsonb_agg(p) from schede_allenamento p) as plans,
    (select jsonb_agg(p) from carichi_allenamento p) as loads,
    (select jsonb_agg(p) from pt_session_records p) as history`)).rows[0];
  return { db,close,all,write,today,tomorrow,transfer,status,runCron,scheduleDue,appointment,snapshot };
}

test('scheduled handover changes owner at its effective date and keeps substitutes, records and balances', async () => {
  const f = await fixture();
  try {
    const before = await f.snapshot();
    const ownerBefore = (await f.all('clients'))[0];
    await f.appointment('moves','08:00');
    const toReassign = (await f.appointment('substitution','09:00')).appointment;
    await f.appointment('history','08:00',{date:'2099-10-29',status:'fatto'});
    await f.appointment('already-recorded','11:00');
    await f.db.query("insert into pt_session_records values ('partial','already-recorded','a','pt')");
    const recordsBefore = await f.snapshot();
    const id = randomUUID();
    const scheduled = await f.transfer(id,{effectiveDate:f.tomorrow});
    assert.equal(scheduled.status,'pending');
    assert.deepEqual(await f.transfer(id,{effectiveDate:f.tomorrow}),scheduled);
    await assert.rejects(f.transfer(randomUUID(),{effectiveDate:f.tomorrow}),/già presente/);
    await f.runCron();
    assert.equal((await f.all('clients'))[0].pt_assegnato,'pt');
    assert.equal((await f.all('appointments')).find(a=>a.id==='moves').operator_id,'pt');
    await f.write({...toReassign,operator_id:'sub'},toReassign);
    await f.scheduleDue(id);
    await f.runCron();
    await f.runCron();
    assert.deepEqual(await f.status(),{
      status:'applied',requestId:id,effectiveDate:f.today,trainerId:'other',moved:1,preserved:2,
    });
    assert.equal((await f.all('clients'))[0].pt_assegnato,'other');
    const appointmentOwners = Object.fromEntries((await f.all('appointments')).map(a=>[a.id,a.operator_id]));
    assert.deepEqual(appointmentOwners,{'already-recorded':'pt',history:'pt',moves:'other',substitution:'sub'});
    assert.deepEqual(await f.snapshot(),recordsBefore);
    assert.deepEqual(recordsBefore.plans,before.plans);
    assert.deepEqual(recordsBefore.loads,before.loads);
    const client = (await f.all('clients'))[0];
    const planFields = ({pt_assegnato,updated_at,sessions_remaining,...data}) => data;
    assert.deepEqual(planFields(client),planFields(ownerBefore));
    assert.equal(client.sessions_remaining, ownerBefore.sessions_remaining - 1, 'only the historical completed appointment consumes one session');
    assert.equal((await f.db.query("select trainer_id from trainer_client_assignments where client_id='a' and active")).rows[0].trainer_id,'other');
  } finally { await f.close(); }
});

test('collision rolls the whole transfer back, concurrent or stale ownership is rejected, and a substitute cannot schedule', async () => {
  const f = await fixture();
  try {
    await f.appointment('early','08:00');
    await f.appointment('late','10:00');
    await f.appointment('occupied','10:00',{operator_id:'other',service_id:'blocco',client_ids:[]});
    await assert.rejects(f.transfer(randomUUID(),{},'sub'),/riservato alla Direzione/);
    await assert.rejects(f.transfer(randomUUID(),{previousTrainerId:'sub'}),/referente sono cambiati/);
    const before = await f.all('appointments');
    await assert.rejects(f.transfer(randomUUID()),/già occupato/);
    assert.deepEqual(await f.all('appointments'),before,'earlier moves roll back with the failed appointment');
    assert.equal((await f.all('clients'))[0].pt_assegnato,'pt');
    const scheduled = await f.transfer(randomUUID(),{effectiveDate:f.tomorrow});
    await f.scheduleDue(scheduled.requestId);
    await f.runCron();
    const status = await f.status();
    assert.equal(status.status,'failed');
    assert.match(status.error,/già occupato/);
    assert.deepEqual(await f.all('appointments'),before);
    await f.db.query('set role anon');
    await assert.rejects(f.db.query("select calendar_pt_client_transfer('owner',null,'{}')"),/permission denied/);
    await f.db.query('reset role');
  } finally { await f.close(); }
});


test('a 1:2 keeps its assigned trainer and the other participant keeps the same referent', async () => {
  const f = await fixture(true);
  try {
    await f.appointment('source','08:00',{service_id:'pt12',client_ids:['a','b']});
    await f.appointment('tail','09:00',{service_id:'pt12',client_ids:['a','b']});
    const result = await f.transfer(randomUUID());
    assert.equal(result.status,'applied');
    assert.equal(result.moved,0);
    assert.equal(result.preserved,2);
    assert.equal((await f.all('appointments')).find(a=>a.id==='source').operator_id,'pt');
    assert.deepEqual((await f.all('clients')).map(c=>[c.id,c.pt_assegnato]),[['a','other'],['b','pt']]);
  } finally { await f.close(); }
});
