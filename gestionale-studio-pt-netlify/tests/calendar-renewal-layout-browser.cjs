'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require(require.resolve('playwright',{paths:[path.join(__dirname,'../tools/coaching-editor')]}));
const root=path.resolve(__dirname,'../app/calendario-studio');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
async function setup(page){
 await page.route('**/*',r=>r.abort());
 await page.setContent('<body class="studio">'+index.match(/<div id="modal-overlay"[\s\S]*?\n<\/div>/)[0]+'</body>');
 for(const [,file] of index.matchAll(/href="(css\/[^"?]+\.css)/g)){
  await page.addStyleTag({content:fs.readFileSync(path.join(root,file),'utf8').replace(/@import url\([^)]+\);/g,'')});
 }
 await page.evaluate(()=>{
  const names={a:'Angela Maria Della Valle',b:'Giovanni Battista De Santis',c:'Claudia',d:'Francesca',e:'Veronica'};
  const list={
   hasCycles:true,
   reviews:[['a','b'],['c'],['d'],['e']].map((people,i)=>({people,id:'r'+i,version:1,state:i===1?'confirmed':'pending',start:'2027-01-05',booked:i?8:77,n:i?8:77,reviewed:i===1,current:true,open:i===1,inactive:i===3})),
   proposals:[['a','b'],['c'],['e']].map((ids,i)=>({id:'p'+i,version:1,state:i===2?'confirmed':'pending',names:ids.map(id=>names[id]),client_ids:ids,manualRemaining:i,booked:8,performed:0,
    firstBooking:'2027-01-05',plan:{serviceId:i?'pt11':'pt12',startDate:'2027-01-05',slots:[{day:2,time:'10:00',duration:60,operatorId:'t'}],clients:ids.map(id=>({id,sessions:8,amount:1234.56}))}})),
   issues:{d:'Conflitto tra prenotazioni. Verifica le date prima di procedere.'}
  };
  list.proposals[0].scheduled=Array.from({length:8},(_,i)=>({id:'s'+i,date:'2027-01-1'+i,time:'10:00',duration:60,status:'prenotato'}));
  window.demo=list;
  window.App={guardStudioManagement:()=>true,_agendaPerson:(id,_,name)=>'<button class="agenda-person">'+name+'</button>'};
  window.UI={openModal:html=>{document.querySelector('#modal-content').innerHTML=html;document.querySelector('#modal-overlay').classList.add('open')}};
  window.Services={getClient:id=>({nome:names[id],ptAssegnato:'t'}),clientFullName:id=>names[id],operatorFullName:()=>'Alessandro Maria De Santis'};
  window.State={getAppointments:()=>[]};
  window.Calendar={render(){}};
  window.SupabaseSync={pullAll:async()=>{}};
  window.CalendarAudit={call:async(_,q)=>{
   if(q.action==='list')return structuredClone(window.demo);
   if(q.action==='review')return {id:'r',version:1,group:['a','b'],count:8,items:Array.from({length:8},(_,i)=>({
    code:'s'+i,date:'2027-01-1'+i,time:'12:00',minutes:60,pt:'t',service:'pt12',held:i%2===0
   }))};
   if(q.action!=='previewReview')throw Error('Operazione inattesa');
   if(q.id==='r2')throw Error('Presenze e saldo da verificare. Rileggi le disponibilità prima di procedere.');
   return {people:['a','b'],charges:{a:123456,b:0},remaining:{a:0,b:0},start:'2027-01-05',old:'2026-12-29',first:'2027-01-04',legacy:['a'],shared:[],alternate:[1],dangling:[],
    seats:Array.from({length:77},(_,i)=>({id:i,d:new Date(Date.UTC(2027,0,5+i)).toISOString().slice(0,10),time:'10:00',tr:'t'}))};
  }};
 });
 await page.addScriptTag({path:path.join(root,'js/expected-renewals.js')});
 await page.evaluate(()=>ExpectedRenewals.open());
 await page.locator('[data-reviews]').waitFor({timeout:2000});
}
async function check(page){
 return page.locator('#modal-content').evaluate(root=>{
  const issues=[];
  for(const el of [root,...root.querySelectorAll('*')]){
   if(!el.getClientRects().length||!el.clientWidth||el.closest('details:not([open]) > :not(summary)'))continue;
   if(el.scrollWidth>el.clientWidth+2||el.matches('button,label,h3,strong,summary')&&el.scrollHeight>el.clientHeight+2)
    issues.push([el.className||el.tagName,el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight,el.textContent.trim().slice(0,26)]);
  }
  return issues;
 });
}
(async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await setup(page);
  const search=page.getByRole('searchbox',{name:'Cerca nel riesame'});
  const faults=[];
  page.setDefaultTimeout(3000);
  const measure=async step=>{
   const overflow=await check(page);
   if(overflow.length)faults.push([step,overflow.slice(0,4)]);
  };
  for(const [width,height,zoom=1] of [[320,680],[390,844],[560,780],[561,780],[768,1024],[850,820],[851,820],[1280,860],[1440,900],[844,390],[1280,850,1.25]]){
   await page.setViewportSize({width,height});
   await page.evaluate(z=>document.body.style.zoom=z,zoom);
   await page.evaluate(()=>ExpectedRenewals.open());
   await measure(width+' elenco');
   await search.fill('claud');
   assert.equal(await page.locator('[data-proposal]:visible').count(),1);
   await search.fill('');
   await page.locator('[data-preview]').first().click();
   await page.locator('[data-detail] summary').click();
   const form=page.locator('[data-detail] form');
   assert.equal(await form.locator('details p').count(),77);
   await measure(width+' riesame');
   const gap=await form.evaluate(f=>{
    const [a,b]=Array.from(f.querySelectorAll('button'),el=>el.getBoundingClientRect());
    return Math.max(b.left-a.right,b.top-a.bottom);
   });
   if(gap<7)faults.push([width,'Pulsanti conferma e annulla troppo vicini',gap]);
   assert.ok(await form.locator('[type=submit]').isDisabled());
   await form.locator('button[type=button]').click();
   assert.ok(await page.locator('[data-preview]').first().evaluate(b=>b===document.activeElement));
   await page.locator('[data-proposal=r2] [data-preview]').click();
   await page.locator('[data-detail][role=alert]').waitFor();
   await page.locator('.rn-toggle').first().click();
   await measure(width+' errore e dettagli');
   await page.locator('.rn-search input').fill('nessun risultato');
   assert.ok(await page.locator('.rn-empty').isVisible());
   assert.equal(await page.locator('[data-proposal]:visible').count(),4);
   await page.locator('.rn-search input').fill('');
   await page.locator('.rn-edit').first().click();
   await page.locator('[name=amount0]').fill('1200');
   assert.equal(await page.locator('#locked-slots span').count(),8);
   await measure(width+' modifica');
   await page.locator('#expected-back').click();
   assert.ok(await page.locator('.rn-edit').first().evaluate(b=>b===document.activeElement));
   await page.evaluate(()=>ExpectedRenewals.review('a'));
   await page.locator('#renew-review').waitFor();
   await measure(width+' riserve');
   await page.locator('#review-close').click();
  }
  await page.evaluate(()=>{demo.proposals=[];return ExpectedRenewals.open()});
  await search.fill('claud');
  if(await page.locator('[data-proposal]:visible').count()!==1)faults.push('Ricerca con solo riesame');
  await page.evaluate(()=>{demo.reviews=[];return ExpectedRenewals.open()});
  assert.ok(await page.locator('.rn-empty').isVisible());
  assert.deepEqual(errors,[]);
  assert.deepEqual(faults,[]);
  console.log('Rinnovi · 11 configurazioni, ricerca, riesame, annullamento, errore, riserve e stato vuoto');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
