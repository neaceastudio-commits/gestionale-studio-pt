'use strict';
const {authenticatedOperator,supabaseRequest:db,loadOperatorDirectory} = require('./lib/pt-auth');
const monitor = require('./lib/pt-monitor');
const {PROGRAM_SELECT,programSummary} = require('./lib/pt-navigation');
const headers = {'Content-Type':'application/json','Cache-Control':'no-store'};
const reply = (statusCode,body) => ({statusCode,headers,body:JSON.stringify(body)});
const fail = (message,statusCode=400) => {throw Object.assign(Error(message),{statusCode});};
async function pages(table,query,order='id.asc') {
  const rows=[];
  for(let offset=0;;offset+=500){
    const page=await db(table,`?select=${query}&order=${order}&limit=500&offset=${offset}`);
    if(!Array.isArray(page)) fail('Lettura incompleta del monitoraggio.',503);
    rows.push(...page);if(page.length<500)return rows;
  }
}
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\x00-\x1f]/.test(value);
function eventsPayload(events) {
  if(!Array.isArray(events) || !events.length || events.length>50)fail('Segnalazioni non valide.');
  return events.map(e=>{
    if(!uuid(e.id) || !uuid(e.device_id) || !identifier(e.client_id) || !identifier(e.program_id) || !identifier(e.request_key) ||
      !['program','session'].includes(e.kind) || !['pending','failed','verified'].includes(e.status) || !['write','read','local'].includes(e.stage) ||
      !['','network','server','conflict','validation','unconfirmed','local_storage'].includes(e.error_code || '') ||
      (e.kind==='session' && !identifier(e.appointment_id)) || (e.kind==='program' && e.appointment_id))fail('Segnalazione non valida.');
    return Object.fromEntries(['id','device_id','client_id','program_id','request_key','kind','status','stage'].map(k=>[k,e[k]]).concat([['appointment_id',e.appointment_id || ''],['error_code',e.status==='failed' ? e.error_code || 'unconfirmed' : '']]));
  });
}
async function ingest(actor,events) {
  const clean=eventsPayload(events),accepted=[],rejected=[];
  // Only the signed actor can report. Validate each client/appointment rather
  // than trusting author IDs or client names carried by the browser queue.
  const clients=new Map();
  for(const e of clean) {
    const clientId=e.client_id;
    try {
      if(!clients.has(clientId))clients.set(clientId,await db('clients',`?select=id,pt_assegnato&id=eq.${encodeURIComponent(clientId)}&limit=1`));
      const rows=clients.get(clientId);
      if(!rows?.length)fail('Cliente non disponibile.',403);
      if(e.kind==='program' && rows[0].pt_assegnato!==actor.id) {
        const previous=await db('pt_save_monitor_attempts',`?select=client_id,program_id&actor_id=eq.${encodeURIComponent(actor.id)}&device_id=eq.${encodeURIComponent(e.device_id)}&kind=eq.program&request_key=eq.${encodeURIComponent(e.request_key)}&limit=1`);
        if(!previous?.some(p=>p.client_id===clientId&&p.program_id===e.program_id))fail('Segnalazione fuori dal tuo ambito.',403);
      }
      if(e.kind==='session') {
        const appointments=await db('appointments',`?select=id,operator_id,client_ids&id=eq.${encodeURIComponent(e.appointment_id)}&limit=1`);
        const previous=appointments?.[0]?.operator_id===actor.id && appointments[0].client_ids?.includes(clientId);
        if(!previous) {
          const saved=await db('pt_session_records',`?select=id&appointment_id=eq.${encodeURIComponent(e.appointment_id)}&cliente_id=eq.${encodeURIComponent(clientId)}&operator_id=eq.${encodeURIComponent(actor.id)}&limit=1`);
          if(!saved?.length)fail('Segnalazione fuori dal tuo ambito.',403);
        }
      }
      accepted.push(e);
    }catch(error){if(error.statusCode===403)rejected.push(e.id);else throw error;}
  }
  if(accepted.length)await db('rpc/pt_report_save_monitor','',{method:'POST',body:{p_actor_id:actor.id,p_events:accepted}});
  return {acknowledged:accepted.map(e=>e.id),rejected};
}
async function overview(input) {
  const range=monitor.period(input.period),since=monitor.shift(range.from,-1)+'T00:00:00Z';
  const [clients,operators,programRows,currentPrograms,appointments,records,attempts]=await Promise.all([
    pages('clients','id,nome,cognome,pt_assegnato,active,stato_abbonamento'),
    loadOperatorDirectory(),
    pages('schede_allenamento',PROGRAM_SELECT+',workouts:data->pt_studio_state->workoutSessions,legacy_workouts:data->studio_state->workoutSessions,workout_dates:data->pt_studio_state->workoutDates,legacy_workout_dates:data->studio_state->workoutDates'),
    pages('pt_client_current_programs','cliente_id,program_id','cliente_id.asc'),
    pages('appointments',`id,client_ids,operator_id,service_id,date,start_time,status,notes&service_id=in.(pt11,pt12)&date=gte.${range.from}&date=lte.${range.to}`),
    pages('pt_session_records','id,appointment_id,cliente_id,operator_id,program_id,status:data->>status,updated_at'),
    pages('pt_save_monitor_attempts',`*&or=(status.neq.verified,and(failed_at.not.is.null,verified_at.gte.${since}))`,'updated_at.desc,actor_id.asc,device_id.asc,kind.asc,request_key.asc'),
  ]);
  const programs=programRows.map(row=>{
    const p=programSummary(row),studio=row.data?.pt_studio_state||row.data?.studio_state||{};
    // programSummary uses creation as an assignment fallback for navigation.
    // Monitoring must distinguish an actual assignment date from that fallback.
    p.data.assigned_at=row.state_assigned_at||row.legacy_assigned_at||row.assigned_at||studio.meta?.assignedAt||row.data?.assigned_at||'';
    p.data.pt_studio_state={meta:{name:p.data.name,assignedAt:p.data.assigned_at},workoutSessions:row.workouts||row.legacy_workouts||studio.workoutSessions||{},workoutDates:row.workout_dates||row.legacy_workout_dates||studio.workoutDates||{}};return p;
  });
  return monitor.summarize({clients,operators,programs,currentPrograms,appointments,records,attempts,range});
}
exports.handler=async event=>{
  if(event.httpMethod!=='POST')return reply(405,{error:'Metodo non consentito.'});
  try {
    const token=String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i,'');
    const actor=await authenticatedOperator(token);
    if(!actor)return reply(401,{error:'Accesso PT richiesto.'});
    let input;try{input=JSON.parse(event.body || '{}');}catch(_){return reply(400,{error:'Richiesta non valida.'});}
    if(input.action==='events'){const result=await ingest(actor,input.events);return reply(result.rejected.length&&!result.acknowledged.length?403:200,result);}
    if(input.action!=='overview')return reply(400,{error:'Azione non valida.'});
    if(!monitor.allowed(actor))return reply(403,{error:'Monitoraggio riservato alla Direzione Gianluca.'});
    return reply(200,await overview(input));
  }catch(error){
    return reply(error.statusCode || 503,{error:error.statusCode ? error.message : 'Monitoraggio non disponibile: impossibile confermare la lettura dei dati. Riprova.'});
  }
};
exports.eventsPayload=eventsPayload;
