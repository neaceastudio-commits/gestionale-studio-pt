const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../app/acquisizione/index.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/verifyAcquisitionAccess\(\)\.catch\(showAccessError\);\s*$/,'');
function setup({failure=false,conflict=false,pt=false,converted=false,services='Nutrizione'}={}){
 let row={id:'acq_demo',nome:'Cliente',cognome:'Esempio',servizi:services,stato:converted?'Convertito':'Pronto a iniziare',impressioni:'Patologie: risposta da conservare\n[ANAMNESI_CLIENTE PT]contenuto[/ANAMNESI_CLIENTE]',updated_at:'2026-09-11T10:00:00Z'};
 const calls=[];
 const elements=new Map();
 const element=id=>{
  if(!elements.has(id))elements.set(id,{style:{},value:'',classList:{add(){},remove(){}}});
  return elements.get(id);
 };
 const document={getElementById:element,querySelectorAll:()=>[]};
 const ctx=vm.createContext({console,URL,setTimeout,clearTimeout,document,fetch:async(url,opts={})=>{
  calls.push({url,opts});assert.ok(url.includes('/acquisizioni?'));
  let data=[row];
  if(opts.method==='PATCH'){
   if(failure)return{ok:false,status:500,text:async()=> 'Errore salvataggio'};
   if(conflict)data=[];
   else{row={...row,...JSON.parse(opts.body)};data=[row];}
  }else if(opts.method==='POST'){row={...row,...JSON.parse(opts.body)};data=[row];}
  return{ok:true,status:200,text:async()=>JSON.stringify(data)};
 }});
 ctx.window={NeaceaPrivateData:{supports:table=>table==='acquisizioni',async request(table,{query,method,body}){
  const res=await ctx.fetch('https://simulation.test/rest/v1/'+table+query,{method,body:body?JSON.stringify(body):undefined});
  const data=await res.text();
  if(!res.ok)throw Error(data);
  return data?JSON.parse(data):null;
 }}};
 vm.runInContext(script,ctx);ctx.row=row;vm.runInContext(`acquisizioni=[acqFromDb(row)];accessState={authorized:true,mode:'${pt?'pt':'owner'}'};`,ctx);
 return{ctx,calls,row:()=>row,local:()=>vm.runInContext('acquisizioni[0]',ctx),
  async reopen(){const result=await ctx.apiGet('getAcquisizioni');ctx.reopened=result.acquisizioni;vm.runInContext('acquisizioni=reopened',ctx);},
  list(tab){ctx.activeFilter=tab;vm.runInContext('filtro=activeFilter;renderLista()',ctx);return element('grid').innerHTML;}
 };
}
test('spostamento manuale persistente e ritorno PT conservano dati e stato',async()=>{
 const env=setup();const before=env.row();
 assert.equal(env.ctx.isNutritionSection(before),false);
 assert.equal(env.ctx.isActivePtLead(before),true);
 assert.equal((await env.ctx.moveAcquisitionSection(before.id,'Nutrizione')).success,true);
 assert.equal(env.ctx.isNutritionSection(env.row()),true);
 assert.equal(env.ctx.isActivePtLead(env.local()),false);
 assert.equal(env.row().stato,before.stato);
 assert.ok(env.row().impressioni.includes(before.impressioni));
 assert.ok(env.calls[1].url.includes('updated_at=eq.'));
 assert.deepEqual(Object.keys(JSON.parse(env.calls[1].opts.body)).sort(),['impressioni','updated_at']);
 assert.equal((await env.ctx.moveAcquisitionSection(before.id,'PT')).success,true);
 assert.equal(env.row().impressioni,before.impressioni);
 assert.equal(env.ctx.isActivePtLead(env.local()),true);
});
test('nessuno spostamento locale quando il server fallisce o la scheda è cambiata',async()=>{
 for(const config of [{failure:true},{conflict:true}]){const env=setup(config);assert.ok((await env.ctx.moveAcquisitionSection('acq_demo','Nutrizione')).error);assert.equal(env.ctx.isNutritionSection(env.local()),false);}
});
test('nessuna attivazione del calendario dalla sezione Nutrizione',async()=>{
 const env=setup();await env.ctx.moveAcquisitionSection('acq_demo','Nutrizione');const count=env.calls.length;
 assert.ok((await env.ctx.apiFetch({action:'confermaCliente',id:'acq_demo'})).error);
 assert.equal(env.calls.length,count);
});
test('modificare le note conserva la sezione scelta',async()=>{
 const env=setup();await env.ctx.moveAcquisitionSection('acq_demo','Nutrizione');
 await env.ctx.apiFetch({action:'saveAcquisizione',id:'acq_demo',nome:'Cliente',cognome:'Esempio',impressioni:'Nuova nota',servizi:'Nutrizione'});
 assert.equal(env.ctx.isNutritionSection(env.row()),true);
 assert.ok(env.row().impressioni.includes('Nuova nota'));
 assert.ok(!env.ctx.visibleLeadNote(env.row().impressioni).includes('ACQUISIZIONE_SEZIONE'));
});
test('permessi e clienti già attivati restano protetti',async()=>{
 const pt=setup({pt:true});assert.ok((await pt.ctx.moveAcquisitionSection('acq_demo','Nutrizione')).error);assert.equal(pt.calls.length,0);
 const done=setup({converted:true});assert.ok((await done.ctx.moveAcquisitionSection('acq_demo','Nutrizione')).error);assert.equal(done.calls.length,1);
});

test('un lead di solo Coaching appare automaticamente nella sua sezione', async()=>{
 const env=setup({services:'Coaching online'});
 assert.match(env.list('coaching'),/Cliente Esempio/);
 assert.doesNotMatch(env.list('attivi'),/Cliente Esempio/);
 assert.doesNotMatch(env.list('pronti'),/Cliente Esempio/);
 assert.equal(env.ctx.isActivePtLead(env.local()),false);
 assert.match((await env.ctx.apiFetch({action:'confermaCliente',id:'acq_demo'})).error,/Gestionale Coaching/);
 assert.equal(env.calls.length,0);
});
test('un lead misto spostato in Coaching mantiene servizio, stato e nota dopo rilettura e modifica', async()=>{
 const env=setup({services:'PT,Coaching online'});
 const before=env.row();
 assert.match(env.list('attivi'),/Cliente Esempio/);
 assert.equal((await env.ctx.moveAcquisitionSection(before.id,'Coaching')).success,true);
 await env.reopen();
 assert.match(env.list('coaching'),/Cliente Esempio/);
 assert.equal(env.row().stato,before.stato);
 assert.equal(env.row().servizi,before.servizi);
 assert.ok(env.row().impressioni.includes(before.impressioni));
 assert.match(env.row().impressioni,/^\[ACQUISIZIONE_SEZIONE\] Coaching$/m);
 await env.ctx.apiFetch({action:'saveAcquisizione',id:before.id,nome:before.nome,cognome:before.cognome,
  servizi:before.servizi,stato:before.stato,impressioni:'Nuova nota'});
 await env.reopen();
 assert.match(env.list('coaching'),/Cliente Esempio/);
 assert.equal(env.ctx.visibleLeadNote(env.row().impressioni),'Nuova nota');
 assert.equal((await env.ctx.moveAcquisitionSection(before.id,'PT')).success,true);
 await env.reopen();
 assert.match(env.list('attivi'),/Cliente Esempio/);
 assert.doesNotMatch(env.list('coaching'),/Cliente Esempio/);
});
test('errore o conflitto durante lo spostamento in Coaching preservano la sezione precedente', async()=>{
 for(const config of [{failure:true},{conflict:true}]){
  const env=setup({...config,services:'PT,Coaching online'});
  assert.ok((await env.ctx.moveAcquisitionSection('acq_demo','Coaching')).error);
  assert.match(env.list('attivi'),/Cliente Esempio/);
 }
});
test('i vecchi lead Coaching convertiti restano consultabili nell’archivio', ()=>{
 const env=setup({converted:true,services:'Coaching online'});
 assert.match(env.list('convertiti'),/Cliente Esempio/);
 assert.doesNotMatch(env.list('coaching'),/Cliente Esempio/);
});
