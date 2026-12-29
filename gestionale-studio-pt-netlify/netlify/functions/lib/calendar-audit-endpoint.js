'use strict';
const crypto=require('node:crypto');
const {authenticate,db}=require('./calendar-audit-auth');
const {all}=require('./studio-private-read.cjs');
const calendarRevision=require('./calendar-write-revision.cjs');
const calendarWrites=new Set(['client_transfer','join_pair_sessions','reactivate_pair','package_schedule','regenerate_pt_schedule','save','preview_recovery','cancel_and_recover','client_lifecycle','plan_pair_solo','delete','availability','client','operator','assignment','client_group','renew_pt_pair','save_pair_client','correct_pt_sessions','set_client_share','expected_renewals','rinnovi_v2','pt_payments']);
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS'},body:JSON.stringify(body)});

function agendaDay(value) {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
 const day = new Date(`${value}T00:00:00Z`);
 return Number.isFinite(+day) && day.toISOString().slice(0,10) === value ? +day : NaN;
}

async function studioAgenda(actor, payload) {
 const {firstDay,lastDay} = payload || {};
 const first = agendaDay(firstDay), last = agendaDay(lastDay);
 if (!Number.isFinite(first + last) || last < first || last - first >= 7 * 86400000) {
  return reply(400,{error:'Seleziona un intervallo valido, fino a sette giorni'});
 }
 const query = new URLSearchParams([
  ['select','id,date,start_time,duration_min,service_id,operator_id,status,client_ids'],
  ['date',`gte.${firstDay}`], ['date',`lte.${lastDay}`],
  ['status','neq.annullato'], ['order','date.asc,start_time.asc,id.asc'],
 ]);
 const rows = await all(db,'appointments',query);
 const appointments = rows.filter(row => row.operator_id !== actor.id).map(row => ({
  id:row.id, date:row.date, startTime:row.start_time.slice(0,5), durationMin:row.duration_min,
  serviceId:row.service_id, operatorId:row.operator_id, status:row.status,
  participantCount:Array.isArray(row.client_ids) ? new Set(row.client_ids).size : 0,
 }));
 return reply(200,{appointments});
}

exports.createHandler=(source,{ownerOnly=false,enforceCalendarRevision=true}={})=>async event=>{
 if(event.httpMethod==='OPTIONS')return reply(204,{});
 if(event.httpMethod!=='POST')return reply(405,{error:'Metodo non consentito'});
 try{
  const input=JSON.parse(event.body||'{}');const actor=await authenticate(input.accessToken);
  if(!actor)return reply(401,{error:'Rientra dal Portale con una sessione verificata'});
  if(ownerOnly && actor.role!=='owner')return reply(403,{error:'Operazione riservata alla Direzione'});
  if(input.operation==='session')return reply(200,{success:true,actor,...(source==='calendar'?{calendarRevision}:{})});
  if(input.operation==='studio_agenda'){
   if(source!=='calendar'||ownerOnly||actor.role!=='pt')return reply(403,{error:'Agenda Studio riservata ai PT con accesso al Calendario'});
   try { return await studioAgenda(actor,input.payload); }
   catch { return reply(503,{error:'Agenda Studio non disponibile'}); }
  }
  if(input.operation==='fixed_schedule_variations'){
   if(source!=='calendar'||ownerOnly||!['owner','pt'].includes(actor.role))return reply(403,{error:'Avvisi riservati alla Direzione e al PT assegnato'});
   const {firstDay,lastDay}=input.payload||{};
   const first=agendaDay(firstDay),last=agendaDay(lastDay);
   if(!Number.isFinite(first+last)||last<first||last-first>=7*86400000)return reply(400,{error:'Seleziona un intervallo valido, fino a sette giorni'});
   try {
    const variations=await require('./calendar-fixed-schedule.cjs').readVariations(db,actor,{firstDay,lastDay});
    return reply(200,{variations});
   } catch { return reply(503,{error:'Avvisi orari fissi non disponibili'}); }
  }
  // Reject older open tabs before any write, including their lossy client fallback.
  // This is protocol compatibility, not authorization: identity is checked above.
  if(enforceCalendarRevision && source==='calendar' && calendarWrites.has(input.operation) && input.calendarRevision!==calendarRevision) {
   return reply(409,{error:'Il Calendario è stato aggiornato. Ricarica la pagina prima di salvare: nessuna modifica è stata applicata.',code:'CALENDAR_RELOAD_REQUIRED',calendarRevision});
  }
  if(['client_shares','set_client_share'].includes(input.operation)){
   if(source!=='calendar'||actor.role!=='owner'||actor.id!=='staff_1')return reply(403,{error:'Condivisione riservata al proprietario dal Calendario'});
   const payload=input.payload||{};const clientId=String(payload.clientId||'').trim();
   if(!clientId)return reply(400,{error:'Seleziona un cliente'});
   if(input.operation==='client_shares'){
    const [shares,operators,clients]=await Promise.all([
     db('pt_client_shares',{query:'?select=operator_id,active&cliente_id=eq.'+encodeURIComponent(clientId)}),
     db('operator_effective_roles',{query:'?select=operator_id,nome,cognome,system_roles,legacy_roles&active=eq.true'}),
     db('clients',{query:'?select=id,pt_assegnato&id=eq.'+encodeURIComponent(clientId)})]);
    if(!clients.length)return reply(404,{error:'Cliente non trovato'});
    return reply(200,{shares,referent:clients[0].pt_assegnato,operators:operators.filter(o=>[...(o.system_roles||[]),...(o.legacy_roles||[])].some(r=>['pt','personal_trainer','personal trainer'].includes(String(r).toLowerCase()))).map(o=>({id:o.operator_id,name:[o.nome,o.cognome].filter(Boolean).join(' ')}))});
   }
   if(typeof payload.active!=='boolean'||!payload.operatorId)return reply(400,{error:'Seleziona il PT e la condivisione'});
   return reply(200,await db('rpc/pt_set_client_share',{method:'POST',body:{p_actor_id:actor.id,p_cliente_id:clientId,p_operator_id:payload.operatorId,p_active:payload.active,p_request_id:crypto.randomUUID()}}));
  }
  if(input.operation==='client_transfer'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Trasferimento riservato alla Direzione dal Calendario'});
   const {action,clientId,previousTrainerId,trainerId,effectiveDate,requestId}=input.payload||{};
   const validId=value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=120;
   const validSchedule=validId(trainerId)&&(previousTrainerId===null||validId(previousTrainerId))&&
    typeof effectiveDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)&&
    typeof requestId==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId);
   if(!validId(clientId)||!['status','schedule'].includes(action)||action==='schedule'&&!validSchedule){
    return reply(400,{error:'Seleziona cliente, nuovo PT e decorrenza'});
   }
   return reply(200,await db('rpc/calendar_pt_client_transfer',{method:'POST',body:{
    p_actor_id:actor.id,p_request_id:action==='schedule'?requestId:null,
    p_payload:action==='schedule'?{action,clientId,previousTrainerId,trainerId,effectiveDate}:{action,clientId},
   }}));
  }
  if(input.operation==='join_pair_sessions'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Conversione sedute riservata alla Direzione dal Calendario'});
   const {requestId,clients,expectedAppointments,preview}=input.payload||{};
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId||'')||typeof preview!=='boolean'||!Array.isArray(clients)||clients.length!==2||clients.some(c=>!c?.id||typeof c.expectedUpdatedAt!=='string')||!Array.isArray(expectedAppointments)||expectedAppointments.length<1||expectedAppointments.length>100)return reply(400,{error:'Selezione delle sedute condivise non valida'});
   return reply(200,await db('rpc/calendar_join_pair_sessions',{method:'POST',body:{p_actor_id:actor.id,p_request_id:requestId,p_payload:{clients,expectedAppointments},p_preview:preview}}));
  }
  if(input.operation==='reactivate_pair'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Riattivazione coppia riservata alla Direzione dal Calendario'});
   const {requestId,clientId,partnerId,expectedUpdatedAt,partnerExpectedUpdatedAt}=input.payload||{};
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId||'')||!clientId||!partnerId||clientId===partnerId||typeof expectedUpdatedAt!=='string'||typeof partnerExpectedUpdatedAt!=='string')return reply(400,{error:'Seleziona e verifica la coppia prima di confermare'});
   return reply(200,await db('rpc/calendar_reactivate_pair',{method:'POST',body:{p_actor_id:actor.id,p_request_id:requestId,p_payload:{clientId,partnerId,expectedUpdatedAt,partnerExpectedUpdatedAt}}}));
  }
  if(input.operation==='client_lifecycle'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Sospensione e riattivazione riservate alla Direzione'});
   const {clientId,action,status,expectedUpdatedAt,expectedAppointments}=input.payload||{};
   if(typeof clientId!=='string'||!clientId||!['archive','reactivate'].includes(action)||typeof expectedUpdatedAt!=='string'||
    action==='archive'&&(!['Ibernato','Non rinnova','Eliminato'].includes(status)||!Array.isArray(expectedAppointments)))return reply(400,{error:'Operazione cliente non valida'});
   return reply(200,await db('rpc/calendar_client_lifecycle',{method:'POST',body:{p_actor_id:actor.id,p_request_id:crypto.randomUUID(),p_payload:{clientId,action,status,expectedUpdatedAt,expectedAppointments}}}));
  }
  if(input.operation==='client_group'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Gruppi riservati alla Direzione'});
   const p=input.payload||{};
   if(!p.clientId||![null,'regular','occasional'].includes(p.group)||![null,'regular','occasional'].includes(p.expectedGroup))return reply(400,{error:'Gruppo cliente non valido'});
   return reply(200,await db('rpc/calendar_set_client_group',{method:'POST',body:{p_actor_id:actor.id,p_client_id:p.clientId,p_group:p.group,p_expected_group:p.expectedGroup,p_request_id:crypto.randomUUID()}}));
  }
  if(input.operation==='rinnovi_v2'){
   if(source!=='calendar'||actor.role!=='owner'||!process.env.RENEWAL_APPROVER_ID||actor.id!==process.env.RENEWAL_APPROVER_ID)return reply(403,{error:'Riservato alla Direzione'});
   if(process.env.CALENDAR_RENEWALS_V2!=='enabled')return reply(409,{error:'Nuova gestione non attiva. Usa Rinnovi previsti.'});
   if(require('./servizio.cjs').enabled()&&input.payload?.id&&['conferma','attiva','si','confermaPosti','attivaPosti'].includes(input.payload.op))
    await require('./servizio.cjs').connect(db,actor.id).protect(actor.id,input.payload.id);
   return reply(200,await require('./rinnovi-v2.cjs').handle(db,actor.id,input.payload));
  }
  if(input.operation==='expected_renewals'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Rinnovi riservati alla Direzione'});
   const output=await require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID,scope:["split","exceptionStatus"].includes(input.payload?.action)?JSON.parse(process.env.RENEWAL_EXCEPTION_SCOPE||"null"):null}).handle(actor.id,input.payload||{});
   if(['list','refresh'].includes(input.payload?.action)&&process.env.CALENDAR_RENEWALS_V2==='enabled'&&actor.id===process.env.RENEWAL_APPROVER_ID)
   {
    output.hasCycles=true;
    if(require('./servizio.cjs').enabled())output.reviews=await require('./servizio.cjs').connect(db,actor.id).cards(actor.id);
   }
   return reply(200,output);
  }
  if(input.operation==='save_pair_client'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Associazione riservata alla Direzione'});
   return reply(200,await db('rpc/calendar_save_pair_client',{method:'POST',body:{p_actor_id:actor.id,p_request_id:crypto.randomUUID(),p_payload:input.payload||{}}}));
  }
  if(input.operation==='pt_payments'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Pagamenti riservati alla Direzione'});
   const payload=input.payload||{};
   if(!['list','register','void'].includes(payload.action)||!/^\d{4}-\d{2}-01$/.test(payload.period||''))return reply(400,{error:'Mese o azione non validi'});
   return reply(200,await db('rpc/calendar_pt_payments',{method:'POST',body:{p_actor_id:actor.id,p_operation:payload.action,p_payload:payload}}));
  }
  if(input.operation==='package_schedule'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Cambio orari riservato alla Direzione dal Calendario'});
   const {requestId,preview,...payload}=input.payload||{};
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId||'')||typeof preview!=='boolean'||!payload.clientId||!Array.isArray(payload.slots)||!Array.isArray(payload.clients)||!Array.isArray(payload.expectedAppointments))return reply(400,{error:'Anteprima degli orari non valida'});
   return reply(200,await db('rpc/calendar_package_schedule',{method:'POST',body:{p_actor_id:actor.id,p_request_id:requestId,p_payload:payload,p_preview:preview}}));
  }
  if(input.operation==='regenerate_pt_schedule'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Rigenerazione riservata alla Direzione dal Calendario'});
   const {requestId,clientId,fromDate,slots,preview,previewToken}=input.payload||{};
   if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId||'')||
    typeof clientId!=='string'||!clientId||clientId.length>150||!/^\d{4}-\d{2}-\d{2}$/.test(fromDate||'')||
    !Array.isArray(slots)||slots.length<1||slots.length>7||typeof preview!=='boolean'||
    !preview&&!/^[0-9a-f]{32}$/.test(previewToken||''))return reply(400,{error:'Anteprima della rigenerazione non valida'});
   return reply(200,await db('rpc/calendar_regenerate_pt_schedule',{method:'POST',body:{
    p_actor_id:actor.id,p_request_id:requestId,p_payload:{clientId,fromDate,slots,...(preview?{}:{previewToken})},p_preview:preview
   }}));
  }
  if(input.operation==='plan_pair_solo'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Recuperi individuali riservati alla Direzione dal Calendario'});
   const {requestId,clients,appointments,suspendedPartnerId}=input.payload||{};
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId||'')||!Array.isArray(clients)||clients.length!==1||!Array.isArray(appointments)||appointments.length<1||appointments.length>100||typeof suspendedPartnerId!=='string'||!suspendedPartnerId)return reply(400,{error:'Anteprima recuperi individuali non valida'});
   return reply(200,await db('rpc/calendar_plan_pair_solo',{method:'POST',body:{p_actor_id:actor.id,p_request_id:requestId,p_payload:{mode:'pair_solo',clients,appointments,suspendedPartnerId}}}));
  }
  if(input.operation==='renew_pt_pair'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Rinnovo coppia riservato alla Direzione dal Calendario'});
   const {requestId,...payload}=input.payload||{};
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId||'')||!Array.isArray(payload.clients)||payload.clients.length!==2||!Array.isArray(payload.appointments)||payload.appointments.length<1||payload.appointments.length>100)return reply(400,{error:'Anteprima rinnovo non valida'});
   if(payload.clients.some(c=>c?.renewal!=null))return reply(409,{error:'Per il rinnovo usa la riserva singola'});
   return reply(200,await db('rpc/calendar_renew_pt_pair',{method:'POST',body:{p_actor_id:actor.id,p_request_id:requestId,p_payload:payload}}));
  }
  if(input.operation==='correct_pt_sessions'){
   if(source!=='calendar'||actor.role!=='owner')return reply(403,{error:'Correzione sedute riservata alla Direzione dal Calendario'});
   const changes=input.payload?.changes;
   if(!Array.isArray(changes)||changes.length<1||changes.length>100)return reply(400,{error:'Seleziona da 1 a 100 sedute'});
   return reply(200,await db('rpc/calendar_correct_pt_sessions',{method:'POST',body:{p_actor_id:actor.id,p_request_id:crypto.randomUUID(),p_changes:changes}}));
  }
  if(input.operation==='preview_recovery'||input.operation==='cancel_and_recover'||source==='calendar'&&input.operation==='save'&&input.payload?.appointment?.status==='annullato'&&input.payload?.expected?.status!=='annullato'&&['pt11','pt12','circuit'].includes(input.payload?.expected?.service_id)){
   if(source!=='calendar')return reply(403,{error:'Recupero disponibile dal Calendario'});
   const expected=input.payload?.expected;
   if(!expected?.id||!['pt11','pt12','circuit'].includes(expected.service_id))return reply(400,{error:'Seleziona una seduta del pacchetto da recuperare'});
   const preview=input.operation==='preview_recovery';
   if(preview || input.payload.confirmation!==undefined){
    const confirmation=preview ? null : input.payload.confirmation;
    if(!preview && (!confirmation || !Array.isArray(confirmation.moves) ||
       confirmation.moves.length>100 || (!confirmation.existing && confirmation.source!==expected.id)))
      return reply(400,{error:'Riapri l’anteprima del recupero'});
    return reply(200,await db('rpc/calendar_recovery_plan',{method:'POST',body:{
      p_actor_id:actor.id,p_actor_role:actor.role,p_expected:expected,p_confirmation:confirmation
    }}));
   }
   return reply(200,await db('rpc/calendar_cancel_and_recover',{method:'POST',body:{p_actor_id:actor.id,p_actor_role:actor.role,p_request_id:crypto.randomUUID(),p_expected:expected}}));
  }
  if(input.operation==='list'){
   if(actor.role!=='owner')return reply(403,{error:'Registro riservato alla Direzione'});
   return reply(200,await db('rpc/calendar_audit_read',{method:'POST',body:{p_actor_id:actor.id,p_filters:input.filters||{}}}));
  }
  if(!['save','delete','availability','client','operator','assignment'].includes(input.operation))return reply(400,{error:'Operazione non valida'});
  const payload={...(input.payload||{})};
  if(input.operation==='client' && Array.isArray(payload.rows) && payload.rows.some(row=>Object.hasOwn(row||{},'client_group')))return reply(403,{error:'Usa la gestione gruppi riservata alla Direzione'});
  // JSON null is not SQL NULL: omit the absent optimistic-lock snapshot on create.
  if(input.operation==='save'&&source==='calendar'&&actor.role==='owner'&&actor.id===process.env.RENEWAL_APPROVER_ID&&process.env.CALENDAR_RENEWALS_V2==='enabled'&&payload.expected?.status==='prenotato'&&payload.appointment?.status==='prenotato'&&payload.expected.date<payload.appointment.date&&payload.expected.service_id==='pt11'&&!payload.expected.notes?.includes('[RINNOVO-PREVISTO ')){
   const service=require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID})
   const list=await service.handle(actor.id,{action:'list'})
   const linked=list.proposals.find(p=>p.client_ids.includes(payload.expected.client_ids[0])&&p.nativeLast===payload.expected.date&&p.scheduled?.some(a=>a.date<=payload.appointment.date))
   if(linked){
    const conflict=linked.scheduled.filter(a=>a.date<=payload.appointment.date)
    return reply(409,{error:'La nuova fine del ciclo incontra le riserve del '+conflict.map(x=>x.date).join(', ')+'. Apri Rinnovi previsti e verifica la decorrenza prima di spostare la seduta.'})
   }
  }
  if(input.operation==='save' && payload.expected===null)delete payload.expected;
  const result=await db('rpc/calendar_audit_write',{method:'POST',body:{p_actor_id:actor.id,p_actor_role:actor.role,p_source:source,p_request_id:crypto.randomUUID(),p_operation:input.operation,p_payload:payload}});
  if(input.operation==='save'&&source==='calendar'&&actor.role==='owner'&&actor.id===process.env.RENEWAL_APPROVER_ID&&
     payload.expected?.status==='prenotato'&&payload.expected.id===result?.appointment?.id&&['pt11','pt12'].includes(result?.appointment?.service_id)){
   try{
    const service=require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID});
    return reply(200,await service.afterLesson(actor.id,result));
   }catch{return reply(200,{...result,renewalState:'review',warnings:[...(Array.isArray(result.warnings)?result.warnings:[]),'Seduta salvata. Verifica il rinnovo.']})}
  }
  return reply(200,result);
 }catch(error){return reply(error.status===403?403:409,{error:error.message||'Salvataggio non eseguito'})}
};
