const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {start,seed,rpc}=require('./helpers/calendar-postgres.cjs');
(async()=>{const db=await start();const c=db.client;try{
 await seed(c);await c.query("insert into operators(id,nome,cognome,email,roles) values('owner','Direzione','SIM','owner@example.test',array['owner']); create view operator_effective_roles as select id operator_id,nome,cognome,email,active,roles legacy_roles,'[]'::jsonb system_roles from operators; grant select on operator_effective_roles to service_role");
 await c.query(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20260912212042_calendar_activity_audit.sql'),'utf8'));
 await c.query(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20260912225335_calendar_audit_assignment_partial_unique.sql'),'utf8'));
 await c.query(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261207173110_calendar_pt_existing_appointment_ownership.sql'),'utf8'));
 const write=async(op,payload,actor='pt',role='pt',source='calendar')=>{await c.query('set role service_role');try{return (await c.query('select calendar_audit_write($1,$2,$3,$4,$5,$6) result',[actor,role,source,crypto.randomUUID(),op,JSON.stringify(payload)])).rows[0].result}finally{await c.query('reset role')}};
 const read=async actor=>{await c.query('set role service_role');try{return (await c.query("select calendar_audit_read($1,'{}') result",[actor])).rows[0].result}finally{await c.query('reset role')}};
 const row={id:'a',service_id:'pt11',client_ids:['test'],operator_id:'pt',date:'2026-09-15',start_time:'17:00:00',duration_min:60,buffer_min:10,status:'prenotato',notes:'PRIVATE_CLINICAL [CICLO-PACCHETTO 2026-09-15]'};
 process.env.PT_ACCESS_SECRET='SIM_RELEASE';process.env.SUPABASE_SERVICE_ROLE_KEY='SIM_SERVER';
 const signed=Buffer.from(JSON.stringify({operatorId:'pt',email:'pt@example.test',accessLevel:'pt',exp:Date.now()+60000})).toString('base64url');const access=signed+'.'+crypto.createHmac('sha256','SIM_RELEASE').update(signed).digest('base64url');
 const originalFetch=global.fetch;let created;
 try{global.fetch=async(url,options)=>{let value;if(url.includes('operator_effective_roles'))value=(await c.query("select * from operator_effective_roles where operator_id='pt'")).rows;else if(url.includes('/operators?'))value=[{id:'pt',portal_access_enabled:true,portal_access_version:0}];else{const b=JSON.parse(options.body);value=await write(b.p_operation,b.p_payload,b.p_actor_id,b.p_actor_role,b.p_source)}return{ok:true,text:async()=>JSON.stringify(value)}};
 const response=await require('../netlify/functions/calendar-activity').handler({httpMethod:'POST',body:JSON.stringify({calendarRevision:require('../netlify/functions/lib/calendar-write-revision.cjs'),accessToken:access,operation:'save',payload:{appointment:row,expected:null}})});assert.equal(response.statusCode,200,response.body);created=JSON.parse(response.body);
 }finally{global.fetch=originalFetch}
 let r=created;assert.equal((await read('owner'))[0].actor_email,'pt@example.test');assert.equal((await read('owner'))[0].action,'appointment_created');
 r=await write('save',{appointment:{...r.appointment,status:'fatto'},expected:r.appointment});assert.equal(r.clients[0].sessions_remaining,7);let logs=await read('owner');assert.ok(logs.some(l=>l.action==='marked_done'));assert.ok(logs.some(l=>l.entity_type==='clients'&&l.after_data.sessions_remaining===7));assert.ok(!JSON.stringify(logs).includes('PRIVATE_CLINICAL'));
 const done=r.appointment;r=await write('save',{appointment:{...done,date:'2026-09-17',start_time:'18:00:00'},expected:done});assert.ok((await read('owner')).some(l=>l.action==='appointment_moved'));
 r=await write('save',{appointment:{...r.appointment,status:'annullato'},expected:r.appointment});assert.equal(r.clients[0].sessions_remaining,8);logs=await read('owner');assert.ok(logs.some(l=>l.action==='done_reverted'));assert.ok(logs.some(l=>l.action==='appointment_cancelled'));
 const n=logs.length;
 await c.query("create function fail_audit() returns trigger language plpgsql as $$begin raise exception 'SIM_AUDIT_FAILURE';end$$;create trigger fail_audit before insert on calendar_audit_log for each row execute function fail_audit()");
 await assert.rejects(write('save',{appointment:{...r.appointment,status:'fatto'},expected:r.appointment}),/SIM_AUDIT_FAILURE/);assert.equal((await c.query("select status from appointments where id='a'")).rows[0].status,'annullato');assert.equal((await c.query("select sessions_remaining from clients where id='test'")).rows[0].sessions_remaining,8);assert.equal((await read('owner')).length,n);await c.query('drop trigger fail_audit on calendar_audit_log');
 const snap=await rpc(c,'calendar_planning_snapshot');await write('package',{revision:snap.revision,clientId:'test',rows:[{...row,id:'package'}]},'owner','owner','acquisition');assert.ok((await read('owner')).some(l=>l.action==='package_appointment_created'&&l.source==='acquisition'));
 const availabilityBefore=(await c.query('select * from operator_availability order by operator_id,day_key')).rows;
 await write('availability',{rows:[{operator_id:'pt',day_key:'tue',slots:['17:00-18:00']}]},null,'system','system');assert.equal((await read('owner'))[0].action,'availability_noop');assert.equal((await read('owner'))[0].actor_name,'Sistema');
 assert.deepEqual((await c.query('select * from operator_availability order by operator_id,day_key')).rows,availabilityBefore);
 await write('availability',{rows:[{operator_id:'pt',day_key:'tue',slots:['18:00-19:00']}]});assert.equal((await read('owner'))[0].action,'availability_changed');
 const changedLog=(await read('owner'))[0];assert.equal(changedLog.actor_operator_id,'pt');assert.equal(changedLog.actor_email,'pt@example.test');assert.equal(changedLog.source,'calendar');
 const availabilityAfter=(await c.query('select * from operator_availability order by operator_id,day_key')).rows;assert.equal(availabilityAfter.filter((r,i)=>JSON.stringify(r)!==JSON.stringify(availabilityBefore[i])).length,1);
 const logsBeforeNoop=(await read('owner')).length;await write('availability',{rows:[{operator_id:'pt',day_key:'tue',slots:[' 18:00-19:00 ','18:00-19:00']}]});assert.equal((await read('owner')).length,logsBeforeNoop);assert.deepEqual((await c.query('select * from operator_availability order by operator_id,day_key')).rows,availabilityAfter);
 const packageCount=(await read('owner')).length;const snapshot2=await rpc(c,'calendar_planning_snapshot');
 await assert.rejects(write('package',{revision:snapshot2.revision,clientId:'test',rows:[{...row,id:'duplicate',date:'2026-09-17',start_time:'18:00'},{...row,id:'duplicate',date:'2026-09-17',start_time:'18:00'}]},'owner','owner','acquisition'));
 assert.equal((await read('owner')).length,packageCount);assert.equal((await c.query("select count(*)::int n from appointments where id='duplicate'")).rows[0].n,0);
 await write('save',{appointment:{...r.appointment,status:'noshow'},expected:r.appointment});assert.ok((await read('owner')).some(l=>l.action==='marked_noshow'));
 await write('delete',{id:'a'});assert.ok((await read('owner')).some(l=>l.action==='appointment_deleted'));
 await c.query('set role service_role');const filtered=(await c.query("select calendar_audit_read('owner',$1) result",[JSON.stringify({source:'acquisition',client:'test',action:'package_appointment_created'})])).rows[0].result;await c.query('reset role');assert.equal(filtered.length,1);
 await assert.rejects(read('pt'),/Direction only/);await assert.rejects(write('save',{appointment:row},'pt2'),/another PT/);
 const unassigned=(await write('save',{appointment:{...row,id:'unassigned',operator_id:null,date:'2026-09-24'}},'owner','owner')).appointment;
 const colleague=(await write('save',{appointment:{...row,id:'colleague',operator_id:'pt2',date:'2026-09-25'}},'owner','owner')).appointment;
 for(const appointment of [unassigned,colleague]){
  await assert.rejects(write('save',{appointment:{...appointment,status:'fatto'},expected:appointment}),/another PT/);
  await assert.rejects(write('delete',{id:appointment.id}),/another PT/);
  const saved=(await c.query('select operator_id,status from appointments where id=$1',[appointment.id])).rows[0];
  assert.deepEqual(saved,{operator_id:appointment.operator_id,status:'prenotato'});
 }
 for(const role of ['anon','authenticated','service_role']){await c.query('set role '+role);for(const sql of ['delete from calendar_audit_log','update calendar_audit_log set action=\'fake\'','truncate calendar_audit_log'])await assert.rejects(c.query(sql));await c.query('reset role')}
 await c.query('set role anon');await assert.rejects(c.query("update operator_availability set slots='[]'"));await assert.rejects(c.query("update appointments set status='fatto'"));await c.query('reset role');
 await c.query('set role service_role');await assert.rejects(c.query("update appointments set status='fatto'"),/context required/);await c.query('reset role');
 console.log('PASS PostgreSQL audit: verified actor, atomic Fatto/balance/audit, rollback, move/cancel/package, system/noop, privacy, append-only and bypass rejection');
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});
