'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {makeActions}=require('../netlify/functions/lib/calendar-agent-actions.cjs');
const core=require('../netlify/functions/lib/pt-agent-core.js');
const ledger=require('../app/calendario-studio/js/package-ledger.js');

const owner={id:'staff_1',email:'nutrizione.gianlucapirisi@gmail.com',accessLevel:'owner',accessVersion:4};
const accessSecret='synthetic-calendar-action-secret';
const date='2026-11-30';
const args={cliente:'Fulvia Sintetica',importo:300,data:date,metodo:'Bonifico',nota:null};

function fixture() {
  let row={id:'fixture',nome:'Fulvia',cognome:'Sintetica',active:true,email:'synthetic@example.invalid',
    importo:500,stato_pagamento:'Da pagare',notes:'Nota di prova',sessions_total:8,package_start:'2026-11-01'};
  let writes=0;
  const database=async (table,{body,query}={})=>{
    if(table==='clients')return query.includes('limit=500')?[row,{id:'other',nome:'Fulvia',cognome:'Verifica',active:true}]:[row];
    assert.equal(table,'rpc/calendar_save_client_finance');
    assert.equal(body.p_actor_id,owner.id);
    assert.equal(body.p_expected.notes,row.notes);
    writes++;
    row={...row,...body.p_values};
    return row;
  };
  return {database,get row(){return row;},get writes(){return writes;},changeNote(){row={...row,notes:'Aggiornata'};}};
}

test('la conferma resta fuori dal modello e la Direzione salva e rilegge un solo incasso',async t=>{
  const existing=process.env.PT_ACCESS_SECRET;
  process.env.PT_ACCESS_SECRET=accessSecret;
  t.after(()=>{if(existing===undefined)delete process.env.PT_ACCESS_SECRET;else process.env.PT_ACCESS_SECRET=existing;});
  const {createCalendarAgent}=await import('../netlify/functions/calendar-agent-readonly.mjs');
  const f=fixture();
  let answerArgs=args;
  const handler=createCalendarAgent({siteId:'fixture',actions:makeActions({database:f.database,date:()=>date}),
    authenticate:async token=>token==='owner'?owner:token==='pt'?{...owner,id:'pt_1',accessLevel:'pt'}:null,
    studioData:async()=>({today:date,schemas:[],invoke:()=>{throw Error('Strumento inatteso');}}),
    createDialogue:options=>core.createHandler({...options,respond:async request=>{
      assert.ok(request.tools.every(tool=>tool.name!=='confirm_action'));
      const last=request.input.at(-1);
      if(last.type==='function_call_output') {
        assert.ok(!last.output.includes('ticket')&&!last.output.includes('synthetic@example.invalid'));
        return {output:[{type:'message',content:[{type:'output_text',text:'Controlla il riepilogo.'}]}]};
      }
      return {output:[{type:'function_call',name:'prepara_incasso_calendario',call_id:'fixture',arguments:JSON.stringify(answerArgs)}]};
    }}),
  });
  const origin='https://calendario.test';
  const send=(body,token='owner',published=true)=>handler(new Request(origin+'/function',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),
  }),{site:{id:'fixture'},deploy:{published}});
  const propose=async()=>(await send({action:'message',message:'Registra incasso di prova'})).json();
  answerArgs={...args,cliente:'Fulvia'};
  assert.equal((await propose()).review,undefined);
  answerArgs={...args,metodo:null};
  assert.equal((await propose()).review,undefined);
  answerArgs=args;
  const {review}=await propose();
  assert.equal(review.client,'Fulvia Sintetica');
  assert.equal(review.amount,300);
  assert.equal(review.method,'Bonifico');
  assert.equal(f.writes,0);
  const confirmation={action:'confirm_action',ticket:review.ticket};
  assert.equal((await send(confirmation,'pt')).status,403);
  assert.equal((await send(confirmation,'owner',false)).status,403);
  assert.equal((await send({...confirmation,amount:1})).status,400);
  const altered=review.ticket.replace(/\.(.)/,(_,char)=>'.'+(char==='a'?'b':'a'));
  assert.equal((await send({...confirmation,ticket:altered})).status,403);
  assert.equal(f.writes,0);
  const result=await send(confirmation);
  assert.equal(result.status,200);
  assert.deepEqual((await result.json()).receipt,{kind:'payment',amount:300,date,balance:200});
  assert.equal((await send(confirmation)).status,200);
  assert.equal(f.writes,1);
  assert.equal(ledger.currentCycle(f.row).payments[0].method,'Bonifico');
});

test('una modifica del saldo o un cambio di sessione rende inutilizzabile la vecchia proposta',async()=>{
  const f=fixture();
  const actions=makeActions({database:f.database,date:()=>date});
  const session=actions.forSession(owner,()=>accessSecret,'studio');
  const {review}=await session.preview(args);
  const newSession=actions.forSession({...owner,accessVersion:5},()=>accessSecret,'studio');
  await assert.rejects(newSession.confirm(review.ticket),{statusCode:403});
  f.changeNote();
  await assert.rejects(session.confirm(review.ticket),{status:409});
  assert.equal(f.writes,0);
});
