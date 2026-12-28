'use strict';
// I011 PostgreSQL fixture. Run in the disposable lab after the retired pair
// is seeded and before the 77-reservation decision. No customer data.
const assert=require('node:assert/strict');
module.exports=async function previousCycles({db,seed,pid}){
 const {rows:[environment]}=await db.query("select current_user as usr,inet_server_addr() is null as local");
 assert.deepEqual(environment,{usr:'lab',local:true});
 const ids=[];
 for(let j=1;j<=2;j++){
  const id='00000000-2222-4333-8444-12345678901'+j;
  const source={cycleId:'archivio'+j,start:'2026-10-0'+j};
  const source_key=source.cycleId+'|'+source.start;
  await seed('calendar_expected_renewals',{id,state:'activated',client_ids:['a','z'],
    plan:{serviceId:'pt12',clients:[{id:'a',source},{id:'z',source}],startDate:'2026-11-0'+j}});
  await seed('calendar_expected_renewal_clients',{proposal_id:id,client_id:'a',source_key,retired_at:null});
  ids.push(id);
 }
 const prior=async()=> (await db.query(`select i011.prior_activated_renewal(l.proposal_id,$1,l.client_id,l.source_key) as completed
   from calendar_expected_renewal_clients l where l.proposal_id=any($2::uuid[]) order by l.proposal_id`,[pid,ids])).rows.map(r=>r.completed);
 assert.deepEqual(await prior(),[true,true]);
 await db.query('savepoint open_cycle');
 await db.query("update calendar_expected_renewals set state='pending' where id=$1",[ids[0]]);
 assert.deepEqual(await prior(),[false,true]);
 await db.query('rollback to open_cycle');
 await seed('appointments',{id:'ancora_prenotata',date:'2027-01-05',start_time:'14:00',client_ids:['a','z'],
  service_id:'pt12',operator_id:'trainer',status:'prenotato'});
 await seed('calendar_expected_renewal_appointments',{appointment_id:'ancora_prenotata',proposal_id:ids[1]});
 assert.deepEqual(await prior(),[true,false]);
 await db.query('rollback to open_cycle');
 assert.deepEqual(await prior(),[true,true]);
};
