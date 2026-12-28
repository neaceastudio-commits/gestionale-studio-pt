'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

test('Doppio clic sulla verifica ordinaria e su quella sospesa, senza conferme implicite',async()=>{
 const browser=await chromium.launch();
 try {
  for(const suspended of [false,true]){
   const page=await browser.newPage({viewport:{width:suspended?360:1440,height:850}});
   await page.route('**/*',r=>r.abort());
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.setContent('<main></main>');
   await page.evaluate(individual=>{
    const sessions=individual?77:8;
    window.calls=[];
    window.App={guardStudioManagement:()=>true};
    window.UI={openModal:html=>document.querySelector('main').innerHTML=html};
    window.Services={getClient:()=>({}),operatorFullName:()=>'PT',clientFullName:()=>'Demo'};
    window.State={getAppointments:()=>[]};
    window.Calendar={render(){}};
    window.SupabaseSync={pullAll:async()=>{}};
    window.CalendarAudit={call:async(_,q)=>{
     calls.push(q.action);
     if(q.action==='list')return {proposals:[{
      id:'p',state:'confirmed',version:4,client_ids:['a'],names:['Demo'],
      booked:sessions,performed:0,manualRemaining:0,canActivate:true,
      plan:{serviceId:'pt11',individual,startDate:'2099-01-05',
       slots:[{day:1,time:'10:00',duration:60,operatorId:'t'}],
       clients:[{id:'a',sessions,amount:100}]}
     }]};
     if(q.action==='stato77')return {stato:'sospeso'};
     if(q.action==='verify')return {readyForCheck:true,message:'Verifica completata'};
     throw Error('Azione inattesa '+q.action);
    }};
   },suspended);
   await page.addScriptTag({path:path.resolve(__dirname,'../app/calendario-studio/js/expected-renewals.js')});
   await page.evaluate(()=>ExpectedRenewals.open());
   const toggle=page.locator('.rn-toggle');
   if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
   const button=page.locator('[data-action="verify"]');
   assert.ok(await button.isVisible());
   if(suspended){
    assert.doesNotMatch(await page.locator('.expected-advance').innerText(),/Solo la Direzione/);
    await page.locator('[data-decision]').waitFor({timeout:2000});
    assert.match(await page.locator('[data-review]').innerText(),/sospeso/i);
    assert.deepEqual(await page.evaluate(()=>calls),['list','stato77']);
    assert.equal(await page.locator('[data-action="activate"]').isVisible(),false);
   }
   await button.evaluate(b=>{b.click();b.click()});
   assert.deepEqual(await page.evaluate(()=>calls),suspended?['list','stato77','stato77']:['list','verify']);
   assert.equal(await page.locator('[data-action="activate"]').isVisible(),!suspended);
   if(suspended){
    assert.ok(await page.locator('[data-decide]').isDisabled());
    await button.click();
    assert.equal(await page.locator('[data-decision]').count(),1);
    assert.deepEqual(await page.evaluate(()=>calls),['list','stato77','stato77','stato77']);
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
});

test('Prima prenotazione mostrata prima della conferma su telefono',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:360,height:800}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.abort());
  await page.setContent('<main></main>');
  await page.evaluate(()=>{
   window.App={guardStudioManagement:()=>true};
   window.UI={openModal:html=>document.querySelector('main').innerHTML=html,showToast:()=>{}};
   window.Services={getClient:()=>({}),operatorFullName:id=>id,clientFullName:()=>'Demo'};
   window.Calendar={render(){}};
   window.State={getAppointments:()=>[]};
   window.SupabaseSync={pullAll:async()=>{}};
   window.calls=[];
   const slot={day:1,time:'10:00',duration:60,operatorId:'trainer'};
   window.CalendarAudit={call:async(_,q)=>{
    if(q.action==='list')return {proposals:calls.length?[]:[{
     id:'p',state:'pending',client_ids:['a'],names:['Demo'],version:2,booked:2,performed:0,
     scheduled:['2099-01-05','2099-01-19'].map(date=>({date,time:'10:00',trainer:'trainer'})),
     firstBooking:'2099-01-05',schedule:{newStart:'2099-01-05',independent:true,frequency:1,
      current:[{from:'2099-01-05',slots:[slot]}],check:'check',remaining:0},
     plan:{startDate:'2098-12-29',serviceId:'pt11',slots:[{...slot,operatorId:'previous'}],clients:[{id:'a',sessions:2,amount:50}]}
    }]};
    calls.push(q);return {state:'activated'};
   }};
  });
  await page.addScriptTag({path:path.resolve(__dirname,'../app/calendario-studio/js/expected-renewals.js')});
  await page.evaluate(()=>ExpectedRenewals.open());
  const toggle=page.locator('.rn-toggle');
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  const confirm=page.locator('[data-action=confirm]');
  assert.ok(await confirm.isDisabled());
  assert.equal(await confirm.textContent(),'Conferma e attiva dal 05 gen 2099');
  assert.equal(await page.locator('[data-hours=other]').count(),0);
  await page.locator('[data-hours=keep]').click();
  assert.deepEqual(await page.evaluate(()=>calls),[]);
  await confirm.evaluate(b=>{b.click();b.click()});
  await page.getByText(/Pacchetto attivo/).waitFor({timeout:2000});
  const requests=await page.evaluate(()=>calls);
  assert.equal(requests.length,1);
  assert.equal(requests[0].action,'confirm');
  assert.equal(requests[0].acceptStart,'2099-01-05');
  assert.equal(requests[0].hours.mode,'keep');
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
