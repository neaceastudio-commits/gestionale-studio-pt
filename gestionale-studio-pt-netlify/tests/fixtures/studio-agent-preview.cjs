'use strict';

const ledger=require('../../app/calendario-studio/js/package-ledger');
const version='2026-11-29T09:00:00.000Z';
const seededDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const daysFrom=(value,days)=>new Date(Date.parse(value+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
const clone=structuredClone;

function initialState(date=seededDate()) {
  const packageStart=daysFrom(date,-14);
  const paid=ledger.recordPayment({packageStart,sessionsTotal:10,importo:360,statoPagamento:'Da pagare'},{},
    {amount:240,date:packageStart,method:'Bonifico'},{idFactory:()=> 'incasso-prova-ada'}).client;
  return {first:daysFrom(date,1),destination:daysFrom(date,3),followup:daysFrom(date,4),
    clients:[{id:'pt-test-ada',nome:'Ada',cognome:'Prova',active:true,stato_abbonamento:'Attivo',pt_assegnato:'staff_1',
      nascita:'1992-03-12',package_start:packageStart,sessions_total:paid.sessionsTotal,importo:paid.importo,
      stato_pagamento:paid.statoPagamento,notes:paid.notes}],
    operators:[{id:'staff_1',operator_id:'staff_1',nome:'Direzione',cognome:'Prova',active:true,system_roles:['PT','owner']}],
    appointments:[{id:'test-lesson',date:daysFrom(date,1),start_time:'09:00:00',service_id:'pt11',status:'prenotato',
      operator_id:'staff_1',client_ids:['pt-test-ada'],duration_min:60,buffer_min:0,notes:'[CICLO-PACCHETTO-ID prova]'}],
    programs:[{id:'pt-test-base',cliente_id:'pt-test-ada',data:{name:'Blocco base',giorni:[{nome:'Giorno A',esercizi:[{nome:'Squat',serie:3,ripetizioni:8}]}]},updated_at:version},
      {id:'pt-test-strength',cliente_id:'pt-test-ada',data:{name:'Blocco forza',giorni:[{nome:'Giorno A',esercizi:[{nome:'Stacco',serie:4,ripetizioni:5}]}]},updated_at:version}],
    currentPrograms:[{cliente_id:'pt-test-ada',program_id:'pt-test-base'}],
    acquisitions:[{id:'acq-test-irene',nome:'Irene',cognome:'Prova',stato:'Da contattare',followup:null,updated_at:version,impressioni:''},
      {id:'acq-test-nutrition',nome:'Contatto',cognome:'Nutrizione',stato:'Da contattare',followup:null,updated_at:version,impressioni:'[ACQUISIZIONE_SEZIONE] Nutrizione'}],
  };
}

const matches=(row,key,value)=>{
  if(value.startsWith('eq.'))return String(row[key])===value.slice(3);
  if(value.startsWith('neq.'))return String(row[key])!==value.slice(4);
  if(value.startsWith('gte.'))return String(row[key])>=value.slice(4);
  if(value.startsWith('lte.'))return String(row[key])<=value.slice(4);
  if(value.startsWith('cs.'))return JSON.parse(value.slice(3)).every(item=>row[key]?.includes(item));
  if(value.startsWith('in.('))return value.slice(4,-1).split(',').includes(row[key]);
  throw Error('Filtro sintetico non supportato.');
};

function makeFixture({readState,writeState,expectedToken}={}) {
  let memory=initialState();
  readState||=async()=>clone(memory);
  writeState||=async change=>change(memory);
  const tableKeys={clients:'clients',acquisizioni:'acquisitions',appointments:'appointments',operators:'operators',
    operator_effective_roles:'operators',operator_availability:null};
  function invalid(message,status=409){throw Object.assign(Error(message),{status,statusCode:status});}

  async function database(table,{query='',method='GET',body}={}) {
    if(method==='GET'&&Object.hasOwn(tableKeys,table)){
      const state=await readState();
      const params=new URLSearchParams(query);
      const only=[...params].filter(([key])=>!['order','offset','limit','select'].includes(key));
      const start=Number(params.get('offset')||0),limit=Number(params.get('limit')||500);
      return clone((state[tableKeys[table]]||[]).filter(row=>only.every(([key,value])=>matches(row,key,value))).slice(start,start+limit));
    }
    if(table==='rpc/studio_write_acquisition'&&body?.p_actor_id==='staff_1'&&body.p_actor_role==='owner'&&body.p_method==='PATCH'){
      return writeState(state=>{
        const contact=state.acquisitions.find(item=>item.id===body.p_id);
        if(!contact||contact.updated_at!==body.p_expected_updated_at)invalid('Contatto cambiato.');
        if(Object.keys(body.p_payload).join()!=='followup')invalid('Campo non ammesso.',400);
        contact.followup=body.p_payload.followup;
        contact.updated_at=new Date().toISOString();
        return [clone(contact)];
      });
    }
    if(table==='rpc/calendar_audit_write'&&body?.p_actor_id==='staff_1'&&body.p_actor_role==='owner'&&body.p_operation==='save'){
      return writeState(state=>{
        const {appointment,expected}=body.p_payload;
        const row=state.appointments.find(item=>item.id===appointment.id);
        if(!row||JSON.stringify(row)!==JSON.stringify(expected))invalid('Appuntamento cambiato.');
        Object.assign(row,appointment);
        return {appointment:clone(row)};
      });
    }
    invalid('Operazione esclusa dal banco di prova.',403);
  }

  async function requestPT(token,body) {
    if(expectedToken&&token!==expectedToken)invalid('Sessione sintetica non valida.',401);
    if(body.action==='set_current_program')return writeState(state=>{
      const program=state.programs.find(item=>item.id===body.programId&&!item.data?.archived);
      if(!program||!state.clients.some(client=>client.id===program.cliente_id&&client.pt_assegnato==='staff_1'))invalid('Scheda non assegnata.',403);
      state.currentPrograms.find(row=>row.cliente_id===program.cliente_id).program_id=program.id;
      return {success:true,currentProgramId:program.id};
    });
    if(body.action!=='client_snapshot'&&body.action!=='bootstrap')invalid('Lettura Portale PT esclusa dal banco di prova.',400);
    const state=await readState();
    return {...state,sessionHistoryVisible:true,sessionRecords:[],loadHistory:[]};
  }

  const provider=async()=>invalid('Registro esterno escluso dal banco di prova.',403);
  return {database,requestPT,readState,writeState,provider};
}

module.exports={initialState,makeFixture};
