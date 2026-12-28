'use strict';
process.env.CALENDAR_RENEWALS_V2='enabled';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createService}=require('../netlify/functions/lib/expected-renewals');
function scenario({individual=false,stale=false}={}){
 const n=individual?77:8, start='2098-09-01', startDate='2099-01-05';
 const source={cycleId:individual?'old':'',start};
 const slot={day:new Date(startDate+'T12:00Z').getUTCDay(),time:'10:00',duration:60};
 const schedule={version:1,cycle:source,patterns:[{from:start,slots:[slot]}]};
 const tag=(kind,obj)=>'[NEACEA-'+kind+'-V1]'+JSON.stringify(obj)+'[/NEACEA-'+kind+'-V1]';
 const c={id:'a',active:true,pt_assegnato:'assigned',package_start:start,package_types:['PT 1:1'],
  sessions_total:individual?12:8,sessions_remaining:0,updated_at:'2098-12-01T10:00:00Z',
  notes:tag('SCHEDULE',schedule)+(individual?tag('PACKAGE-LEDGER',{cycles:[{id:'old',startDate:start,operatorId:'assigned',sessionDurationMin:60}]}):'')};
 const p={id:'11111111-2222-4333-8444-555555555555',state:individual?'confirmed':'pending',version:2,client_ids:['a'],plan:{
  ...(individual?{individual:true,fixedMinutes:60}:{}),serviceId:'pt11',startDate,
  clients:[{id:'a',source,cycleId:'new',amount:50,sessions:n}],
  slots:[{...slot,operatorId:stale?'previous':'assigned'}]}};
 const appointments=Array.from({length:n},(_,i)=>({id:'s'+i,date:new Date(Date.parse(startDate)+i*7*86400000).toISOString().slice(0,10),
  client_ids:['a'],operator_id:'assigned',service_id:'pt11',status:'prenotato',duration_min:60,start_time:'10:00:00',
  notes:'[RINNOVO-PREVISTO '+p.id+']'+(individual?'[RINNOVO-CONFERMATO '+p.id+']':'')+tag('PT-SESSION',{version:1,participants:{a:{cycleId:'new',start:startDate,status:'prenotato'}}})}));
 const data={clients:[c],appointments,calendar_expected_renewals:[p],calendar_expected_renewal_clients:[{client_id:'a',proposal_id:p.id,source_key:source.cycleId+'|'+start}]};
 const calls=[];
 const db=async(t,o)=>{
  if(t==='rpc/calendar_reserved_review')return [];
  if(t==='rpc/calendar_renewal_keep_bookings'){
   calls.push(o.body.p_payload);
   return {id:p.id,state:'activated'};
  }
  if(t==='rpc/calendar_pt_review_confirm'){
   const payload=o.body.p_payload;
   if(!payload.apply)return {ready:true};
   calls.push(payload);
   return {id:p.id,state:'activated'};
  }
  if(t==='rpc/neacea_revoca'){
   calls.push(o.body.passo);
   return {stato:'sospeso'};
  }
  assert.ok(Object.hasOwn(data,t)&&!o.method);
  return structuredClone(data[t]);
 };
 const service=createService({db,approverId:'owner'});
 return {calls,appointments,p,run:(action,extra={},actor='owner')=>service.handle(actor,{action,id:p.id,version:2,...extra})};
}

test('Storico 8/8: scelta esplicita, sedute e PT invariati, nessun incasso',async()=>{
 const {calls,run,appointments}=scenario({stale:true});
 const [card]=(await run('list')).proposals;
 assert.equal(card.booked,8);
 assert.ok(card.schedule?.independent && card.schedule.check);
 const input={scheduleCheck:card.schedule.check,reviewedHours:true,hours:{mode:'keep'}};
 await assert.rejects(run('confirm',{...input,hours:undefined}),/Scegli/);
 await assert.rejects(run('confirm',{...input,scheduleCheck:'obsoleto'}),/Rileggi/);
 await assert.rejects(run('confirm',input,'other'),/Direzione/);
 assert.equal(calls.length,0);
 await run('confirm',input);
 assert.equal(calls.length,1);
 const [payload]=calls;
 assert.deepEqual(payload.agenda,appointments.map(a=>[a.id,a.date,'10:00',60,'assigned','prenotato']));
 assert.equal(payload.clients[0].patch.sessions_remaining,8);
 assert.equal(payload.clients[0].patch.stato_pagamento,'Da pagare');
});
test('Una seduta discordante blocca la conferma dello storico',async()=>{
 const {run,appointments,calls}=scenario({stale:true});
 appointments[3].operator_id='other';
 const [card]=(await run('list')).proposals;
 assert.ok(card.schedule?.reason);
 await assert.rejects(run('confirm',{reviewedHours:true,hours:{mode:'keep'}}));
 assert.deepEqual(calls,[]);
});
test('77 individuali: accesso riservato e nessuna conferma o attivazione implicita',async()=>{
 const {calls,run}=scenario({individual:true});
 await assert.rejects(run('stato77',{},'other'),/Direzione/);
 await assert.rejects(run('confirm'),/già confermata/);
 await assert.rejects(run('decidi77',{lezioni:77}),/decisione/);
 await assert.rejects(run('activate'),/Verifica le sedute/);
 assert.deepEqual(calls,[]);
 assert.equal((await run('stato77')).stato,'sospeso');
 assert.deepEqual(calls,['stato']);
});
test('Decorrenza sovrapposta, solo la Direzione può accettare la prima data effettiva senza spostare sedute',async()=>{
 const {calls,appointments,p,run}=scenario({stale:true});
 const first=p.plan.startDate;
 p.plan.startDate='2098-12-29';
 for(const a of appointments)a.notes=a.notes.replace(first,p.plan.startDate);
 appointments.push({id:'last',client_ids:['a'],service_id:'pt11',date:p.plan.startDate,
   operator_id:'previous',status:'fatto',start_time:'10:00:00',duration_min:60,notes:''});
 const [card]=(await run('list')).proposals;
 assert.equal(card.schedule?.newStart,first);
 const input={reviewedHours:true,scheduleCheck:card.schedule.check,hours:{mode:'keep'},acceptStart:first};
 await assert.rejects(run('confirm',input,'other'),/Direzione/);
 await assert.rejects(run('confirm',{...input,acceptStart:undefined}));
 await assert.rejects(run('confirm',{...input,hours:{mode:'custom'}}));
 const last=appointments[7].date;
 appointments[7].date='2099-05-04';
 await assert.rejects(run('confirm',input));
 assert.equal(calls.length,0);
 appointments[7].date=last;
 await run('confirm',input);
 assert.equal(calls.length,1);
 assert.equal(calls[0].start,first);
 assert.equal(calls[0].keep,true);
 assert.deepEqual(calls[0].agenda.map(x=>x[0]),appointments.slice(0,8).map(x=>x.id));
 assert.equal(calls[0].original.startDate,'2098-12-29');
});
