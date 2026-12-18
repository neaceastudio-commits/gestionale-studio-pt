'use strict';
const session = require('./pt-session-metadata');
const {visibleClient} = require('./pt-client-scope');
const OWNER_EMAIL = 'nutrizione.gianlucapirisi@gmail.com';
const allowed = actor => actor?.accessLevel === 'owner' && String(actor.email || '').trim().toLowerCase() === OWNER_EMAIL;
const dateKey = value => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
const shift = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0,10);
function period(value = 'today', now = new Date()) {
  if (!['today','yesterday','7','30'].includes(value)) throw Object.assign(Error('Periodo non valido.'),{statusCode:400});
  const today = dateKey(now), end = value === 'yesterday' ? shift(today,-1) : today;
  return {from:value === '7' ? shift(today,-6) : value === '30' ? shift(today,-29) : end,to:end,today};
}
const trainerId = client => client.pt_assegnato || client.trainer_id || client.operator_id || '';
const fullName = row => [row?.nome,row?.cognome].filter(Boolean).join(' ');
const programData = row => row.data || {};
const newest = rows => [...rows].sort((a,b) => (Date.parse(b.updated_at)||0)-(Date.parse(a.updated_at)||0) || String(b.id||'').localeCompare(String(a.id||'')))[0];
function programResults(programs) {
  const results=new Map();
  for(const p of programs) {
    const studio=programData(p).pt_studio_state||programData(p).studio_state||{};
    for(const [sheet,weeks] of Object.entries(studio.workoutSessions||{}))for(const [week,w] of Object.entries(weeks||{})) {
      if(!w?.completedAt || !Number.isFinite(Date.parse(w.completedAt)))continue;
      const date=studio.workoutDates?.[sheet]?.[week]||dateKey(w.completedAt),key=JSON.stringify([p.cliente_id,date]);
      const rows=results.get(key)||[];
      rows.push({id:p.id,updated_at:p.updated_at||w.completedAt,completedAt:w.completedAt});results.set(key,rows);
    }
  }
  return results;
}
function summarize({clients,operators,programs,currentPrograms,appointments,records,attempts,range,now = new Date()}) {
  const localTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hour12:false}).format(now);
  const people = new Map(operators.map(op => [op.operator_id || op.id,fullName(op)]));
  const names = new Map(clients.map(c => [c.id,fullName(c)]));
  const pointers = new Map(currentPrograms.map(p => [p.cliente_id,p.program_id]));
  const daysSince=value=>value&&Number.isFinite(Date.parse(value))?Math.max(0,Math.round((Date.parse(range.today+'T12:00:00Z')-Date.parse(dateKey(value)+'T12:00:00Z'))/86400000)):null;
  const programRows = clients.filter(visibleClient).map(client => {
    const all = programs.filter(p => p.cliente_id === client.id && programData(p).archived !== true);
    const current = all.find(p => p.id === pointers.get(client.id)) || [...all].sort((a,b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || b.id.localeCompare(a.id))[0];
    const data = current ? programData(current) : {}, meta = (data.pt_studio_state || data.studio_state || {}).meta || {};
    return {clientId:client.id,client:fullName(client),operatorId:trainerId(client),operator:people.get(trainerId(client)) || 'Non assegnato',
      count:all.length,programId:current?.id || '',name:meta.name || data.name || '',
      assignedAt:meta.assignedAt || data.assigned_at || current?.created_at || '',createdAt:current?.created_at || '',updatedAt:current?.updated_at || '',
      assignmentRecorded:!!(meta.assignedAt||data.assigned_at),daysSinceCreation:daysSince(current?.created_at),daysSinceUpdate:daysSince(current?.updated_at)};
  });
  const incidents = attempts.filter(a => a.status !== 'verified').map(a => ({...a,client:names.get(a.client_id) || 'Cliente non più presente',operator:people.get(a.actor_id) || 'PT non più attivo',
    state:a.status === 'failed' ? 'problem' : Date.parse(now)-Date.parse(a.updated_at)>120000 ? 'unconfirmed' : 'pending'}));
  const recovered=attempts.filter(a=>a.status==='verified'&&a.failed_at&&a.verified_at&&dateKey(a.verified_at)>=range.from&&dateKey(a.verified_at)<=range.to).map(a=>({...a,client:names.get(a.client_id)||'Cliente non più presente',operator:people.get(a.actor_id)||'PT non più attivo'}));
  const sessions = [],results=programResults(programs),dayAppointments=new Map();
  // Count all eligible appointments, even later today, before matching a result
  // without appointment identity. A single result must never certify two visits.
  for(const a of appointments)if(['pt11','pt12'].includes(a.service_id))for(const id of a.client_ids||[]) {
    if(!['prenotato','fatto'].includes(session.status(a,id)))continue;
    const key=JSON.stringify([id,a.date]),ids=dayAppointments.get(key)||new Set();ids.add(a.id);dayAppointments.set(key,ids);
  }
  for (const appointment of appointments) {
    if (!['pt11','pt12'].includes(appointment.service_id) || appointment.date < range.from || appointment.date > range.to || appointment.date > range.today) continue;
    if(appointment.date===range.today && String(appointment.start_time || '').slice(0,5)>localTime)continue;
    for (const clientId of appointment.client_ids || []) {
      const attendance = session.status(appointment,clientId);
      if (!['prenotato','fatto'].includes(attendance)) continue;
      const linkedRecords=records.filter(r=>r.appointment_id===appointment.id&&r.cliente_id===clientId),record=newest(linkedRecords);
      const problem=incidents.find(a=>a.kind==='session'&&a.appointment_id===appointment.id&&a.client_id===clientId);
      const key=JSON.stringify([clientId,appointment.date]),result=newest(results.get(key)||[]),unique=dayAppointments.get(key)?.size===1;
      const draft=record&&(record.status==='draft'||record.data?.status==='draft');
      const state=problem?'app_problem':record?(draft?'draft':'saved'):result?(unique?'saved':'review'):attendance!=='fatto'?'attendance':'missing';
      const saveSource=record?'record':result?'program':'',savedById=record?.operator_id||'';
      sessions.push({appointmentId:appointment.id,clientId,client:names.get(clientId) || 'Cliente non più presente',operatorId:appointment.operator_id,operator:people.get(appointment.operator_id) || 'PT non più attivo',date:appointment.date,time:appointment.start_time,state,
        savedAt:record?.updated_at||result?.updated_at||'',previousSaved:linkedRecords.some(r=>r.status!=='draft'&&r.data?.status!=='draft')||!!result,
        saveSource,savedById,savedBy:savedById?people.get(savedById)||'PT non più presente':'',programId:record?.program_id||result?.id||'',
        linkStatus:record?'linked':result?(unique?'date_match':'ambiguous'):'',attendancePending:attendance!=='fatto',
        reason:record?(savedById!==appointment.operator_id?'Salvataggio di un PT diverso da quello in agenda.':''):result?(unique?'Risultati presenti per la data della seduta; collegamento per cliente e giorno.':'Risultati presenti nella scheda; più sedute nello stesso giorno: collegamento da verificare.'):'',issue:problem?.error_code || ''});
    }
  }
  sessions.sort((a,b) => b.date.localeCompare(a.date) || String(b.time).localeCompare(String(a.time)) || a.client.localeCompare(b.client,'it'));
  return {range,checkedAt:now.toISOString(),programs:programRows,sessions,incidents,recovered,
    totals:{clients:programRows.length,withoutProgram:programRows.filter(p => !p.programId).length,saved:sessions.filter(s=>s.state==='saved').length,missing:sessions.filter(s=>s.state==='missing').length,draft:sessions.filter(s=>s.state==='draft').length,review:sessions.filter(s=>s.state==='review').length,attendance:sessions.filter(s=>s.state==='attendance').length,problems:incidents.length}};
}
module.exports = {allowed,period,summarize,dateKey,shift,trainerId};
