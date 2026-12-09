const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHandler,mint,verify}=require('../netlify/functions/lib/consent-gateway.cjs');
const legacy=require('../netlify/functions/lib/legacy-client-access.cjs');
const endpoint=require('../netlify/functions/lib/studio-private-endpoint.cjs');
const KEY='synthetic-key-for-isolated-tests-only-003',NOW=Math.floor(Date.parse('2026-12-09T12:00:00Z')/1000);
const payload=()=>({nome:'Esempio',cognome:'Sintetico',email:'synthetic@example.test',telefono:'',nascita:'1990-01-01',minorenne:false,tutore:{},firma:'Esempio Sintetico',firma_tutore:'',data_consenso:'2026-12-09',consensi:{salute:true,attivita:true,rischio:true,privacy:true,minore:false,foto_tecniche:false,marketing:false},note:''});
const call=async(h,input)=>{const r=await h({httpMethod:'POST',body:JSON.stringify(input)});return {status:r.statusCode,...JSON.parse(r.body)}};
test('capability verification rejects tampering, expiry, wrong purpose and operator-token reuse',()=>{
 const t=mint(KEY,'client-a',NOW);assert.equal(verify(t,KEY,NOW).clientId,'client-a');
 for(const token of [t+'x',t.replace(/^./,t[0]==='a'?'b':'a'),t+'.extra'])assert.throws(()=>verify(token,KEY,NOW));
 assert.throws(()=>verify(t,KEY,NOW+3600));assert.throws(()=>verify(t,KEY,NOW-60));
 const {createHmac}=require('node:crypto'),body=Buffer.from(JSON.stringify({operatorId:'x',exp:NOW*1000+3600000})).toString('base64url');
 assert.throws(()=>verify(body+'.'+createHmac('sha256',KEY).update(body).digest('base64url'),KEY,NOW));
});
test('public start ignores caller association; only current owner may issue a linked invitation',async()=>{
 let queries=0;const h=createHandler({key:KEY,clock:()=>NOW,authenticate:async t=>t==='owner'?{role:'owner'}:{role:'pt'},db:async()=>{queries++;return [{id:'client-a'}]}});
 const start=await call(h,{action:'start',clientId:'client-victim',id:'existing'});assert.equal(verify(start.token,KEY,NOW).clientId,null);assert.equal(queries,0);
 assert.equal((await call(h,{action:'issue',clientId:'client-a',accessToken:'pt'})).status,403);
 const issued=await call(h,{action:'issue',clientId:'client-a',accessToken:'owner'});assert.equal(verify(issued.token,KEY,NOW).clientId,'client-a');
});
test('server validates minors and dates before DB access; optional fields and consents stay optional',async()=>{
 let writes=0;const h=createHandler({key:KEY,clock:()=>NOW,db:async()=>{writes++;return {created:true,notification:'pending'}}});const token=mint(KEY,null,NOW);
 for(const patch of [{minorenne:true},{nascita:'2015-01-01'},{data_consenso:'2026-99-99'},{data_consenso:'2026-02-31'},{consensi:{...payload().consensi,privacy:false}}])assert.equal((await call(h,{action:'submit',token,payload:{...payload(),...patch}})).status,400);
 assert.equal(writes,0);assert.equal((await call(h,{action:'submit',token,payload:payload()})).status,200);
 const p=payload();p.minorenne=true;p.nascita='2015-01-01';p.tutore={nome:'Tutore',rapporto:'Genitore',telefono:'000'};p.firma_tutore='Tutore';p.consensi.minore=true;assert.equal((await call(h,{action:'submit',token,payload:p})).status,200);
});
test('bound IDs and canonical server payload ignore browser identities and timestamps',async()=>{
 let args;const h=createHandler({key:KEY,clock:()=>NOW,db:async(t,o)=>{args=o.body;return {created:true,notification:'pending'}}});
 const r=await call(h,{action:'submit',token:mint(KEY,'client-a',NOW),payload:{...payload(),client_id:'victim',id:'overwrite',submitted_at:'forged'}});
 assert.equal(r.status,200);assert.equal(args.p_client_id,'client-a');assert.match(args.p_id,/^cons_[a-f0-9]{32}$/);assert.equal(args.p_payload.client_id,undefined);assert.equal(args.p_payload.submitted_at,undefined);assert(!JSON.stringify(r).includes('synthetic@example.test'));
});
test('no automatic retry after uncertain provider outcome; replay conflict is 409',async()=>{
 let state='pending',sent=0;const db=async(t,{body})=>{
  if(t.endsWith('studio_submit_consent'))return {created:false,notification:state};
  if(body.p_action==='claim'){if(state!=='pending')return false;state='sending';return true;}
  state=body.p_action;return true;
 };
 const h=createHandler({key:KEY,clock:()=>NOW,db,notificationsEnabled:true,notify:async()=>{sent++;throw Error('timeout')}}),input={action:'submit',token:mint(KEY,null,NOW),payload:payload()};
 assert.equal((await call(h,input)).notification,'uncertain');assert.equal((await call(h,input)).status,200);assert.equal(sent,1);
 const conflict=createHandler({key:KEY,clock:()=>NOW,db:async()=>{throw Error('NEACEA_CONSENT_REPLAY_CONFLICT')}});assert.equal((await call(conflict,input)).status,409);
});
test('legacy filters reject injection, duplicate IDs, foreign rows and malformed versions',()=>{
 const base={table:'carichi_allenamento',method:'POST',clientId:'client-a',body:{id:'r',cliente_id:'client-a',data:{}}};
 for(const patch of [{query:'?or=(id.eq.x)'},{query:'?id=eq.a&id=eq.b'},{body:{id:'r',cliente_id:'victim',data:{}}},{expected:{r:'bad'}},{operation:'replace_session',selector:{esercizio:{},data:'x',seduta:'1'}},{body:[base.body,base.body]}])assert.throws(()=>legacy.parse({...base,...patch}));
 assert.throws(()=>legacy.parse({...base,method:'DELETE'}));
});
test('endpoint binds current authenticated actor, never the caller; unauthenticated calls do not hit DB',async()=>{
 let args,queries=0;const h=endpoint.createHandler({authenticate:async token=>token==='ok'?{id:'pt-a',role:'pt'}:null,db:async(t,o)=>{queries++;args=o.body;return []}});
 const input={table:'dati_fisici',clientId:'client-a',actor:{id:'victim',role:'owner'},p_actor_id:'victim'};
 assert.equal((await call(h,input)).status,401);assert.equal(queries,0);
 assert.equal((await call(h,{...input,accessToken:'ok'})).status,200);assert.equal(args.p_actor_id,'pt-a');
 assert.equal((await legacy.handle({id:'s',role:'secretary'},input,()=>{}).catch(e=>e)).status,403);
});
module.exports={payload,KEY,NOW};
