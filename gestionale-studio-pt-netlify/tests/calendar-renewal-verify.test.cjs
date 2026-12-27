const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {createService}=require('../netlify/functions/lib/expected-renewals');

function fixture(pair=false){
 const ids=pair?['a','b']:['a'], start='2098-11-01';
 const clients=ids.map((id,i)=>({id,active:true,pt_partner_id:ids[1-i],sessions_remaining:0,
  package_types:[pair?'PT 1:2':'PT 1:1'],
  notes:'[NEACEA-PACKAGE-LEDGER-V1]'+JSON.stringify({cycles:[{id,startDate:start}]})+'[/NEACEA-PACKAGE-LEDGER-V1]'}));
 const proposal={id:'p',version:2,state:'confirmed',client_ids:ids,plan:{serviceId:pair?'pt12':'pt11',
  startDate:'2099-01-01',slots:[{day:6,time:'10:00',duration:60,operatorId:'t'}],
  clients:ids.map(id=>({id,source:{id,start},sessions:2,amount:50}))}};
 const appointments=['2099-01-01','2099-01-03'].map(date=>({date,status:'prenotato',client_ids:ids,
  start_time:'10:00:00',duration_min:60,operator_id:'t',notes:'[RINNOVO-PREVISTO p]'}));
 const data={clients,appointments,calendar_expected_renewals:[proposal],
  calendar_expected_renewal_clients:ids.map(client_id=>({client_id,proposal_id:'p',source_key:client_id+'|'+start}))};
 const reads=[];
 const db=async(table,opts)=>{
  assert.ok(Object.hasOwn(data,table)&&!opts.method&&!opts.body);
  reads.push(table);
  return structuredClone(data[table]);
 };
 const service=createService({db,approverId:'owner'});
 const call=(overrides={})=>service.handle('owner',{action:'verify',id:'p',version:2,...overrides});
 return {call,data,proposal,reads,service};
}

for(const pair of [false,true])test('review only, flexible '+(pair?'pair':'single'),async()=>{
 const {data,call,reads}=fixture(pair);
 data.appointments.push({...data.appointments[0],status:'annullato',date:'2099-01-02'},
  {...data.appointments[0],notes:'[RINNOVO-PREVISTO q]',date:'2099-01-04'});
 const before=structuredClone(data);
 const [a,b]=await Promise.all([call(),call()]);
 assert.deepEqual(a,b);assert.equal(reads.length,8);
 assert.match(a.message,/collegate: 2/);assert.match(a.message,/Orari abituali/);
 const [warnings,bookings]=a.message.split('In agenda · ');
 assert.match(warnings,/Fuori schema: 01\/01\/2099 10:00/);assert.doesNotMatch(warnings,/0[234]\/01\/2099/);
 assert.match(bookings,/01\/01\/2099 10:00, 03\/01\/2099 10:00/);
 assert.doesNotMatch(a.message,/0[24]\/01\/2099/);assert.match(a.message,/Nessuna attivazione/);
 assert.deepEqual(data,before);
});

test('reject stale, pending and protected requests and repeated confirmation',async()=>{
 const {call,proposal}=fixture();
 await assert.rejects(call({version:1}),/cambiato/);
 await assert.rejects(call({action:'confirm'}),/già confermata/);
 proposal.state='pending';await assert.rejects(call(),/cambiato/);
 proposal.state='confirmed';proposal.plan.individual=true;await assert.rejects(call(),/separata/);
});

test('show previous cycle and missing reservations without generating dates',async()=>{
 const {data,call}=fixture();
 data.clients[0].sessions_remaining=1;
 data.appointments=[{...data.appointments[0],notes:'[CICLO-PACCHETTO-ID a]'}];
 const {message}=await call();
 assert.match(message,/saldo/);assert.match(message,/aperte/);assert.match(message,/Nessuna seduta valida/);
});

test('confirmed button dispatches verify once and never confirms',async()=>{
 const {service}=fixture(),actions=[],output={},button={dataset:{id:'p'},closest:()=>({querySelector:s=>s==='[data-review]'?output:null})};
 const dialog={querySelector:()=>({focus(){},addEventListener(){}})};
 const body={isConnected:true,parentElement:dialog,addEventListener(){},querySelector:()=>({}),querySelectorAll:s=>s==='[data-action]'?[button]:[]};
 const context={window:{},App:{guardStudioManagement:()=>true},UI:{openModal(){}},
  Services:{getClient:()=>({}),operatorFullName:()=>'PT demo',clientFullName:()=>'Demo'},State:{getAppointments:()=>[]},document:{getElementById:()=>body},
  Calendar:{render(){}},SupabaseSync:{pullAll(){}},CalendarAudit:{call:(_,input)=>{
   actions.push(input.action);return service.handle('owner',input);
  }}};
 vm.runInNewContext(fs.readFileSync(__dirname+'/../app/calendario-studio/js/expected-renewals.js','utf8'),context);
 await context.window.ExpectedRenewals.open();
 assert.match(body.innerHTML,/data-action="edit"/);
 button.dataset.action=body.innerHTML.match(/data-action="(verify)"/)[1];
 await Promise.all([button.onclick(),button.onclick()]);
 assert.deepEqual(actions,['list','verify']);assert.match(output.textContent,/Fuori schema/);
 assert.equal(button.disabled,false);
});

for(const pair of [false,true])test('confirmed '+(pair?'pair':'single')+' keeps every booking on price edit',async()=>{
 const {data,proposal}=fixture(pair);
 const db=async(t,o)=>t==='rpc/calendar_expected_renewal'?o.body:structuredClone(data[t]);
 const service=createService({db,approverId:'owner'});
 const clients=proposal.plan.clients.map(({id,sessions},i)=>({id,sessions,amount:250+i}));
 const result=await service.handle('owner',{action:'edit',id:'p',version:2,startDate:proposal.plan.startDate,clients});
 assert.equal(result.p_action,'edit');
 assert.equal(result.p_payload.keepDates,true);
 assert.equal(result.p_payload.version,2);
 assert.equal('appointments' in result.p_payload,false);
 assert.deepEqual(result.p_payload.plan.clients.map(c=>c.amount),clients.map(c=>c.amount));
});
for(const allowed of [false,true])test('individual reservation with no dates, designated approver '+allowed,async()=>{
 const {data,proposal}=fixture();
 data.appointments=[];proposal.state='pending';proposal.plan.individual=true;
 proposal.plan.clients[0].sessions=12;proposal.plan.clients[0].amount=240;
 let writes=0;
 const db=async(t,o)=>{if(t==='rpc/calendar_expected_renewal'){writes++;return o.body.p_payload}return structuredClone(data[t])};
 const service=createService({db,approverId:'owner'});
 const request={action:'edit',id:'p',version:2,startDate:proposal.plan.startDate,clients:[{id:'a',sessions:10,amount:250}]};
 if(!allowed){
  await assert.rejects(service.handle('other',request),/protetta/);
  assert.equal(writes,0);return;
 }
 const result=await service.handle('owner',request);
 assert.equal(writes,1);assert.equal(result.keepDates,true);assert.equal(result.termsOnly,true);
 assert.equal('appointments' in result,false);assert.equal(result.plan.individual,true);
 assert.deepEqual(result.plan.clients,[{...proposal.plan.clients[0],sessions:10,amount:250}]);
});
