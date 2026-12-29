'use strict';
const fs=require('node:fs'),A=require('node:assert/strict'),{chromium}=require('playwright');
const {api,hash,attend,proof,state}=require(process.cwd()+'/verifica-sql.cjs');
const {adapt}=require(process.cwd()+'/native.cjs');
const root=process.env.D,lib=root+'/netlify/functions/',ui=root+'/app/calendario-studio/';
const read=f=>fs.readFileSync(f,'utf8');
const readSQL=f=>read(root+'/supabase/'+f+'/20261229140000_calendar_renewal_review.sql');
const model=require(ui+'js/pt-session-model');
const size=xs=>xs.filter(Boolean).length;
async function run(ctx){
 const {load,withDB,restart}=ctx;
 const data=Object.fromEntries(Object.entries({clients:'clients',appointments:'appointments',proposals:'calendar_expected_renewals',links:'calendar_expected_renewal_appointments',members:'calendar_expected_renewal_clients',operators:'operator_effective_roles',watch:'i011.r27_watch',closed:'i011.closed_day',windows:'i011.closed_interval'}).map(([k,t])=>[k,load(t)]));
 data.holidays=['2026-12-25','2026-12-26','2027-01-01','2027-01-06'];
 const actor=data.operators.find(x=>x.active&&x.legacy_roles.includes('Direzione')).operator_id;
 const trainer=data.operators.find(x=>x.active&&x.system_roles.includes('personal_trainer')&&x.operator_id!==actor).operator_id;
 process.env.RENEWAL_APPROVER_ID=actor;
 const cases=data.proposals.filter(p=>['pending','confirmed'].includes(p.state));
 A.equal(cases.length,24);
 const baseline=await withDB('original',hash);
 await withDB('postgres',c=>c.query('create database case300 template original'));
 const local=fn=>withDB('case300',fn);
 const service=fn=>local(async c=>{await c.query('set role service_role');return fn(c)});
 await local(async c=>{
  const fingerprint=async()=> (await c.query("select md5(pg_get_functiondef('i011.r27_check(i011.r27_watch)'::regprocedure)) a,md5(pg_get_functiondef('rinnovi_v2.attiva_posti(text,uuid,integer)'::regprocedure)) b")).rows;
  const previous=await fingerprint();
  await c.query(readSQL('migrations'));
  A.notDeepEqual(await fingerprint(),previous);
  await c.query(readSQL('rollback'));
  A.deepEqual(await fingerprint(),previous);
  A.deepEqual(await hash(c),baseline);
  await c.query(readSQL('migrations'));
  await c.query(read(root+'/supabase/migrations/20261229160000_calendar_recovery_plan.sql'));
  console.log('Installazione, ripristino senza decisioni e reinstallazione con piano recuperi OK');
  for(const role of ['anon','authenticated']){
   await c.query('set role '+role);
   await A.rejects(c.query('select public.calendar_renewal_review(\'cards\',jsonb_build_object(\'actor\',$1::text))',[actor]),{code:'42501'});
   await c.query('reset role')
  }
 });
 const stamp=()=>local(async c=>[...await hash(c),...(await c.query("select md5(string_agg(to_jsonb(d)::text,'' order by pid)) h from calendar_review.approvals d")).rows]);
 const auth=require(lib+'lib/calendar-audit-auth');
 const access=await require(process.cwd()+'/prova-accesso.cjs')({local,service,lib,actor,trainer});
 const hooks=[];
 let interruption=false,restored=false;
 const directory=global.fetch;
 const db=auth.db;
 const transport=async (url,options)=>{
  const u=new URL(url);
  A.equal(u.origin,'https://replica.invalid');
  A.ok(u.pathname.startsWith('/rest/v1/'));
  const table=u.pathname.slice(9);
  if(['operators','operator_effective_roles'].includes(table))return directory(url,options);
  A.equal(options.headers.Authorization,'Bearer '+process.env.SUPABASE_SECRET_KEY);
  const post=table.startsWith('rpc/');
  A.equal(options.method,post?'POST':'GET');
  const body=post?JSON.parse(options.body):null;
  try{
   return Response.json(await service(async c=>{
    if(table==='rpc/calendar_renewal_review'){
     const b=body.p_input;
     A.equal(b.actor,actor);
     if(body.p_action==='review'){
      if(interruption&&b.op==='activate'){interruption=false;throw Error('Interruzione simulata dopo il salvataggio della presenza')}
      hooks.push(b.op)
     }
     return (await c.query('select public.calendar_renewal_review(p_action=>$1,p_input=>$2) v',[body.p_action,b])).rows[0].v
    }
    if(post)A.ok(['rpc/calendar_reserved_review','rpc/calendar_audit_write'].includes(table),table);
    return api(c,actor,[]).db(table,post?{method:'POST',body}:{query:u.search})
   }))
  }catch(e){
   if(e.code==='ERR_ASSERTION')throw e;
   return Response.json({message:e.message},{status:400})
  }
 };
 global.fetch=transport;
 data.review=await db('rpc/calendar_reserved_review',{method:'POST',body:{}});
 const endpoint=require(lib+'calendar-activity').handler;
 const revision=require(lib+'lib/calendar-write-revision.cjs');
 const post=payload=>endpoint({httpMethod:'POST',body:JSON.stringify(payload)});
 const action=(payload,token=access.owner,rev=revision)=>post({operation:'expected_renewals',accessToken:token,calendarRevision:rev,payload});
 await access.checks(post);
 const timer=await import(root+'/../.netlify/calendar-functions/'+'expected-renewals-scheduled.mjs');
 A.equal(timer.config.schedule,'*/10 * * * *');
 const tick=async label=>{
  const before=await stamp();
  const fire=Date.now(),next_run=new Date((Math.floor(fire/600000)+1)*600000).toISOString();
  const response=await timer.default(new Request('https://replica.invalid/',{method:'POST',body:JSON.stringify({next_run})}));
  console.log('Durata locale in ms',Date.now()-fire);
  const summary=await response.json();
  A.equal(summary.failures,0);A.equal(response.status,207);
  A.ok(summary.review>=1&&summary.reasons.conflitto_riserve>=1);
  A.deepEqual(await stamp(),before);
  console.log('Periodico',label,response.status,JSON.stringify(summary));return summary
 };
 const before=await stamp();
 const summary=await tick('iniziale');
 A.equal(summary.review,2);
 A.deepEqual(await tick('ripetuto'),summary);
 const fail=rows=>timer.inspect(async()=>({results:rows}));
 await A.rejects(fail([{id:'ok',reservation:'covered'},{clients:['a'],error:'guasto sconosciuto'}]),/RINNOVI_GUASTO/);
 await A.rejects(fail([{id:'x',reservation:'conflict'}]),/RINNOVI_ZERO_UTILI/);
 await A.rejects(timer.inspect(async()=>{throw Error()}),/RINNOVI_LETTURA/);
 const legacy=require(lib+'lib/periodico.cjs').conflict;
 const lookup=(c,prop=data.proposals,refs=data.members,rows=data.appointments)=>legacy(c,prop,refs,rows,'2026-12-29');
 const unusual=data.clients.filter(c=>lookup(c));A.equal(unusual.length,1);
 const [client]=unusual,hit=lookup(client),bad=cases.find(p=>p.id===hit.id);
 A.ok(bad);
 A.equal(lookup(client,[...data.proposals,bad]),undefined);
 A.equal(lookup(client,data.proposals,[]),undefined);
 A.equal(lookup({...client,notes:client.notes+client.notes}),undefined);
 A.equal(lookup({...client,package_start:null}),undefined);
 A.equal(lookup(client,data.proposals,data.members,[]),undefined);
 // Senza il secondo appuntamento il problema di identità non deve essere declassato.
 global.fetch=async(url,o)=>{
  const res=await transport(url,o);
  if(!new URL(url).pathname.endsWith('/appointments'))return res;
  const rows=await res.json();
  return Response.json(rows.filter(r=>!(r.client_ids.includes(client.id)&&r.date===hit.date&&r.start_time.startsWith(hit.time)&&!r.notes?.includes(bad.id))))
 };
 await A.rejects(timer.default(),/RINNOVI_GUASTO/);
 global.fetch=transport;
 const old={id:bad.id,version:bad.version,action:'previewReview'};
 A.equal((await action(old,'missing')).statusCode,401);
 A.equal((await action(old,access.pt)).statusCode,403);
 A.equal((await action(old,access.owner,'old')).statusCode,409);
 A.deepEqual(await stamp(),before);
 const browser=await chromium.launch();
 const out=[];
 try{
  const page=await browser.newPage({viewport:{width:360,height:800},serviceWorkers:'block'});
  page.setDefaultTimeout(7500);
  const errors=[],network=[],origin='https://calendario.invalid';
  page.on('pageerror',e=>errors.push(e.message));
  const names=Object.fromEntries(data.clients.map((c,i)=>[c.id,'Profilo '+(i+1)]));
  const trainers=Object.fromEntries(data.operators.map((c,i)=>[c.operator_id,'Trainer '+(i+1)]));
  const files=['js/calendar-audit.js','js/expected-renewals.js','css/base.css','css/layout.css','css/expected-renewals.css'];
  const button=read(ui+'index.html').match(/<button id="expected-renewals-button".*?<\/button>/)[0];
  const html='<meta charset=utf-8><meta name="viewport" content="width=device-width">'+files.slice(2).map(f=>'<link rel="stylesheet" href="/'+f+'">').join('')+button+'<div class="modal" id="host"></div>'+files.slice(0,2).map(f=>'<script src="/'+f+'"></script>').join('');
  let confirm;
  await page.addInitScript(({names,trainers,revision})=>{
   window.App={guardStudioManagement:()=>true};
   window.UI={openModal:html=>{const h=document.querySelector('#host');h.innerHTML=html;h.style.cssText='display:block;position:static;width:100%;max-width:100%;height:auto;overflow:auto;visibility:visible;opacity:1'},showToast:()=>{}};
   window.Services={getClient:id=>names[id]?{nome:names[id]}:null,clientFullName:id=>names[id],operatorFullName:id=>trainers[id]};
   window.Calendar={render:()=>{}};
   window.SupabaseSync={clientWriteRevision:revision,pullAll:async()=>{}}
  },{names,trainers,revision});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),path=url.pathname.slice(1);
   if(url.href==='https://neacea-portale-personal-trainer.netlify.app/.netlify/functions/pt-access-email')return access.portalRoute(route);
   if(url.origin!==origin){network.push(url.origin);return route.abort()}
   if(path==='')return route.fulfill({contentType:'text/html',body:html});
   if(files.includes(path))return route.fulfill({contentType:path.endsWith('js')?'application/javascript':'text/css',body:path==='css/base.css'?read(ui+path).replace(/^@import url\('https:\/\/fonts\.googleapis\.com\/[^']+'\);$/m,''):read(ui+path)});
   if(path!=='.netlify/functions/calendar-activity'){network.push(path);return route.abort()}
   const req=route.request().postDataJSON();
   if(req.payload.action==='confirmReview')confirm=req.payload;
   const res=await post(req);
   return route.fulfill({status:res.statusCode,contentType:'application/json',body:res.body})
  });
  const panel=page.locator('[data-reviews]');
  const start=async()=>{
   await page.goto(origin+'/');
   await page.locator('#expected-renewals-button').click();
   await panel.waitFor();A.equal(await panel.locator('article').count(),24)
  };
  await access.enter(page,origin);
  await start();
  A.ok((await page.locator('#host').innerText()).includes('Possibile doppione'));
  const current=p=>panel.locator('[data-proposal="'+p.id+'"]');
  const readState=p=>local(c=>state(c,p.id));
  const ordered=cases.map(p=>({p,s:adapt(p,data,'2026-12-29')})).sort((a,b)=>a.p.id.localeCompare(b.p.id));
  let cancelled=false;
  for(const [i,{p,s}] of ordered.entries()){
   const ref=p.id.slice(0,6),card=current(p),shot=await stamp(),prior=(s.previous||[]).map(x=>x.id);
   console.log('Schermata',i+1,ref);
   if(i===12)await page.setViewportSize({width:1440,height:950});
   const check=()=>local(c=>proof(c,p,prior));
   const initial=await check();
   const body={id:p.id,version:p.version};
   for(const actionName of ['confirm','activate']){
    const res=await action({...body,action:actionName});A.equal(res.statusCode,409);A.match(JSON.parse(res.body).error,/riesame della Direzione/)
   }
   if(s.archive||s.blocks?.length){
    if(s.archive){
     A.equal(await card.locator('button').count(),0);
     A.match(await card.innerText(),/Fuori ciclo/)
    }else{
     await card.locator('[data-preview]').click();
     await card.locator('[role=alert]').waitFor();
     A.match(await card.innerText(),/Identità storica non dimostrata|Presenze e saldo da verificare/);
     A.equal(await card.locator('form').count(),0)
    }
    for(const actionName of ['confirmReview','resumeReview'])A.equal((await action({...body,action:actionName})).statusCode,409);
    A.deepEqual(await stamp(),shot);
    out.push({ref,state:(await readState(p)).state,held:true});continue
   }
   await card.locator('[data-preview]').click();
   const form=card.locator('form');
   await form.waitFor();
   if(!cancelled){
    await form.getByText('Annulla').click();
    A.deepEqual(await stamp(),shot);
    await card.locator('[data-preview]').click();
    await form.waitFor();cancelled=true
   }
   if(!cancelled)throw Error('Annullamento non provato');
   if(i===2){
    const stale=await action({...body,action:'confirmReview',stamp:'vecchia',decision:{}});
    A.match(JSON.parse(stale.body).error,/Agenda cambiata/);
    A.deepEqual(await stamp(),shot)
   }
   const inputs=form.locator('input'),submit=form.locator('[type=submit]');
   A.ok(await submit.isDisabled());
   A.equal(await form.locator(':checked').count(),0);
   A.equal(await form.locator('[name=zero]').count(),Number(s.price===0));
   A.equal(await form.locator('[name^=vote]').count(),p.client_ids.length);
   A.equal(await form.locator('[name=missing]').count(),Number(s.n>initial.rows.length));
   for(const box of await inputs.all())await box.check();
   A.ok(await submit.isEnabled());
   await submit.click();
   await card.locator('[data-preview]').waitFor({state:'detached'});
   await panel.waitFor();
   A.ok(confirm?.id===p.id);
   A.equal((await action(confirm)).statusCode,409);
   A.equal((await readState(p)).state,prior.length?'confirmed':'activated');
   for(const [pos,id] of prior.entries()){
    const row=(await local(c=>c.query('select to_jsonb(t) v from appointments t where id=$1',[id]))).rows[0].v;
    A.equal(row.status,'prenotato');
    // La richiesta di salvataggio passa dal vero CalendarAudit.call e dall'endpoint.
    await attend(async (t,o)=>{
     A.equal(t,'rpc/calendar_audit_write');
     const recover=!restored&&pos===prior.length-1&&p.client_ids.length===1;
     interruption=recover;
     const saved=await page.evaluate(payload=>CalendarAudit.call('save',payload),o.body.p_payload);
     A.ok(!saved.error,saved.error);
     if(recover){
      A.equal(saved.renewalState,'review');A.ok(saved.warnings?.length);
      A.equal((await readState(p)).state,'confirmed');
      const readPresence=async()=>local(async c=>(await c.query('select to_jsonb(t) v from appointments t where id=$1',[id])).rows[0].v);
      const held=await readPresence();A.equal(held.status,'fatto');
      await start();
      await card.locator('[data-preview]').click();
      await card.getByText('Attiva senza incasso',{exact:true}).click();
      await card.locator('[data-preview]').waitFor({state:'detached'});
      await panel.waitFor();
      A.equal((await readState(p)).state,'activated');
      A.deepEqual(await readPresence(),held);
      A.equal((await action({action:'resumeReview',id:p.id,version:p.version})).statusCode,409);
      restored=true;console.log('Ripresa verificata senza ripetere la presenza');
     }else A.equal(saved.renewalState,pos===prior.length-1?'activated':'confirmed');
     if(saved.renewalState==='activated'){
      A.equal(saved.renewal_appointments.length,initial.rows.length);
      for(const z of p.plan.clients)A.equal(saved.clients.find(c=>c.id===z.id).sessions_remaining,z.sessions)
     }
     return saved
    },{afterLesson:async(_,saved)=>saved},actor,row)
   }
   const end=await readState(p),final=await check();
   A.equal(end.state,'activated');A.equal(end.plan.startDate,confirm.decision.start);
   A.deepEqual(final.outside,initial.outside);A.deepEqual(final.slots,initial.slots);
   A.equal(final.money,0);
   for(const z of p.plan.clients){
    const c=final.clients.find(x=>x.id===z.id);
    A.equal(c.sessions_remaining,z.sessions);A.equal(Number(c.importo),z.amount);
    A.ok(final.rows.every(a=>model.cycle(a,c.id)?.cycleId===z.cycleId))
   }
   out.push({ref,state:end.state,booked:final.rows.length,start:end.plan.startDate,lessons:prior.length});
  }
  await start();
  A.equal(await panel.locator('[data-state=activated]').count(),13);
  A.equal(restored,true);
  A.deepEqual(errors,[]);A.deepEqual(network,[]);
 }finally{await browser.close()}
 const sum=k=>out.reduce((s,r)=>s+(r[k]||0),0);
 A.equal(size(out.map(r=>r.held)),11);A.equal(sum('booked'),103);
 A.equal(hooks.filter(o=>o==='activate').length,12);
 const final=await tick('dopo le attivazioni');
 A.equal(final.reasons.conflitto_riserve,2);
 A.equal(final.reasons.orari_12,3);
 A.equal(final.review,5);
 const stable=await stamp();restart();A.deepEqual(await stamp(),stable);
 A.deepEqual(await tick('dopo il riavvio'),final);
 A.deepEqual(await withDB('original',hash),baseline);
 console.log('Interfaccia OK',out.length,'pratiche',sum('booked'),'riserve',sum('lessons'),'presenze');
 fs.writeFileSync(process.env.W+'/integrati.json',JSON.stringify(out),{mode:0o600})
 await local(async c=>{
  await A.rejects(c.query(readSQL('rollback')),/Decisioni già registrate/);
  await c.query('rollback')
 });
 A.deepEqual(await stamp(),stable);
 console.log('Ripristino con decisioni bloccato senza perdita dati');
 access.finish();
}
module.exports=run;
