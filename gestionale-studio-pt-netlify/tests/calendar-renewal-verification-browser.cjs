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
   await button.evaluate(b=>{b.click();b.click()});
   assert.deepEqual(await page.evaluate(()=>calls),['list',suspended?'stato77':'verify']);
   assert.equal(await page.locator('[data-action="activate"]').isVisible(),!suspended);
   if(suspended){
    assert.ok(await page.locator('[data-decide]').isDisabled());
    await button.click();
    assert.equal(await page.locator('[data-decision]').count(),1);
    assert.deepEqual(await page.evaluate(()=>calls),['list','stato77','stato77']);
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
});
