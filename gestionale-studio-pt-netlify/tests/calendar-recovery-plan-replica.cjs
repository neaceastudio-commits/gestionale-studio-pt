'use strict';
// Campione del 29 dicembre. Eseguire con D sul candidato, W sulla replica privata.
// Prima cinque transazioni annullate, poi due prove concorrenti persistite solo nella replica.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {run} = require(process.cwd()+'/postgres.cjs');

run(async ({load, withDB, restart}) => {
  const committed=[];
  const links = load('calendar_expected_renewal_appointments');
  const plans = load('calendar_expected_renewals').filter(p => ['pending','confirmed'].includes(p.state));
  const owner = load('operator_effective_roles').find(x => x.active && x.legacy_roles.includes('Direzione'));
  assert.equal(plans.length, 24);
  await withDB('postgres', c => c.query('create database case301 template original'));
  await withDB('case301', async c => {
    await c.query(fs.readFileSync(process.env.D + '/supabase/migrations/20261229140000_calendar_renewal_review.sql','utf8'));
    const migration = dir => fs.readFileSync(process.env.D + '/supabase/'+dir+'/20261229160000_calendar_recovery_plan.sql','utf8');
    await c.query(migration('migrations'));
    await c.query(migration('rollback'));
    assert.equal((await c.query("select to_regprocedure('public.calendar_recovery_plan(text,text,jsonb,jsonb)') f")).rows[0].f, null);
    await c.query(migration('migrations'));
    for (const role of ['anon','authenticated']) {
      await c.query('set role '+role);
      await assert.rejects(c.query("select public.calendar_recovery_plan('owner','owner','{}',null)"),{code:'42501'});
      await c.query('reset role');
    }
    const all = async t => (await c.query('select to_jsonb(x) v from '+t+' x order by id')).rows.map(r => r.v);
    const before = await all('appointments');
    const clients = await all('clients');
    const failures = [],report=[];
    const originalProposals=await all('calendar_expected_renewals');
    const receiptCounts=async()=> (await c.query('select (select count(*) from calendar_sequence_events) shifts,(select count(*) from calendar_audit_log) logs,(select count(*) from rinnovi_v2.versamenti) payments')).rows[0];
    const counts=await receiptCounts();
    const checkReview=async id=>{
      await c.query('savepoint availability');
      try{
        await c.query('select calendar_review.inspect($1)',[id]);
        return 'ok';
      }catch(e){return e.message.slice(0,68)}
      finally{await c.query('rollback to availability;release savepoint availability')}
    };
    let tested = 0;
    const trainer=load('operator_effective_roles').find(x=>x.active && x.system_roles.includes('personal_trainer') && x.operator_id!==owner.operator_id);
    const ui=await require('./calendar-recovery-plan-browser.cjs')({c,owner:owner.operator_id,trainer:trainer.operator_id,all,withDB});
    try {
      for (const p of plans) {
        const next = before.filter(a => a.status === 'prenotato' && links.some(m => m.appointment_id === a.id && m.proposal_id === p.id));
        const current = before.filter(a => a.status === 'prenotato' && a.date >= '2026-12-29'
          && a.client_ids.includes(p.client_ids[0]) && ['pt11','pt12'].includes(a.service_id)
          && !links.some(m => m.appointment_id === a.id)).sort((a,b) => a.date.localeCompare(b.date));
        if (current.length < 2 || !next.length) continue;
        const source = current[0];
        tested++;
        await c.query('begin');
        try {
          const call = async (confirmation=null) => {
            await c.query('set local role service_role');
            const result = await c.query("select public.calendar_recovery_plan($1,'owner',$2,$3) r",
              [owner.operator_id, JSON.stringify(source), confirmation && JSON.stringify(confirmation)]);
            await c.query('reset role');
            return result.rows[0].r;
          };
          const beforeReview=await checkReview(p.id);
          const preview = await call();
          if(preview.moves.length)committed.push({source,preview});
          const unchanged=async()=>{
            assert.deepEqual(await all('appointments'),before);
            assert.deepEqual(await all('clients'),clients);
            assert.deepEqual(await all('calendar_expected_renewals'),originalProposals);
            assert.deepEqual(await receiptCounts(),counts);
          };
          await unchanged();
          assert.equal(preview.moves.length,[12,0,8,0,0][tested-1]);
          if(preview.moves.length){
            const reject=async(work,expected)=>{
              await c.query('savepoint negative');
              await assert.rejects(work,expected);
              await c.query('rollback to negative;release savepoint negative');
              await unchanged();
            };
            await reject(()=>call({...preview,moves:[]}),/Agenda cambiata/);
            await reject(async()=>{
              await c.query('update calendar_expected_renewals set version=version+1 where id=$1',[p.id]);
              await call(preview);
            },/Agenda cambiata/);
            await reject(async()=>{
              await c.query('set local role service_role');
              await c.query("select public.calendar_recovery_plan($1,'pt',$2,null)",[source.operator_id,source]);
            },/Direzione|PT/);
            await reject(async()=>{
              await c.query(`create function public.reject_late_test() returns trigger language plpgsql as $$
              begin if new.id like 'recovery_%' then raise exception 'TEST rollback recupero';end if;return new;end $$;
              create trigger test_late before insert on public.appointments for each row execute function public.reject_late_test()`);
              await call(preview);
            },/TEST rollback recupero/);
          }
          assert.deepEqual(await all('appointments'), before);
          assert.deepEqual(await all('clients'), clients);
          const recover = () => call(preview);
          const {recovery} = await ui.run(source,preview,tested,unchanged);
          const afterReview=await checkReview(p.id);
          assert.equal(beforeReview,'ok');
          assert.equal(afterReview,'ok','Il rinnovo deve restare riesaminabile dopo lo spostamento');
          const changed=(await all('calendar_expected_renewals')).find(r=>r.id===p.id);
          assert.equal(changed.state,p.state);
          assert.deepEqual(changed.plan.clients,p.plan.clients);
          assert.equal(changed.version,p.version+Number(preview.moves.length>0));
          assert.equal(changed.plan.startDate,preview.moves[0]?.date||p.plan.startDate);
          const recorded=await receiptCounts();
          assert.equal(recorded.payments,counts.payments);
          assert.equal(+recorded.shifts,+counts.shifts+Number(preview.moves.length>0));
          report.push({case:tested,original:source.date,originalTime:source.start_time,date:preview.date,time:preview.time,
            moves:preview.moves.map(({from,fromTime,date,time})=>({from,fromTime,date,time}))});
          console.log('Caso',tested,preview.date,preview.time,'traslate',preview.moves.length);
          assert.equal(recovery.date, preview.date);
          assert.equal(recovery.start_time, preview.time);
          const after = await all('appointments');
          const find = row => after.find(a => a.id === row.id);
          assert.equal(find(source).status, 'annullato');
          assert.equal(after.length, before.length + 1);
          assert.ok(recovery.date > current.at(-1).date);
          for (const a of current.slice(1)) assert.deepEqual(find(a), a);
          for (const a of next) {
            assert.ok(find(a).date > recovery.date);
            assert.equal(find(a).operator_id, a.operator_id);
            assert.equal(find(a).status, 'prenotato');
          }
          assert.deepEqual(await all('clients'), clients);
          assert.equal((await recover()).recovery.id, recovery.id);
          assert.deepEqual(await all('appointments'), after);
          assert.deepEqual(await receiptCounts(),recorded);
          if(!preview.moves.length)for(const a of next)assert.deepEqual(find(a),a);
          for(const a of before.filter(x=>x.id!==source.id&&!next.some(n=>n.id===x.id)))assert.deepEqual(find(a),a);
        } catch (e) {
          console.log('Errore caso',tested,e.code||e.name,e.stack.split('\n').filter(l=>l.includes('plan-')).map(l=>l.split('.cjs:').at(-1).slice(0,8)));
          failures.push({case:tested, service:source.service_id, bookings:next.length, code:e.code || 'error'});
        } finally {
          await c.query('rollback');
        }
        assert.deepEqual(await all('appointments'), before);
        assert.deepEqual(await all('clients'), clients);
      }
    }finally{await ui.close()}
    console.log('Recuperi verificati', tested, 'errori', failures);
    assert.equal(tested, 5);
    assert.deepEqual(failures, []);
    fs.writeFileSync(process.env.W+'/dates.json',JSON.stringify(report),{mode:0o600});
  });
  // Conferma definitiva solo nel database usa e getta. Una seconda connessione
  // ripete la stessa richiesta. Dopo il riavvio controlla tutte le date su disco.
  assert.equal(committed.length,2);
  for(const {source,preview} of committed){
    const confirm=()=>withDB('case301', async client=>{
      await client.query('set role service_role');
      return (await client.query("select public.calendar_recovery_plan($1,'owner',$2,$3) r",[owner.operator_id,source,preview])).rows[0].r;
    });
    const [a,b]=await Promise.all([confirm(),confirm()]);
    assert.equal(a.recovery.id,b.recovery.id);
  }
  restart();
  await withDB('case301', async client=>{
    for(const {source,preview} of committed){
      const ids=[source.id,...preview.moves.map(m=>m.id)];
      const {rows}=await client.query("select id,date::text d,start_time::text t,status from appointments where id=any($1) or id='recovery_'||md5($2)",[ids,source.id]);
      assert.equal(rows.length,ids.length+1);
      assert.equal(rows.find(r=>r.id===source.id).status,'annullato');
      const recovery=rows.find(r=>!ids.includes(r.id));
      for(const row of [...preview.moves,{...preview,id:recovery.id}]){
        const found=rows.find(r=>r.id===row.id);
        assert.deepEqual([found.d,found.t,found.status],[row.date,row.time,'prenotato']);
      }
    }
    await client.query(fs.readFileSync(process.env.D+'/supabase/rollback/20261229160000_calendar_recovery_plan.sql','utf8'));
    for(const {source} of committed){
      assert.equal((await client.query("select id from appointments where id='recovery_'||md5($1)",[source.id])).rowCount,1);
    }
    console.log('Due conferme concorrenti, riavvio e rientro tecnico OK');
  });
}).catch(e => {console.error('Verifica recuperi non superata',e.code||e.name,e.position||'',e.stack.split('\n').filter(l=>l.includes('plan-')).map(l=>l.split('.cjs:').at(-1).slice(0,8)));process.exitCode=1;});
