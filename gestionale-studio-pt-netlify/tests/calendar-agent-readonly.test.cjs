'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const calendar=require('../netlify/functions/lib/calendar-agent-data.cjs');

test('solo la Direzione autorizzata apre la chat del Calendario e le scritture sono escluse',async()=>{
  const {createCalendarAgent}=await import('../netlify/functions/calendar-agent-readonly.mjs');
  const owner={id:'staff_1',email:'nutrizione.gianlucapirisi@gmail.com',accessLevel:'owner',accessVersion:4};
  const roles={owner,trainer:{...owner,id:'coach-2',accessLevel:'pt'},other:{...owner,id:'other-owner'}};
  let dialogues=0;
  const handler=createCalendarAgent({
    siteId:'calendar-test',authenticate:async token=>roles[token],
    createDialogue:options=>async event=>{
      dialogues++;
      assert.equal(options.calendarPreview,true);
      assert.equal((await options.authenticate()).conversationScope,'calendar-readonly:published');
      assert.equal(JSON.parse(event.body).action,'message');
      return {statusCode:200,body:JSON.stringify({conversation:'encrypted-fixture',messages:[{role:'assistant',content:'Prova'}]})};
    },
  });
  const origin='https://calendario.test';
  const send=(action,token='',requestOrigin=origin,site='calendar-test')=>handler(new Request(origin+'/function',{
    method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({action,message:'Quanti clienti?'}),
  }),{site:{id:site},deploy:{published:true}});
  assert.equal((await send('session')).status,401);
  assert.equal((await send('session','expired')).status,401);
  assert.equal((await send('session','trainer')).status,403);
  assert.equal((await send('session','other')).status,403);
  assert.equal((await send('session','owner','https://unrelated.test')).status,403);
  assert.equal((await send('session','owner',origin,'other-site')).status,404);
  assert.equal((await send('session','owner')).status,200);
  for(const action of ['confirm_transfer','brief','monitor_report','write']) {
    assert.equal((await send(action,'owner')).status,403);
  }
  const response=await send('message','owner');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal((await response.json()).conversation,'encrypted-fixture');
  assert.equal(dialogues,1);
});

test('la sessione Calendario riconosce la firma in produzione e verifica che l’accesso sia ancora valido',async t=>{
  const {createCalendarAgent}=await import('../netlify/functions/calendar-agent-readonly.mjs');
  const secret='synthetic-calendar-signing-secret';
  const savedEnv={...process.env};
  t.after(()=>{process.env=savedEnv;});
  delete process.env.PT_ACCESS_SECRET;
  process.env.RESEND_API_KEY=secret;
  process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-supabase-key';
  const email='nutrizione.gianlucapirisi@gmail.com';
  let enabled=true;
  t.mock.method(global,'fetch',async url=>{
    const {pathname}=new URL(url);
    if(pathname==='/rest/v1/operator_effective_roles') {
      return Response.json([{operator_id:'staff_1',email,system_roles:['owner','pt']}]);
    }
    assert.equal(pathname,'/rest/v1/operators');
    return Response.json([{id:'staff_1',active:true,portal_access_enabled:enabled,portal_access_version:2}]);
  });
  const handler=createCalendarAgent({siteId:'calendar-test'});
  const origin='https://calendario.test';
  function send(accessVersion) {
    const payload=Buffer.from(JSON.stringify({email,operatorId:'staff_1',accessLevel:'owner',accessVersion,
      exp:Date.now()+60000})).toString('base64url');
    const signature=createHmac('sha256',secret).update(payload).digest('base64url');
    return handler(new Request(origin+'/function',{method:'POST',headers:{Origin:origin,
      'Content-Type':'application/json',Authorization:`Bearer ${payload}.${signature}`},
      body:JSON.stringify({action:'session'}),}),{site:{id:'calendar-test'},deploy:{published:true}});
  }
  assert.equal((await send(2)).status,200);
  assert.equal((await send(1)).status,401);
  enabled=false;
  assert.equal((await send(2)).status,401);
});

test('i soli strumenti del calendario consultano dati reali tramite operazioni di lettura',async()=>{
  const owner={id:'staff_1',accessLevel:'owner'};
  const requests=[];
  const directory=calendar.makeCalendarReader({database:async (name,options)=>{
    requests.push([name,options.method||'GET']);
    if (name!=='clients') return [];
    const rows=[{id:'a',nome:'Ada',cognome:'Prova',active:true},
      {id:'b',nome:'Bruno',cognome:'Prova',active:false,stato_abbonamento:'Ibernato',
        nascita:'1992-01-01',package_start:'2025-05-01',sessions_total:10,importo:300,stato_pagamento:'Pagato'},
      {id:'qa_baiobit_e2e_mx24x0pa',nome:'Verifica',cognome:'Baiobit',active:false}];
    const id=new URLSearchParams(options.query).get('id');
    return id?rows.filter(row=>id==='eq.'+row.id):rows;
  }});
  const scoped=await directory('',owner);
  assert.deepEqual(scoped.schemas.map(x=>x.name).sort(),[
    'confronta_sedute_calendario','consulta_clienti_calendario','consulta_profilo_cliente_calendario','consulta_studio_pt','pacchetti_calendario',
  ]);
  const clients=await scoped.invoke('consulta_clienti_calendario',{ricerca:null,pagina:1,elenca:false,perimetro:'tutti'});
  assert.deepEqual(clients.data,{totale_anagrafiche:2,visibili:1,archiviati_o_ibernati:1,perimetro:'tutti'});
  const archived=await scoped.invoke('consulta_profilo_cliente_calendario',{cliente:'Bruno Prova',dettaglio:'eta'});
  assert.equal(archived.data.cliente,'Bruno Prova');
  assert.ok(Number.isInteger(archived.data.eta_anni));
  const archivedPayment=await scoped.invoke('consulta_profilo_cliente_calendario',{cliente:'Bruno Prova',dettaglio:'pagamento_ciclo'});
  assert.equal(archivedPayment.data.pagato,300);
  const testProfile=await scoped.invoke('consulta_profilo_cliente_calendario',{cliente:'Verifica Baiobit',dettaglio:'eta'});
  assert.ok(testProfile.data.errore);
  assert.ok((await scoped.invoke('prepara_trasferimento_pt',{})).data.errore);
  assert.throws(()=>calendar.calendarOnlyDatabase(()=>{})('clients',{method:'PATCH',body:{}}));
  assert.deepEqual(requests,Array(6).fill(['clients','GET']));
});
