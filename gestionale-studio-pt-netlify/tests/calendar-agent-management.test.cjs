'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {makeActions}=require('../netlify/functions/lib/calendar-agent-actions.cjs');
const {makeTheme}=require('../netlify/functions/lib/calendar-agent-theme.cjs');
const owner={id:'staff_1',accessLevel:'owner',accessVersion:2};
const secret=()=> 'synthetic-management-secret';
const today=()=> '2026-11-30';
const names={move:'prepara_spostamento_seduta',lifecycle:'prepara_stato_cliente',theme:'prepara_stile_calendario'};

function fixture() {
  let client={id:'customer',nome:'Fulvia',cognome:'Prova',active:true,updated_at:'2026-11-29T14:00:00Z',stato_abbonamento:'Attivo',importo:300};
  let rows=[{id:'session',operator_id:'trainer',client_ids:['customer'],service_id:'pt11',date:'2026-12-01',start_time:'08:00:00',
    duration_min:60,buffer_min:0,status:'prenotato',notes:'[CICLO-PACCHETTO-ID fixture]'}];
  const writes=[];
  const value=(query,key)=>query.get(key)?.slice(3);
  const database=async(table,{query='',body}={})=>{
    const filters=new URLSearchParams(query);
    if(table==='clients')return value(filters,'id')&&value(filters,'id')!==client.id?[]:[client];
    if(table==='operators')return [{id:'trainer',nome:'PT',cognome:'Prova',active:true}];
    if(table==='appointments')return rows.filter(row=>{
      if(value(filters,'id')&&value(filters,'id')!==row.id)return false;
      if(filters.get('date')?.startsWith('eq.')&&value(filters,'date')!==row.date)return false;
      if(filters.get('date')?.startsWith('gte.')&&row.date<filters.get('date').slice(4))return false;
      if(value(filters,'client_ids')&&!JSON.parse(value(filters,'client_ids')).every(id=>row.client_ids.includes(id)))return false;
      return !filters.get('status')||row.status==='prenotato';
    });
    assert.equal(body.p_actor_id,owner.id);
    writes.push({table,body});
    if(table==='rpc/calendar_client_lifecycle') {
      assert.deepEqual(body.p_payload.expectedAppointments, rows);
      client={...client,active:false,stato_abbonamento:body.p_payload.status};
      return {client,appointments:[]};
    }
    assert.equal(table,'rpc/calendar_audit_write');
    const {appointment,expected}=body.p_payload;
    assert.deepEqual(expected,rows[0]);
    rows[0]={...appointment,start_time:appointment.start_time+':00'};
    return {appointment:rows[0]};
  };
  const actions=makeActions({database,date:today});
  return {actions,writes,get row(){return rows[0];},get client(){return client;},
    conflict(){rows.push({...rows[0],id:'other',client_ids:['other'],date:'2026-12-04',start_time:'16:30:00'});},
    changeClient(){client={...client,updated_at:'2026-11-30T13:00:00Z'};}};
}

const moveArgs={cliente:'Fulvia',dal_giorno:null,dall_ora:null,al_giorno:'2026-12-04',all_ora:'16:00'};

test('lo spostamento ricontrolla la disponibilità e rilegge la seduta conservando il pacchetto',async()=>{
  const f=fixture();
  const session=f.actions.forSession(owner,secret,'calendar');
  const {review}=await session.invoke(names.move,moveArgs);
  assert.deepEqual([review.fromDate,review.toDate,review.toTime],['2026-12-01','2026-12-04','16:00']);
  assert.equal(f.writes.length,0);
  const result=await session.confirm(review.ticket);
  assert.equal(result.kind,'move');
  assert.equal(f.row.notes,'[CICLO-PACCHETTO-ID fixture]');
  assert.deepEqual(f.row.client_ids,['customer']);
  assert.equal(f.row.operator_id,'trainer');
  assert.equal((await session.confirm(review.ticket)).already,true);
  assert.equal(f.writes.length,1);
  const g=fixture();
  const other=g.actions.forSession(owner,secret,'calendar');
  const pending=await other.invoke(names.move,moveArgs);
  g.conflict();
  await assert.rejects(other.confirm(pending.review.ticket),/già un impegno/);
  assert.match((await other.invoke(names.move,moveArgs)).data.errore,/già un impegno/);
  assert.equal(g.writes.length,0);
});

test('ibernazione ed eliminazione seguono lo Storico e rifiutano un cliente modificato dopo la proposta',async()=>{
  for(const [azione,target] of [['iberna','Ibernato'],['elimina','Eliminato']]){
    const f=fixture();
    const session=f.actions.forSession(owner,secret,'calendar');
    const {review}=await session.invoke(names.lifecycle,{cliente:'Fulvia',azione});
    assert.equal(review.appointments,1);
    assert.equal(review.target,target);
    assert.equal(f.writes.length,0);
    const receipt=await session.confirm(review.ticket);
    assert.equal(receipt.target,target);
    assert.equal(f.client.active,false);
    assert.equal(f.client.importo,300);
    assert.equal((await session.confirm(review.ticket)).already,true);
    assert.equal(f.writes.length,1);
  }
  const g=fixture();const s=g.actions.forSession(owner,secret,'calendar');
  const {review}=await s.invoke(names.lifecycle,{cliente:'Fulvia',azione:'elimina'});
  g.changeClient();
  await assert.rejects(s.confirm(review.ticket),/Cliente o prenotazioni cambiati/);
  assert.equal(g.writes.length,0);
});

test('lo stile resta invariato in anteprima e pubblica soltanto il colore approvato',async()=>{
  const f=fixture();
  const store=new Map();
  const theme=makeTheme({getWithMetadata:async key=>store.get(key)||null,
    setJSON:async(key,data,options)=>{
      const existing=store.get(key);
      if(existing?.etag!==options.onlyIfMatch&&!options.onlyIfNew||options.onlyIfNew&&existing)return {modified:false};
      store.set(key,{data,etag:data.requestId});
      return {modified:true};
    }});
  const session=f.actions.forSession(owner,secret,'calendar',theme);
  assert.equal((await session.invoke(names.theme,{elemento:null,colore:'#ffff00'})).review,undefined);
  const {review}=await session.invoke(names.theme,{elemento:'dates',colore:'#FFFF00'});
  const stale=await session.invoke(names.theme,{elemento:'dates',colore:'#2266ff'});
  assert.equal(review.color,'#ffff00');
  assert.equal(store.size,0);
  assert.deepEqual(await session.confirm(review.ticket),{kind:'theme',target:'dates',color:'#ffff00'});
  assert.deepEqual(await theme.read(),{dates:'#ffff00',times:null,counts:null});
  assert.equal((await session.confirm(review.ticket)).color,'#ffff00');
  await assert.rejects(session.confirm(stale.review.ticket),/stile è cambiato/);
});
