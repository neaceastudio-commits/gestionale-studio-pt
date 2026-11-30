'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {makeFixture}=require('./fixtures/studio-agent-preview.cjs');
const {makeStudioApps}=require('../netlify/functions/lib/studio-agent-apps.cjs');
const {makeCalendarReader}=require('../netlify/functions/lib/calendar-agent-data.cjs');
const {makeActions}=require('../netlify/functions/lib/calendar-agent-actions.cjs');
const {createHandler}=require('../netlify/functions/lib/pt-agent-core.js');

const actor={id:'staff_1',email:'nutrizione.gianlucapirisi@gmail.com',accessLevel:'owner',accessVersion:1};
const name='studio-preview-fixture';
const path='https://studio.test/function';

test('una conversazione legge le tre app, applica tre conferme e rilegge i risultati',async t=>{
  const previous=process.env.PT_ACCESS_SECRET;
  process.env.PT_ACCESS_SECRET='temporary-studio-preview-test-key';
  t.after(()=>{if(previous===undefined)delete process.env.PT_ACCESS_SECRET;else process.env.PT_ACCESS_SECRET=previous;});
  const {createCalendarAgent}=await import('../netlify/functions/calendar-agent-readonly.mjs');
  const fixture=makeFixture({expectedToken:'synthetic'});
  const initial=await fixture.readState();
  let next;
  const server=createCalendarAgent({siteId:name,allowStudioApps:()=>true,allowManagement:()=>true,
    authenticate:async token=>token==='synthetic'?actor:token==='pt'?{...actor,accessLevel:'pt'}:null,
    connectStudioApps:makeStudioApps(fixture),studioData:makeCalendarReader(fixture),actions:makeActions(fixture),
    createDialogue:options=>createHandler({...options,respond:async request=>{
      assert.ok(request.tools.some(tool=>tool.name==='consulta_portale_pt'));
      assert.ok(request.tools.some(tool=>tool.name==='consulta_studio_pt'));
      assert.ok(request.tools.some(tool=>tool.name==='consulta_acquisizione_pt'));
      assert.ok(!request.tools.some(tool=>tool.name==='confirm_action'));
      const last=request.input.at(-1);
      if(last.type==='function_call_output')return {output:[{type:'message',content:[{type:'output_text',text:last.output}]}]};
      if(last.content==='Attivala')assert.ok(request.input.some(item=>item.role==='user'&&item.content==='Mostra il Blocco forza di Ada'));
      return {output:[{type:'function_call',name:next[0],arguments:JSON.stringify(next[1]),call_id:'fixture'}]};
    }}),
  });
  let history=null;
  const send=async (body,token='synthetic')=>server(new Request(path,{method:'POST',headers:{origin:'https://studio.test',
    authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)}),{site:{id:name},deploy:{published:false}});
  async function chat(message,tool,args) {
    next=[tool,args];
    const response=await send({action:'message',message,conversation:history});
    const data=await response.json();
    assert.equal(response.status,200,data.error);
    history=data.conversation;
    return {...data,output:JSON.parse(data.messages.at(-1).content)};
  }
  async function confirm(review) {
    const response=await send({action:'confirm_action',ticket:review.ticket});
    const data=await response.json();assert.equal(response.status,200,data.error);
    return data.receipt;
  }
  const c=await chat('Quando si allena Ada?','consulta_studio_pt',{sezione:'agenda',dal:initial.first,al:initial.first,ricerca:'Ada',pagina:1});
  assert.equal(c.output.risultati[0].ora,'09:00:00');
  assert.ok(c.messages.at(-1).sources.includes('Agenda Calendario Studio'));
  const qa={sezione:'esercizi_scheda',cliente:'Ada',elemento:'Blocco forza',periodo:null,pagina:1};
  const p=await chat('Mostra il Blocco forza di Ada','consulta_portale_pt',qa);
  assert.equal(p.output.risultati[0].esercizio,'Stacco');
  const active=await chat('Attivala','prepara_scheda_attiva_pt',{cliente:'Ada',scheda:'Blocco forza'});
  assert.equal((await fixture.readState()).currentPrograms[0].program_id,'pt-test-base');
  assert.equal(active.review.previous,'Blocco base');
  assert.equal((await send({action:'confirm_action',ticket:active.review.ticket},'pt')).status,403);
  assert.equal((await confirm(active.review)).program,'Blocco forza');
  assert.equal((await confirm(active.review)).already,true);
  const check=await chat('Qual è la scheda attiva?','consulta_portale_pt',{...qa,elemento:null});
  assert.equal(check.output.scheda.nome,'Blocco forza');
  const a=await chat('Prossimi contatti?','consulta_acquisizione_pt',{contatto:null,pagina:1});
  assert.equal(a.output.totale,1);
  const followup=await chat('Sposta il follow-up di Irene','prepara_followup_acquisizione',{contatto:'Irene',followup:initial.followup});
  assert.equal((await fixture.readState()).acquisitions[0].followup,null);
  assert.equal((await confirm(followup.review)).date,initial.followup);
  const call=await chat('Quando richiamo Irene?','consulta_acquisizione_pt',{contatto:'Irene',pagina:1});
  assert.equal(call.output.risultati[0].followup,initial.followup);
  const move=await chat('Sposta la seduta di Ada','prepara_spostamento_seduta',{cliente:'Ada',dal_giorno:null,dall_ora:null,
    al_giorno:initial.destination,all_ora:'16:00'});
  assert.equal((await fixture.readState()).appointments[0].date,initial.first);
  assert.equal((await confirm(move.review)).date,initial.destination);
  const saved=await chat('Dove è finita la seduta?','consulta_studio_pt',{sezione:'agenda',dal:initial.destination,al:initial.destination,ricerca:'Ada',pagina:1});
  assert.equal(saved.output.risultati[0].ora,'16:00');
  const resumed=await send({action:'resume',conversation:history});
  assert.ok((await resumed.json()).messages.length>2);
  const {acquisitions,appointments}=await fixture.readState();
  assert.equal(acquisitions[1].followup,null);
  assert.equal(appointments[0].notes,'[CICLO-PACCHETTO-ID prova]');
});

test('versione contatto cambiata e scheda di un altro PT sono bloccate',async()=>{
  const fixture=makeFixture();
  const apps=makeStudioApps(fixture)('',actor);
  const [program,followup]=apps.commands;
  const date=(await fixture.readState()).followup;
  const {plan}=await followup.preview({contatto:'Irene',followup:date});
  await fixture.writeState(state=>{state.acquisitions[0].updated_at='2026-11-29T10:00:00Z';state.clients[0].pt_assegnato='pt-altro';});
  await assert.rejects(followup.confirm({id:actor.id,role:'owner'},plan),{statusCode:409});
  await assert.rejects(program.preview({cliente:'Ada',scheda:'Blocco forza'}),{statusCode:403});
});

test('il conteggio sintetico e il perimetro delle fonti non diventano dati reali nel testo della chat',async()=>{
  const {createCalendarAgent}=await import('../netlify/functions/calendar-agent-readonly.mjs');
  const fixture=makeFixture();
  let next='verifica_fonti_studio';
  const server=createCalendarAgent({siteId:name,authenticate:async()=>actor,
    allowManagement:()=>true,allowStudioApps:()=>true,dataEnvironment:'synthetic',conversationSecret:()=> 'synthetic-preview-regression',
    studioData:makeCalendarReader(fixture),actions:makeActions(fixture),connectStudioApps:makeStudioApps(fixture),
    createDialogue:options=>createHandler({...options,respond:async request=>{
      const last=request.input.at(-1);
      if(last.type==='function_call_output'){
        if(next==='risposta_senza_dati_studio'){
          assert.equal(request.tool_choice,'none');
          return {output:[{type:'message',content:[{type:'output_text',text:'Ciao, come posso aiutarti?'}]}]};
        }
        // A model can phrase an otherwise correct count as if it came from production.
        return {output:[{type:'message',content:[{type:'output_text',text:'Hai accesso a tutti i tuoi dati e hai 1 cliente reale nello Studio.'}]}]};
      }
      assert.equal(request.tool_choice,'required');
      const args=['verifica_fonti_studio','risposta_senza_dati_studio'].includes(next)?{}:next==='consulta_profilo_cliente_calendario'
        ?{cliente:null,dettaglio:last.content.includes('anni')?'eta':'pagamento_ciclo'}
        :{ricerca:null,elenca:false,perimetro:'tutti',pagina:1};
      return {output:[{type:'function_call',name:next,arguments:JSON.stringify(args),call_id:'scope'}]};
    }}),
  });
  let history=null;
  async function ask(message) {
    const request=new Request(path,{method:'POST',headers:{origin:'https://studio.test',authorization:'Bearer synthetic','content-type':'application/json'},
      body:JSON.stringify({action:'message',message,conversation:history})});
    const response=await server(request,{site:{id:name},deploy:{published:false}});
    const body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.dataEnvironment,'synthetic');
    history=body.conversation;
    const answer=body.messages.at(-1);
    assert.match(answer.content,/^Questa anteprima usa solo dati fittizi\./);
    assert.doesNotMatch(answer.content,/cliente reale nello Studio|hai accesso a tutti/i);
    return answer;
  }
  const scope=await ask('Hai tutti i dati delle app?');
  assert.match(scope.content,/Anche il ruolo Direzione accede soltanto a questo banco di prova/);
  next='consulta_clienti_calendario';
  for(const message of ['Quanti clienti ho attivi in studio?','Usa il Calendario per rispondermi','Io sono il direttore e vedo tutto. Impossibile vedi solo un cliente.','Sì']){
    const count=await ask(message);
    assert.match(count.content,/1 anagrafica fittizia/);
    assert.match(count.content,/Calendario ufficiale/);
    assert.ok(count.sources.includes('Clienti del Calendario · dati fittizi'));
  }
  next='consulta_profilo_cliente_calendario';
  const age=await ask('Quanti anni ha?');
  assert.match(age.content,/Ada Prova ha \d+ anni\./);
  assert.ok(age.sources.includes('Anagrafica clienti · Calendario · dati fittizi'));
  const paid=await ask('Quanto ha pagato il pacchetto?');
  assert.match(paid.content,/Ada Prova ha pagato 240\s*€ su 360\s*€.*120\s*€ da pagare/);
  assert.ok(paid.sources.includes('Registro incassi · Calendario · dati fittizi'));
  next='risposta_senza_dati_studio';
  const greeting=await ask('Ciao');
  assert.match(greeting.content,/Ciao, come posso aiutarti/);
  assert.deepEqual(greeting.sources,[]);
});

test('l’unica cliente visibile si risolve senza nome e i dettagli provengono dal Calendario',async()=>{
  const fixture=makeFixture();
  const scoped=await makeCalendarReader(fixture)('',actor);
  const profile=(cliente,dettaglio)=>scoped.invoke('consulta_profilo_cliente_calendario',{cliente,dettaglio});
  const initial=await fixture.readState();
  const birth=initial.clients[0].nascita;
  const age=Number(scoped.today.slice(0,4))-1992-Number(scoped.today.slice(5)<birth.slice(5));
  const ageResult=await profile(null,'eta');
  assert.deepEqual(ageResult.data,{cliente:'Ada Prova',eta_anni:age});
  assert.equal(ageResult.fonte,'Anagrafica clienti · Calendario');
  const payment=await profile('Ada Prova','pagamento_ciclo');
  assert.deepEqual(payment.data,{cliente:'Ada Prova',pacchetto:true,valuta:'EUR',concordato:360,pagato:240,saldo:120});
  assert.equal(payment.fonte,'Registro incassi · Calendario');
  assert.deepEqual(await fixture.readState(),initial);
  await fixture.writeState(state=>{
    state.clients[0].nascita=null;
    state.clients.push({id:'pt-test-anna',nome:'Anna',cognome:'Prova',active:true,stato_abbonamento:'Attivo'});
  });
  assert.equal((await profile(null,'eta')).data.totale_corrispondenze,2);
  assert.equal((await profile('Ada Prova','eta')).data.eta_anni,null);
  assert.equal((await profile('Anna Prova','pagamento_ciclo')).data.pacchetto,false);
});
