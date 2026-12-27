// Real Calendar audit client, synthetic network only. No production data writes.
const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict');
const revision=require('../netlify/functions/lib/calendar-write-revision.cjs');
const {createHandler}=require('../netlify/functions/calendar-client-finance');
const source=fs.readFileSync(__dirname+'/../app/calendario-studio/js/calendar-audit.js','utf8');
(async()=>{const browser=await chromium.launch({headless:true});try{
 for(const scenario of ['focus','visibility','timer','server-rejection','mixed-assets','offline','finance']){
  const page=await browser.newPage({viewport:{width:390,height:844}});let serverRevision=revision,writeCount=0,sessionCount=0,offline=false;const errors=[];
  let client={id:'synthetic',email:'finance@example.invalid',active:true,notes:'Bozza',importo:300,stato_pagamento:'Da pagare',package_start:'2026-10-01',sessions_total:8};
  const finance=createHandler({auth:async token=>token==='SIM'?{id:'owner',role:'owner'}:null,database:async(table,{body})=>{
   if(table==='clients')return [client];
   assert.equal(table,'rpc/calendar_save_client_finance');
   client={...client,...body.p_values};return client;
  },provider:async()=>assert.fail('La divisione delle quote non invia pagamenti')});
  page.on('pageerror',e=>errors.push(e.message));
  if(scenario==='timer')await page.clock.install();
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.pathname==='/.netlify/functions/calendar-client-finance'){
    const result=await finance({httpMethod:'POST',body:route.request().postData()});
    return route.fulfill({status:result.statusCode,contentType:'application/json',body:result.body});
   }
   if(u.pathname==='/.netlify/functions/calendar-activity'){
    if(offline)return route.abort();const input=route.request().postDataJSON();
    if(input.operation==='session'){sessionCount++;return route.fulfill({json:{actor:{id:'owner',role:'owner'},calendarRevision:serverRevision}})}
    writeCount++;assert.equal(input.calendarRevision,revision);
    if(scenario==='finance')return route.fulfill({json:{ok:true}});
    return route.fulfill({status:409,json:{error:'Il Calendario è stato aggiornato. Ricarica prima di salvare.',code:'CALENDAR_RELOAD_REQUIRED',calendarRevision:'next'}});
   }
   if(u.pathname==='/audit.js')return route.fulfill({contentType:'text/javascript',body:source});
   return route.fulfill({contentType:'text/html',body:`<!doctype html><html><head><meta charset="utf-8"></head><body><div class="topbar-right"></div><input id="draft" aria-label="Bozza"><script>const SupabaseSync={clientWriteRevision:'${scenario==='mixed-assets'?'old':revision}',pullAll:async()=>{window.pulls=(window.pulls||0)+1}}; const Calendar={render:()=>{window.renders=(window.renders||0)+1}}; const UI={showToast:()=>{}};</script><script src="/audit.js"></script></body></html>`});
  });
  await page.goto('https://calendar-update.test/?access=SIM');await page.waitForFunction(()=>!!document.getElementById('calendar-audit-button'));
  await page.getByLabel('Bozza').fill('Appunti non ancora salvati');
  if(scenario==='finance'){
   const result=await page.evaluate(()=>CalendarAudit.clientFinance({action:'split',clientId:'synthetic',expectedNotes:'Bozza',pt:200,nutrition:100,total:300}));
   assert.equal(result.error,undefined);
   assert.match(result.client.notes,/"nutrition":100/);
   assert.equal(await page.locator('#calendar-update-notice').count(),0);
   const saved=await page.evaluate(()=>CalendarAudit.write('clients',{method:'PATCH',body:{id:'synthetic'}}));
   assert.equal(saved.ok,true);assert.equal(writeCount,1);
  }else if(['focus','visibility','timer'].includes(scenario)){
   serverRevision='next';
   if(scenario==='timer')await page.clock.runFor(60001);
   else if(scenario==='visibility')await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   else await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.locator('#calendar-update-notice').waitFor();
   const result=await page.evaluate(()=>CalendarAudit.write('clients',{method:'PATCH',body:{id:'synthetic',pt_assegnato:'new'}}));assert.equal(result.code,'CALENDAR_RELOAD_REQUIRED');assert.ok(sessionCount>=2);assert.equal(writeCount,0);
  }else if(scenario==='offline'){
   offline=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   const result=await page.evaluate(()=>CalendarAudit.call('client',{rows:[{id:'synthetic'}]}));assert.match(result.error,/Connessione/);assert.equal(await page.locator('#calendar-update-notice').count(),0);
  }else{
   const first=await page.evaluate(()=>CalendarAudit.write('clients',{method:'PATCH',body:{id:'synthetic'}}));assert.equal(first.code,'CALENDAR_RELOAD_REQUIRED');
   const second=await page.evaluate(()=>CalendarAudit.call('assignment',{clientId:'synthetic',trainerId:'new'}));assert.equal(second.code,'CALENDAR_RELOAD_REQUIRED');assert.equal(writeCount,scenario==='mixed-assets'?0:1);
  }
  assert.equal(await page.getByLabel('Bozza').inputValue(),'Appunti non ancora salvati');
  assert.equal(await page.evaluate(()=>window.renders||0),0);assert.equal(await page.evaluate(()=>window.pulls||0),0);
  assert.equal(new URL(page.url()).pathname,'/');assert.deepEqual(errors,[]);
  if(scenario==='focus'){assert.match(await page.locator('#calendar-update-notice').innerText(),/copia le modifiche/);await page.screenshot({path:'/tmp/neacea-calendar-update-notice.png'});}
  await page.close();console.log('PASS update guard: '+scenario+'; draft retained, no automatic reload, no false success');
 }
}finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1});
