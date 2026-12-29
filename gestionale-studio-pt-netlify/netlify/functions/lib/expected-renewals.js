function unavailable(rows,date,s){
 const min=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
 return rows.some(a=>{
 if((a.service_id??a.serviceId)!=='blocco'||a.status==='annullato'||a.date!==date||(a.operator_id??a.operatorId)!==s.operatorId)return false
 const t=min(a.start_time??a.startTime),end=t+Number(a.duration_min??a.durationMin),start=min(s.time)
 if(!Number.isFinite(end)||end<=t)throw Error('Blocco non valido')
 return t<start+Number(s.duration)&&end>start
 })
}

'use strict';
const crypto = require('node:crypto');
const packages = require('./apple-calendar-package');
const session = require('./pt-session-metadata');
const weekly = require('../../../app/calendario-studio/js/package-schedule');
const DAYS = ['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
const active = c => c && c.active !== false && !/ibern|non\s+rinnova|eliminat/i.test(c.stato_abbonamento || '');
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date());
const plus = (date,n) => new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const key = link => `${link.id||link.cycleId||''}|${link.start||''}`;
const tag = p => `[RINNOVO-PREVISTO ${p.id}]`;
function cycleScope(clients,proposals,rows,appointments){
 const issues={},history=[],byId=new Map(clients.map(c=>[c.id,c]))
 function check(c){
  const blocks=String(c.notes||'').split('[NEACEA-PACKAGE-LEDGER-V1]').length-1
  const cycles=ledger(c).cycles
  if(blocks>1||blocks&&!cycles.length)throw Error('Registro cicli incompleto o duplicato.')
  const open=cycles.filter(x=>!x.closedAt)
  if(cycles.length&&open.length!==1)throw Error('Serve un solo ciclo aperto. Verifica le chiusure.')
  const ctx=packages.context(c,[])
  if(open.length&&(!open[0].id||!open[0].startDate||cycles.filter(x=>x.id===ctx.id).length!==1))throw Error('Identificativo o data del ciclo mancanti o duplicati.')
  exact(ctx.start)
  return ctx
 }
 const contexts=new Map()
 for(const c of clients)if(active(c)&&(c.package_types?.some(t=>/^PT 1:[12]$/.test(t))||rows.some(l=>l.client_id===c.id))){
  try{contexts.set(c.id,check(c))}catch(e){issues[c.id]=e instanceof SyntaxError?'Registro cicli illeggibile.':e.message}
 }
 const current=[]
 for(const p of proposals){
  const live=['pending','confirmed'].includes(p.state)
  const relevant=[],past=[]
  for(const id of p.client_ids){
   if(p.retired.includes(id)||!contexts.has(id))continue
   const ctx=contexts.get(id),spec=(Array.isArray(p.plan?.clients)?p.plan.clients:[]).filter(x=>x?.id===id)
   const links=rows.filter(l=>l.proposal_id===p.id&&l.client_id===id&&!l.retired_at)
   const src=spec[0]?.source,ref=links[0]?.source_key
   if(links.length!==1||spec.length!==1||!ref||src&&key(src)!==ref){
    if(live)issues[id]='Riferimento al ciclo mancante o discordante. Verifica il pacchetto di origine prima di rinnovare.'
    continue
   }
   if(ref===key(ctx)){
    if(live&&!src)issues[id]='Riferimento al ciclo mancante nella proposta. Verifica il pacchetto di origine prima di rinnovare.'
    relevant.push(id);continue
   }
   const [old,date,...extra]=ref.split('|')
   try{exact(date);if(!old||extra.length||date>=ctx.start||old&&old===ctx.id)throw Error()
    past.push(id);if(live)history.push({client:id,start:date,service:p.plan.serviceId})
   }catch{if(live)issues[id]='Data o identificativo del rinnovo incompatibili con il ciclo aperto.'}
  }
  if(!relevant.length)continue
  if(relevant.length===1 && p.state==='confirmed' && p.plan.serviceId==='pt12' && p.client_ids.length===2 && !p.retired.length){
   const id=relevant[0],c=byId.get(id),peer=byId.get(p.client_ids.find(x=>x!==id))
   const cancelled=appointments.filter(a=>a.notes?.includes(tag(p)))
   const matches=rows.filter(l=>l.proposal_id===p.id&&!l.retired_at)
   if(c.active===true && c.pt_partner_id==null && c.package_types?.length===1 && c.package_types[0]==='PT 1:1' &&
      peer&&!active(peer)&&!clients.some(o=>o.pt_partner_id===id) &&
      matches.length===2 && matches.some(l=>l.client_id===peer.id) &&
      p.plan.clients.length===2 && p.plan.clients.some(x=>x.id===peer.id) &&
      cancelled.length===12 && cancelled.every(a=>a.status==='annullato'&&a.service_id==='pt12'&&JSON.stringify(a.client_ids)===JSON.stringify(p.client_ids))){
    current.push({...p,recoveryFor:id,excludedIds:[peer.id]})
    continue
   }
  }
  if(live)for(const id of relevant){
   const c=byId.get(id)
   if(relevant.length!==p.client_ids.length)issues[id]='Il secondo profilo è inattivo, separato o su un ciclo diverso. Verifica il legame corrente.'
   else if(!c.package_types?.includes(c.pt_partner_id?'PT 1:2':'PT 1:1')||c.package_types.includes(c.pt_partner_id?'PT 1:1':'PT 1:2')||p.plan.serviceId!==(c.pt_partner_id?'pt12':'pt11')||c.pt_partner_id&&!relevant.includes(c.pt_partner_id))issues[id]='Il rinnovo del ciclo attuale ha un pacchetto o partecipanti diversi. Verifica il legame prima di procedere.'
  }
  current.push({...p,excludedIds:p.client_ids.filter(id=>!relevant.includes(id))})
 }
 for(const id of contexts.keys())if(current.filter(p=>['pending','confirmed'].includes(p.state)&&p.client_ids.includes(id)&&!p.excludedIds.includes(id)).length>1)issues[id]='Più rinnovi aperti sul ciclo corrente.'
 return {issues,history,current}
}
function ledger(c) {
 const raw=String(c.notes||'').match(/\[NEACEA-PACKAGE-LEDGER-V1\]\s*([\s\S]*?)\s*\[\/NEACEA-PACKAGE-LEDGER-V1\]/)?.[1];
 return raw?JSON.parse(raw):{version:1,cycles:[]};
}
function stop(reason){throw Error('Quadro pacchetto → Orari abituali: '+reason)}
function exact(day){
 if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||plus(day,0)!==day)stop('data non valida');
}
function shape(slots){
 if(!Array.isArray(slots)||slots.some(x=>typeof x.time!=='string'))stop('orari mancanti');
 weekly.validate('2026-01-01',slots,'2026-01-01');
 if(slots.some(s=>!Number.isInteger(s.duration)||s.duration<15||s.duration>240||s.duration%15))stop('durata da verificare');
 return JSON.stringify(slots.map(({day,time,duration})=>[day,time,duration]).sort((a,b)=>a[0]-b[0]));
}
// Set only in the owner activation path. Never use a missing ledger to generate dates.
const verifiedSource=Symbol('source checked for booked PT');
function packageSlots(c,date){
 if(c[verifiedSource]){
  const source=c[verifiedSource];
  const saved=JSON.parse(c.notes.split('[NEACEA-SCHEDULE-V1]')[1].split('[/NEACEA-SCHEDULE-V1]')[0]);
  if(!saved.cycle||saved.cycle.start!==source.start||saved.cycle.cycleId&&saved.cycle.cycleId!==source.archiveId)stop('Orari riferiti a un altro ciclo');
  const slots=weekly.at(c,date);
  if(!Array.isArray(slots)||slots.some(x=>x.duration!=null&&x.duration!==60))stop('orari mancanti');
  return slots.map(({day,time})=>({day,time,duration:60}));
 }
 const notes=c.notes||'';
 if(notes.split('[NEACEA-PACKAGE-LEDGER-V1]').length!==2||notes.split('[/NEACEA-PACKAGE-LEDGER-V1]').length!==2)stop('registro pacchetto assente o ambiguo');
 const current=ledger(c).cycles.filter(z=>!z.closedAt);
 if(current.length!==1||!current[0].id)stop('pacchetto non univoco');
 const duration=c.legacyRenewalDuration ? current[0].sessionDurationMin : 60;
 if(!Number.isInteger(duration)||duration<15||duration>240||duration%15)stop('proposta precedente da verificare');
 const raw=JSON.parse(notes.split('[NEACEA-SCHEDULE-V1]')[1].split('[/NEACEA-SCHEDULE-V1]')[0]);
 if(!raw.cycle||raw.cycle.cycleId!==current[0].id||raw.cycle.start!==current[0].startDate)stop('orari di un altro pacchetto');
 const list=weekly.at(c,date);
 if(!Array.isArray(list)||c.legacyRenewalDuration&&list.some(x=>'duration' in x&&x.duration!==duration))stop('orari o durata discordanti');
 const pattern=raw.patterns.filter(x=>x.from<=date).sort((a,b)=>a.from.localeCompare(b.from)).at(-1)
 return list.map(({day,time})=>{
  const tr=pattern?.slots?.find(x=>x.day===day&&x.time===time)?.operatorId
  return {day,time,duration,...(tr?{operatorId:tr}:{})}
 });
}
function strictPlan(cs,start,count){
 exact(start);
 if(![1,2].includes(cs.length)||cs.some(c=>!active(c))||new Set(cs.map(c=>c.id)).size!==cs.length)stop('partecipanti non validi');
 if(cs.some((c,i)=>cs.length===2?c.pt_partner_id!==cs[1-i].id:c.pt_partner_id||c.package_types?.includes('PT 1:2')))stop('coppia incompleta');
 if(!Number.isInteger(count)||count<1||count>100)stop('numero lezioni da verificare');
 let signature,operator,slots;
 const changes=new Set();
 for(const c of cs){
  const notes=String(c.notes||'');
  if(notes.split('[NEACEA-SCHEDULE-V1]').length!==2||notes.split('[/NEACEA-SCHEDULE-V1]').length!==2||notes.split('[NEACEA-PACKAGE-LEDGER-V1]').length>2)stop('orari assenti o ambigui');
  const cycles=ledger(c).cycles,open=cycles.filter(x=>!x.closedAt);
  if(cycles.length&&open.length!==1)stop('ciclo ambiguo');
  const op=open[0]?.operatorId||c.pt_assegnato;
  if(!op||operator&&operator!==op)stop('PT mancante o discordante');
  operator=op;
  const patterns=weekly.patterns(c);
  if(new Set(patterns.map(p=>p.from)).size!==patterns.length)stop('decorrenza ambigua');
  for(const p of patterns){exact(p.from);if(p.from>start)changes.add(p.from)}
  if(!patterns.some(p=>p.from!=='0001-01-01'&&p.from<=start))stop('nessuna decorrenza esplicita valida');
  slots=packageSlots(c,start);
  const current=JSON.stringify([shape(slots),slots.map(x=>x.operatorId||operator)]);
  if(signature&&signature!==current)stop('orari della coppia discordanti');
  signature=current;
 }
 let current=slots
 for(let n=0,i=0;n<count;i++){
  if(i>=730)stop('periodo troppo lungo')
  const date=plus(start,i)
  if(changes.has(date))current=atDate(cs,date,operator)
  if(current.some(s=>s.day===new Date(date).getUTCDay()))n++
 }
 return slots.map(({day,time,duration,operatorId})=>({day,time,operatorId:operatorId||operator,duration}));
}
function atDate(cs,date,operatorId){
 const first=packageSlots(cs[0],date),sig=shape(first)
 if(cs.some(c=>shape(packageSlots(c,date))!==sig))stop('orari della coppia discordanti nel periodo')
 return first.map(s=>({operatorId,...s}))
}
function periods(cs,start,slots){
 const dates=[...new Set(cs.flatMap(c=>weekly.patterns(c).map(p=>p.from)).filter(d=>d>start))].sort()
 return dates.map(from=>({from,slots:atDate(cs,from,slots[0].operatorId)}))
}
function selected(plan,date){
 return (plan.periods||[]).filter(p=>p.from<=date).at(-1)?.slots||plan.slots

}
function validatePlan(p,cs,rows){
 if(p.plan.fixedMinutes!==60)cs=cs.map(c=>({...c,legacyRenewalDuration:true}));
 const plan=p.plan;
 if(p.client_ids.length!==cs.length||new Set(p.client_ids).size!==cs.length||plan.issue||plan.clients.length!==cs.length||plan.serviceId!==(cs.length===2?'pt12':'pt11')||new Set(plan.clients.map(c=>c.id)).size!==cs.length)stop('proposta incompleta');
 for(const spec of plan.clients){
  const c=cs.find(x=>x?.id===spec.id);
  if(!c||!p.client_ids.includes(c.id)||!spec.source||key(spec.source)!==key(packages.context(c,[]))||spec.sessions!==plan.clients[0].sessions)stop('ciclo o partecipanti discordanti');
 }
 if(p.state==='confirmed'&&plan.renewalHours&&plan.serviceId==='pt11'){
  for(const a of rows.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)))){
   exact(a.date);
   if(a.date<plan.startDate||a.duration_min!==60||a.operator_id!==cs[0].pt_assegnato||a.client_ids?.length!==1||a.client_ids[0]!==cs[0].id)stop('Controlla operatore, durata e decorrenza delle riserve');
  }
  return;
 }
 const expected=strictPlan(cs,plan.startDate,plan.clients[0].sessions);
 if(plan.choice!=null&&(!Array.isArray(plan.choice)||!plan.choice.length||new Set(plan.choice).size!==plan.choice.length||plan.choice.some(d=>!expected.some(s=>s.day===d))))stop('seleziona almeno una fascia valida')
 const wanted=periods(cs,plan.startDate,expected)
 if(JSON.stringify((plan.periods||[]).map(x=>[x.from,shape(x.slots),x.slots.map(s=>s.operatorId)]))!==JSON.stringify(wanted.map(x=>[x.from,shape(x.slots),x.slots.map(s=>s.operatorId)])))stop('periodi obsoleti')
 if(shape(plan.slots)!==shape(expected)||plan.slots.some(s=>s.operatorId!==expected.find(e=>e.day===s.day)?.operatorId))stop('proposta incompatibile');
 for(const a of rows.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)))){
  exact(a.date);
  if(plan.choice&&!plan.choice.includes(new Date(a.date).getUTCDay())||a.date<plan.startDate||!selected(plan,a.date).some(s=>s.day===new Date(a.date).getUTCDay()&&s.time===a.start_time.slice(0,5)&&s.duration===a.duration_min)||cs.some(c=>shape(packageSlots(c,a.date))!==shape(selected(plan,a.date))))stop('date presenti incompatibili');
 }
}
// Derive a comparison from the current cycle. No writes on list, review or refresh.
function ordinaryEnd(group,agenda){
 const dates=group.map(c=>{
  const rows=agenda.filter(a=>a.client_ids?.includes(c.id)&&['pt11','pt12'].includes(a.service_id)&&!a.notes?.includes('[RINNOVO-PREVISTO '));
  const ctx=packages.context(c,[]);
  return rows.filter(a=>a.status!=='annullato'&&!a.notes?.includes('[RECUPERO-DA ')&&!a.id?.startsWith('recovery_')&&packages.inCycle(a,ctx))
   .map(a=>a.date).sort().at(-1);
 });
 return dates.filter(Boolean).sort().at(-1);
}
// A busy date remains an explicit open decision. Never fill it with a later date.
function availableRows(plan,rows,agenda,closed){
 const free=[],issues=[]
 const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
 for(const a of rows){
  const lo=minutes(a.start_time),hi=lo+a.duration_min
  const collisions=agenda.filter(b=>b.status!=='annullato'&&b.date===a.date&&b.id!==a.id&&
   minutes(b.start_time)<hi&&lo<minutes(b.start_time)+Number(b.duration_min)+Number(b.buffer_min||0))
  const absent=closed.days.includes(a.date)||closed.ranges.some(([d,tr,l,h])=>d===a.date&&(!tr||tr===a.operator_id)&&l<hi&&lo<h)
  const other=collisions.find(b=>b.client_ids?.some(id=>a.client_ids.includes(id)))||
    collisions.find(b=>b.operator_id===a.operator_id)
  const safety=Math.min(6,Number(process.env.CALENDAR_ROOM_SAFETY)||6)
  const planned=Math.min(safety,Number(process.env.CALENDAR_ROOM_PLANNED)||safety)
  const peak=Math.max(...[lo,...collisions.map(x=>minutes(x.start_time)).filter(t=>t>=lo)].map(t=>collisions.reduce((load,x)=>
    load+(minutes(x.start_time)<=t&&t<minutes(x.start_time)+Number(x.duration_min)+Number(x.buffer_min||0)?({pt11:1,pt12:2,circuit:x.client_ids?.length}[x.service_id]||0):0),a.client_ids.length)))
  const reason=peak>safety?'Limite di sicurezza':peak>planned?'Capienza prevista raggiunta':absent?'Trainer assente o chiusura':agendaConflict(a,collisions)||(other?'Trainer impegnato':'')
  if(!reason){free.push(a);continue}
  issues.push({date:a.date,time:a.start_time.slice(0,5),trainer:a.operator_id,reason,
    other:other?{id:other.id,trainer:other.operator_id,time:other.start_time.slice(0,5),duration:other.duration_min}:null})
 }
 if(issues.length)plan.openDates=issues
 else delete plan.openDates
 return free
}
function agendaConflict(row,agenda){
 const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
 const start=minutes(row.start_time),end=start+row.duration_min;
 const busy=agenda.filter(a=>a.status!=='annullato'&&a.date===row.date).map(a=>{
  const lo=minutes(a.start_time),finish=lo+Number(a.duration_min);
  return {a,lo,finish,hi:finish+Number(a.buffer_min||0)};
 }).filter(x=>x.lo<end&&x.hi>start);
 if(busy.some(({a})=>a.client_ids?.some(id=>row.client_ids.includes(id))))return 'Cliente occupato';
 if(busy.some(({a})=>a.service_id==='blocco'&&(!a.operator_id||a.operator_id===row.operator_id)))return 'Fascia bloccata';
 for(const at of [start,...busy.map(x=>x.lo).filter(t=>t>start)]){
  const concurrent=busy.filter(x=>x.lo<=at&&x.hi>at),same=concurrent.filter(x=>x.a.operator_id===row.operator_id);
  if(same.length>1||same.some(x=>x.finish<=start||x.a.service_id!=='pt11'||row.service_id!=='pt11'))return 'Trainer occupato';
  const load=concurrent.reduce((n,{a})=>n+({pt11:1,pt12:2,circuit:a.client_ids?.length}[a.service_id]||0),0);
  if(load+row.client_ids.length>6)return 'Capienza sala da verificare';
 }
 return '';
}
// Include linked individual recoveries, never extend the shared end for a single partner.
function dueEnd(group,agenda){
 const ordinary=ordinaryEnd(group,agenda)
 if(!ordinary||group.length!==1)return ordinary
 const c=group[0],ctx=packages.context(c,[])
 return agenda.filter(a=>a.status!=='annullato'&&a.service_id==='pt11'&&a.client_ids?.includes(c.id)&&
  !a.notes?.includes('[RINNOVO-PREVISTO ')&&(a.id?.startsWith('recovery_')||a.notes?.includes('[RECUPERO-DA '))&&packages.inCycle(a,ctx))
  .reduce((end,a)=>a.date>end?a.date:end,ordinary)
}
function firstRegular(group,last){
 for(let i=1;i<=730;i++){
  const d=plus(last,i)
  if(packageSlots(group[0],d).some(s=>s.day===new Date(d+'T12:00Z').getUTCDay()))return d
 }
 stop('controlla gli orari abituali')
}
function alignment(p,s,day=today()){
 if(!p||!['pending','confirmed'].includes(p.state)||p.retired?.length||p.recoveryFor||p.excludedIds?.length||
   p.plan.issue||p.plan.pendingReplan||p.plan.skipDay||!['pt11','pt12'].includes(p.plan.serviceId)||
   s.links?.some(l=>l.proposal_id===p.id&&(l.split_start||l.skip_day||l.retired_at)))return null;
 try{
  const group=p.client_ids.map(id=>s.clients.find(c=>c.id===id));
  if(group.some(c=>!active(c)||s.issues?.[c.id]))return null;
  const ordinary=ordinaryEnd(group,s.appointments)
  const last=dueEnd(group,s.appointments);
  if(!last)return null;
  const start=last>ordinary?firstRegular(group,last):last>=day?plus(last,1):day;
  const held=s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p))).sort((a,b)=>(a.date+a.start_time).localeCompare(b.date+b.start_time));
  if(held.some(a=>a.status!=='prenotato'||a.date<day))return null;
  if(start===p.plan.startDate)return null;
  let changedSchedule=false;
  try{validatePlan(p,group,held)}catch(e){
   // A previous reservation is evidence of its actual date, even if the weekly pattern changed.
   if(!held.length||held.some(a=>a.service_id!==p.plan.serviceId||a.client_ids.length!==group.length||group.some(c=>!a.client_ids.includes(c.id))))throw e;
   changedSchedule=true;
  }
  const count=p.plan.clients[0].sessions;
  const slots=strictPlan(group,start,count);
  const next={...p.plan,startDate:start,slots,periods:periods(group,start,slots),fixedMinutes:60};
  const rows=plan=>appointmentsFor({...p,plan},[],plan.startDate,group,s.appointments);
  const compact=a=>({date:a.date,time:a.start_time.slice(0,5)});
  const before=(held.length?held:rows(p.plan)).map(compact);
  const others=s.appointments.filter(a=>!a.notes?.includes(tag(p)));
  const after=rows(next).map(a=>({...compact(a),conflict:agendaConflict(a,others)}));
  if(!changedSchedule&&before.length===after.length&&before.every((x,i)=>x.date===after[i].date&&x.time===after[i].time))return null;
  const manual=!!p.plan.manualStart;
  const allow=p.plan.individual===true&&p.state==='pending'&&!held.length&&!manual&&!after.some(x=>x.conflict);
  const result={last,start,before,after,manual,changedSchedule,held:held.length,confirmed:p.state==='confirmed',allow};
  if(allow)result.check=crypto.createHash('sha256').update(JSON.stringify([p.id,p.version,p.plan.startDate,result])).digest('hex');
  return result;
 }catch{return {warning:'Controlla ciclo, giorni scelti e orari con decorrenza. Date salvate invariate.'}}
}
function infer(clients,appointments,day=today()) {
 const primary=clients[0], sid=clients.length===2?'pt12':'pt11';
 const histories=clients.map(c=>({c,ctx:packages.context(c,[])}));
 const last=ordinaryEnd(clients,appointments)||day;
 let slots=[],windows=[],issue='',notice='';
 try{slots=strictPlan(clients,plus(last>=day?last:plus(day,-1),1),Number(primary.sessions_total));windows=periods(clients,plus(last>=day?last:plus(day,-1),1),slots);}
 catch(e){issue=e.message;}
 return {fixedMinutes:60,serviceId:sid,startDate:plus(last>=day?last:plus(day,-1),1),slots,periods:windows,issue,notice,
  clients:histories.map(({c,ctx})=>({id:c.id,source:{cycleId:ctx.id,start:ctx.start},cycleId:'expected_'+crypto.randomUUID().replaceAll('-',''),sessions:Number(c.sessions_total),amount:Number(c.importo)||0}))};
}
function appointmentsFor(p,existing=[],day=today(),group,agenda=[],closed=null) {
 if(!group)stop('verifica del quadro necessaria');
 // Replanning replaces future reservations and retains completed lessons.
 // Validate the previous plan in handle and the resulting dates below.
 const proposal={...p,client_ids:p.client_ids||group.map(c=>c.id)};
 validatePlan(proposal,group,p.state==='pending'?existing.filter(a=>a.status!=='prenotato'):existing);
 const plan=p.plan;
 if(plan.issue)return [];
 if(!/^\d{4}-\d{2}-\d{2}$/.test(plan.startDate)||!Array.isArray(plan.slots)||!plan.slots.length||plan.slots.length>7)throw Error('Completa la decorrenza e i giorni della proposta');
 if(new Set(plan.slots.map(s=>Number(s.day))).size!==plan.slots.length)throw Error('Scegli giorni distinti');
 for(const s of plan.slots)if(!Number.isInteger(Number(s.day))||s.day<0||s.day>6||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)||!s.operatorId||!Number.isInteger(Number(s.duration))||s.duration<15||s.duration>240||s.duration%15)throw Error('Orario, PT o durata non validi');
 for(const c of plan.clients)if(!Number.isInteger(c.sessions)||c.sessions<1||c.sessions>100||!Number.isFinite(c.amount)||c.amount<0)throw Error('Numero lezioni o importo non valido');
 if(plan.clients.length===2&&plan.clients[0].sessions!==plan.clients[1].sessions)throw Error('La proposta condivisa richiede lo stesso numero di lezioni; i residui precedenti restano separati');
 const count=plan.clients[0].sessions, kept=existing.filter(a=>a.status!=='prenotato'&&a.status!=='annullato');
 if(count<kept.length)throw Error('Non puoi eliminare lezioni già svolte');
 const reusable=existing.filter(a=>a.status==='prenotato').sort(packages.order||((a,b)=>(a.date+a.start_time).localeCompare(b.date+b.start_time)));
 const result=[...kept];
 for(let i=0;i<730&&result.length<count;i++){
  const date=plus(plan.startDate,i),slot=selected(plan,date).find(s=>Number(s.day)===new Date(date+'T12:00:00Z').getUTCDay());
  if(slot&&closed){
   const [h,m]=slot.time.split(':').map(Number),start=60*h+m
   if(closed.days.includes(date)||closed.ranges.some(([d,op,lo,hi])=>d===date&&(!op||op===slot.operatorId)&&lo<start+Number(slot.duration)&&start<hi))continue
  }
  if(date===plan.skipDay)continue;if(slot&&unavailable(agenda,date,slot))continue;if(!slot||plan.choice&&!plan.choice.includes(slot.day)||date<day||kept.some(a=>a.date===date))continue;
  const participants=Object.fromEntries(plan.clients.map(c=>[c.id,{cycleId:c.cycleId,start:plan.startDate,status:'prenotato'}]));
  const notes=[tag(p),'Rinnovo previsto — da confermare',`[NEACEA-PT-SESSION-V1]${JSON.stringify({version:1,rateCents:plan.serviceId==='pt12'?1500:1000,participants})}[/NEACEA-PT-SESSION-V1]`].join('\n');
  result.push({id:null,service_id:plan.serviceId,client_ids:plan.clients.map(c=>c.id),operator_id:slot.operatorId,date,start_time:slot.time,duration_min:Number(slot.duration),buffer_min:0,status:'prenotato',notes});
 }
 if(result.length!==count)throw Error('Non sono disponibili abbastanza date nel periodo della proposta');
 // Keep identifiers on dates that survive the edit before moving any other booking.
 if(plan.serviceId==='pt11')for(const row of result.filter(x=>x.id===null)){
  const i=reusable.findIndex(a=>a.date===row.date&&a.start_time.slice(0,5)===row.start_time&&a.operator_id===row.operator_id&&a.duration_min===row.duration_min);
  if(i>=0)row.id=reusable.splice(i,1)[0].id;
 }
 for(const row of result)if(row.id===null)row.id=reusable.shift()?.id||'expected_'+crypto.randomUUID().replaceAll('-','');
 validatePlan(proposal,group,result);
 return result;
}
function activationClients(p,clients,appointments) {
 validatePlan(p,clients,appointments);
 const h=p.plan.renewalHours;
 const selectedSlots=h?h.slots.map(x=>({...x,duration:60,operatorId:clients[0].pt_assegnato})):p.plan.slots.filter(s=>!p.plan.choice||p.plan.choice.includes(s.day))
 const now=new Date().toISOString();
 return p.plan.clients.map(spec=>{
  const c=clients.find(c=>c.id===spec.id),l=ledger(c);const prev=[...l.cycles].reverse().find(x=>!x.closedAt);
  if(prev){prev.closedAt=now;prev.sessionsRemainingAtClose=Number(c.sessions_remaining);prev.sessionsCompletedAtClose=Number(c.sessions_total)-Number(c.sessions_remaining);prev.sessionsScheduledAtClose=0;}
  else l.cycles.push({id:c[verifiedSource]?.archiveId||'legacy_'+spec.id+'_'+spec.source.start,startDate:spec.source.start,legacy:true,source:'legacy',closedAt:now,sessionsTotal:Number(c.sessions_total),sessionsRemainingAtClose:Number(c.sessions_remaining),amount:Number(c.importo)||0,openingPaidAmount:c.stato_pagamento==='Pagato'?Number(c.importo)||0:0,legacyPaymentStatus:c.stato_pagamento,payments:[]});
  const used=appointments.filter(a=>a.status!=='annullato'&&(session.status(a,c.id)==='fatto'||p.plan.serviceId==='pt12'&&session.status(a,c.id)==='noshow')).length;
  l.cycles.push({id:spec.cycleId,source:'renewal',sessionDurationMin:h?60:selectedSlots[0].duration,legacy:false,startDate:p.plan.startDate,createdAt:now,closedAt:'',sessionsTotal:spec.sessions,amount:spec.amount,openingPaidAmount:0,payments:[],frequency:(h?.frequency||selectedSlots.length)+'x settimana',days:selectedSlots.map(s=>DAYS[s.day]),time:selectedSlots[0]?.time||'',operatorId:selectedSlots[0]?.operatorId||c.pt_assegnato,note:'Rinnovo previsto confermato dalla Direzione'});l.updatedAt=now;l.createdAt||=now;
  const rawSchedule=c.notes.split('[NEACEA-SCHEDULE-V1]')[1]?.split('[/NEACEA-SCHEDULE-V1]')[0];
  const currentSchedule=rawSchedule?JSON.parse(rawSchedule):null;
  const nextSchedule=h?(currentSchedule&&{...currentSchedule,cycle:{cycleId:spec.cycleId,start:p.plan.startDate}}):{version:1,cycle:{cycleId:spec.cycleId,start:p.plan.startDate},patterns:[{from:p.plan.startDate,slots:selectedSlots.map(({day,time,duration,operatorId})=>({day,time,duration,...(operatorId!==c.pt_assegnato?{operatorId}:{})}))},...currentSchedule.patterns.filter(z=>z.from>p.plan.startDate)]};
  const clean=String(c.notes||'').replace(/\[NEACEA-PACKAGE-LEDGER-V1\][\s\S]*?\[\/NEACEA-PACKAGE-LEDGER-V1\]/g,'').replace(/\[CICLO-PACCHETTO\s+[^\]]+\]/g,'').trim();
  return {id:c.id,expectedUpdatedAt:c.updated_at,patch:{id:c.id,notes:weekly.strip(clean)+(nextSchedule?'\n[NEACEA-SCHEDULE-V1]'+JSON.stringify(nextSchedule)+'[/NEACEA-SCHEDULE-V1]':'')+'\n[NEACEA-PACKAGE-LEDGER-V1]\n'+JSON.stringify(l)+'\n[/NEACEA-PACKAGE-LEDGER-V1]',sessions_total:spec.sessions,sessions_remaining:Math.max(0,spec.sessions-used),package_start:p.plan.startDate,data_conferma:p.plan.startDate,package_frequency:(h?.frequency||selectedSlots.length)+'x settimana',giorni_settimana:h?.mode==='keep'?c.giorni_settimana:selectedSlots.map(s=>DAYS[s.day]),importo:spec.amount,stato_pagamento:'Da pagare'}};
 });
}
// Review only. A reserved date can differ from the recurring template.
// Never infer a new pattern, generate sessions, or grant activation here.
function reviewConfirmed(snapshot,input){
 const p=snapshot.proposals.find(x=>x.id===input.id);
 if(!p||p.state!=='confirmed'||p.version==null||p.version!==input.version)
  throw Error('Rinnovo cambiato o non disponibile. Riapri la proposta.');
 if(p.recoveryFor||p.retired.length||p.plan.individual||p.client_ids.some(id=>snapshot.issues[id]))
  throw Error('Verifica separata richiesta per questo ciclo.');
 const group=p.client_ids.map(id=>snapshot.clients.find(c=>c.id===id));
 if(!group.every(active)||!['pt11','pt12'].includes(p.plan.serviceId))
  throw Error('Verifica i partecipanti del rinnovo.');
 const rows=snapshot.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)));
 const booked=rows.filter(a=>a.status==='prenotato');
 const messages=['Prenotazioni collegate: '+booked.length+'.'];
 if(!rows.length)messages.push('Nessuna seduta valida collegata.');
 if(group.some(c=>c.sessions_remaining!==0))messages.push('Verifica il saldo del ciclo precedente.');
 const day=today();
 if(group.some(c=>snapshot.appointments.some(a=>a.status==='prenotato'&&a.date>=day&&
   a.client_ids?.includes(c.id)&&packages.inCycle(a,packages.context(c,[])))))
  messages.push('Il ciclo precedente ha ancora prenotazioni aperte.');
 if(!p.plan.renewalHours&&group.some(c=>!weekly.patterns(c).length))messages.push('Orari abituali del ciclo precedente assenti. Verifica le date del rinnovo.');
 const exceptions=[];
 for(const a of booked){
  exact(a.date);
  const t=String(a.start_time||'').slice(0,5);
  const match=p.plan.renewalHours||selected(p.plan,a.date)?.some(slot=>slot.day===new Date(a.date).getUTCDay()&&
   slot.time===t&&slot.duration===a.duration_min&&slot.operatorId===a.operator_id&&
   (!p.plan.choice||p.plan.choice.includes(slot.day)));
  if(!match||a.date<p.plan.startDate)exceptions.push(a.date.split('-').reverse().join('/')+' '+t);
 }
 if(exceptions.length)messages.push('Fuori schema: '+exceptions.sort().join(', ')+'.');
 if(booked.length)messages.push('In agenda · '+booked.map(a=>a.date+' '+a.start_time.slice(0,5)).sort().map(x=>x.slice(0,10).split('-').reverse().join('/')+' '+x.slice(11)).join(', ')+'.');
 messages.push('Verifica in sola lettura. Nessuna attivazione o registrazione di incasso durante la verifica.');
 return {message:messages.join(' '),readyForCheck:p.plan.serviceId==='pt11'&&group[0].sessions_remaining===0&&rows.length===booked.length&&booked.length>0&&booked.length===p.plan.clients[0].sessions&&!messages.some(x=>x.includes('prenotazioni aperte'))};
}
// Read-only projection. No verdict is used by confirm, activation, editing or booking.
const oldIdIssue='Identificativo o data del ciclo mancanti o duplicati.'
const peerIssue='Il secondo profilo è inattivo, separato o su un ciclo diverso. Verifica il legame corrente.'
const reviewMessages={
 covered:'Date già riservate e verificate. Il ciclo storico resta separato.',
 conflict:'Conflitto tra prenotazioni. Verifica le date prima di procedere.',
 review:'Prenotazioni esistenti da verificare. Conserva le date fino alla decisione.'
}
function reconcile(p,s,proof,asOf){
 if(!proof||proof.rev!==p.version||!Number.isInteger(p.version)||!Object.hasOwn(reviewMessages,proof.verdict)||
  p.retired.length||p.plan?.issue||!['pending','confirmed'].includes(p.state))return
 const ids=p.client_ids,kind=p.plan.serviceId
 if(!['pt11','pt12'].includes(kind)||ids.length!==(kind==='pt11'?1:2)||new Set(ids).size!==ids.length||
  !Array.isArray(p.plan.clients)||p.plan.clients.length!==ids.length||Object.keys(proof.sources||{}).length!==ids.length)return
 const group=ids.map(id=>s.clients.find(c=>c.id===id))
 let legacy=false
 for(const [i,c] of group.entries()){
  if(!active(c)||!c.package_types?.includes(kind==='pt11'?'PT 1:1':'PT 1:2')||
    c.package_types.includes(kind==='pt11'?'PT 1:2':'PT 1:1')||(c.pt_partner_id||null)!==(ids[1-i]||null))return
  const issue=s.issues[c.id]
  if(issue&&issue!==oldIdIssue&&issue!==peerIssue)return
  const ctx=packages.context(c,[]),src=proof.sources[c.id],spec=p.plan.clients.find(z=>z.id===c.id)
  if(!src||!spec?.source||typeof src.cycleId!=='string'||ctx.id!==src.cycleId||ctx.start!==src.start||
    spec.source.cycleId!==ctx.id||spec.source.start!==ctx.start||!Number.isInteger(spec.sessions)||spec.sessions<1||
    spec.sessions!==p.plan.clients[0].sessions)return
  exact(ctx.start)
  // Absent historical metadata is admissible only for a proven reservation.
  // Never downgrade malformed, duplicated or contradictory metadata.
  const notes=String(c.notes||'')
  for(const name of ['PACKAGE-LEDGER','SCHEDULE']){
   const head='[NEACEA-'+name+'-V1]',tail='[/NEACEA-'+name+'-V1]'
   const parts=notes.split(head)
   if(parts.length>2||parts.length!==notes.split(tail).length)return
   if(parts.length===2){
    if(!parts[1].includes(tail))return
    if(name==='SCHEDULE'){
     let history
     try{history=JSON.parse(parts[1].split(tail)[0])}catch{return}
     if(!Array.isArray(history?.patterns)||!history.patterns.length||
        history.cycle?.start!==ctx.start||history.cycle?.cycleId!==ctx.id)return
    }
   }
  }
  const links=s.refs.filter(l=>l.proposal_id===p.id&&l.client_id===c.id&&!l.retired_at)
  if(links.length!==1||links[0].source_key!==key(ctx))return
  if(issue===oldIdIssue){
   const cycles=ledger(c).cycles
   if(cycles.filter(z=>z.id==='').length!==1||!cycles.some(z=>!z.closedAt&&z.legacy===true&&z.id===''&&z.startDate===ctx.start))return
   legacy=true
  }
 }
 if(ids.some(id=>s.issues[id]===peerIssue)&&!legacy)return
 const rows=s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)))
 if(rows.length!==p.plan.clients[0].sessions||new Set(rows.map(a=>a.date)).size!==rows.length||
  !rows.every(a=>a.status==='prenotato'&&a.date>=asOf&&a.duration_min===60&&a.service_id===kind&&
    JSON.stringify(a.client_ids)===JSON.stringify(ids)&&a.operator_id))return
 if(!legacy){
  try{validatePlan(p,group,s.appointments);return}
  catch(e){if(!['orari assenti o ambigui','registro pacchetto assente o ambiguo'].some(v=>e.message==='Quadro pacchetto → Orari abituali: '+v))return}
 }
 return proof.verdict
}

function createService({db,approverId,scope}) {
 const rpc=(actor,action,payload)=>db('rpc/calendar_expected_renewal',{method:'POST',body:{p_actor_id:actor,p_action:action,p_payload:payload}});
 async function snapshot(report=false,day=today()){const [clients,appointments,proposals]=await Promise.all([all('clients'),all('appointments'),all('calendar_expected_renewals')]);const rows=[]
 for(let offset=0;;offset+=1000){
 const batch=await db('calendar_expected_renewal_clients',{query:'?select=client_id,proposal_id,source_key,split_start,skip_day,retired_at&order=proposal_id,client_id&limit=1000&offset='+offset})
 rows.push(...batch);if(batch.length<1000)break;if(offset>=99000)stop('Troppi collegamenti')
 }
 const links=rows.filter(l=>l.retired_at)
 if(links.length>=1000)stop('Verificare storico')
 for(const p of proposals)p.retired=links.filter(l=>l.proposal_id===p.id).map(l=>l.client_id)
 const {current,history,issues}=cycleScope(clients,proposals,rows,appointments)
 const state={clients,appointments,proposals:current,links,history,issues,allIds:proposals.map(p=>p.id)}
 if(report){
  state.reserved=new Map()
  state.notices={}
  const candidates=proposals.filter(p=>['pending','confirmed'].includes(p.state)&&!p.retired.length&&p.client_ids.some(id=>{
   const c=clients.find(x=>x.id===id)
   return active(c)&&(issues[id]===oldIdIssue||!c.notes?.includes('[NEACEA-SCHEDULE-V1]')||!c.notes.includes('[NEACEA-PACKAGE-LEDGER-V1]'))
  }))
  if(candidates.length){
   let proofs
   try{proofs=await db('rpc/calendar_reserved_review',{method:'POST',body:{}})}
   catch(error){if(report==='list')return state;throw error}
   if(!Array.isArray(proofs))throw Error('Verifica riserve non disponibile')
   for(const p of candidates){
    const matches=proofs.filter(row=>row.pid===p.id)
    if(matches.length!==1)continue
    const verdict=reconcile(p,{...state,refs:rows},matches[0],day)
    if(!verdict)continue
    state.reserved.set(p.id,verdict)
    for(const id of p.client_ids)if(issues[id])state.notices[id]=reviewMessages[verdict]
   }
  }
  // Solo diagnostica. Le anomalie restano in issues e impediscono la generazione.
  for(const [id,error] of Object.entries(issues)){
   if(error!==oldIdIssue||state.notices[id])continue;
   const hit=require('./periodico.cjs').conflict(clients.find(c=>c.id===id),proposals,rows,appointments,day);
   if(hit&&!state.reserved.has(hit.id)){
    state.reserved.set(hit.id,'conflict');
    state.notices[id]='Ciclo storico da verificare. Possibile doppione del '+hit.date+' alle '+hit.time+'.';
   }
  }
 }
 return state;}
 async function all(table){const rows=[];for(let n=0;n<100000;n+=1000){const page=await db(table,{query:`?select=*&order=id&limit=1000&offset=${n}`});rows.push(...page);if(page.length<1000)return rows;}throw Error('Calendario troppo ampio');}
 async function run(actor='staff_1',asOf=today(),generate=false) {
  const s=await snapshot(true,asOf),results=[];
  for(const [id,reservation] of s.reserved)results.push({id,reservation});
  const reported=new Set()
  for(const [client,error] of Object.entries(s.issues)){
   if(s.notices[client]||reported.has(error))continue
   reported.add(error)
   results.push({error,clients:Object.keys(s.issues).filter(id=>!s.notices[id]&&s.issues[id]===error)})
  }
  for(const p of s.proposals.filter(p=>['pending','confirmed'].includes(p.state))){
   if(scheduleOnly(p)||s.reserved.has(p.id)||p.recoveryFor||p.retired.length||p.client_ids.some(id=>s.issues[id]))continue;try{validatePlan(p,p.client_ids.map(id=>s.clients.find(c=>c.id===id)),s.appointments)}
   catch(e){results.push({id:p.id,error:e.message})}
  }
  for(const c of s.clients.filter(c=>active(c)&&c.package_types?.some(t=>/^PT 1:[12]$/.test(t)))){
   if(s.links.some(l=>l.client_id===c.id&&l.split_start&&l.source_key===key(packages.context(c,[]))))continue; if(s.proposals.some(p=>['pending','confirmed'].includes(p.state)&&!p.excludedIds.includes(c.id)&&p.client_ids.includes(c.id)))continue;
   const cs=c.pt_partner_id?[c,s.clients.find(x=>x.id===c.pt_partner_id)]:[c];
   if(cs.length===2&&cs[1]?.pt_partner_id===c.id&&cs[1].id<c.id)continue;
   try{
    if(cs.some(x=>s.issues[x?.id]))continue; if(cs.some(x=>!active(x)))stop('coppia incompleta');
    if(s.proposals.some(p=>cs.some(x=>!p.excludedIds.includes(x.id)&&p.client_ids.includes(x.id)&&(['pending','confirmed'].includes(p.state)||p.plan.clients.some(z=>z.id===x.id&&z.source&&key(z.source)===key(packages.context(x,[])))))))continue;
    if(generate){
     // Only an explicit refresh by the configured owner can enter here. Scheduled review stays read-only.
     if(!actor||actor!==approverId||process.env.CALENDAR_RENEWALS_V2!=='enabled'||process.env.CALENDAR_RENEWALS_GENERATE!=='enabled')stop('generazione non autorizzata')
     const last=dueEnd(cs,s.appointments)
     if(!last||asOf<plus(last,-7))continue
     if(asOf>last||cs.some(x=>x.sessions_remaining<=0||x.importo==null||!Number.isFinite(Number(x.importo))||Number(x.importo)<0||
       x.sessions_total!==c.sessions_total||!x.updated_at||s.proposals.some(p=>['pending','confirmed'].includes(p.state)&&p.plan?.future?.people?.includes(x.id))))stop('controlla fine ciclo, adesioni e prezzo')
     const plan=infer(cs,s.appointments,asOf)
     if(plan.issue)stop(plan.issue)
     plan.startDate=firstRegular(cs,last)
     plan.slots=strictPlan(cs,plan.startDate,c.sessions_total)
     plan.periods=periods(cs,plan.startDate,plan.slots)
     const id=crypto.randomUUID(),draft={id,plan}
     const start=plan.startDate
     const closed=await db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{action:'chiusure',start}}})
     const rows=appointmentsFor(draft,[],asOf,cs,[],{...closed,ranges:closed.ranges.filter(r=>!r[1])})
     const appointments=availableRows(plan,rows,s.appointments,closed)
     if(plan.openDates&&plan.serviceId!=='pt11')stop('Verifica insieme le disponibilità della coppia')
     const created=await db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{
      action:'genera',start,closed,draft:{...draft,appointments,clients:cs.map(x=>({id:x.id,expectedUpdatedAt:x.updated_at}))}
     }}})
     if(created.id!==id||created.state!=='pending')stop('rileggi la proposta')
     results.push({id,created:true})
     continue
    }
    const plan=infer(cs,s.appointments,asOf);
    if(plan.issue)throw Error(plan.issue);
    const identity=JSON.stringify(plan.clients.map(c=>[c.id,c.source]).sort());
    const ref=crypto.createHash('sha256').update(identity).digest('hex');
    results.push({ref,preview:appointmentsFor({id:ref,plan},[],asOf,cs,s.appointments).map(({date,start_time,duration_min})=>({date,start_time,duration_min}))});
   }catch(e){results.push({error:e.message})}
  }
  return {results};
 }
 // A reservation is an instance. Only the persisted plan defines the weekly pattern.
 // A nonstandard instance needs a second, independent proof in the database trigger.
 function legacySource(c,s,p,template=c){
  const id=c.id,spec=p.plan.clients[0];
  const ctx=packages.context(c,[]);
  if(ctx.id||spec.source?.cycleId!==''||!ctx.start||ctx.start!==spec.source.start||ctx.start>=p.plan.startDate||
     ![c.package_start,c.data_conferma,c.data_inizio].includes(ctx.start)&&!ctx.persisted||
     (c.notes||'').split('[CICLO-PACCHETTO ').length>2)
    throw Error('Verifica il collegamento al pacchetto precedente.');
  const history=new Set();
  for(const a of s.appointments){
   if(!a.client_ids?.includes(id)||!['pt11','pt12'].includes(a.service_id)||!['fatto','noshow'].includes(a.status)||a.notes?.includes('[RINNOVO-PREVISTO '))continue;
   const prev=session.read(a)?.participants?.[id];
   if(prev?.start===spec.source.start&&prev.cycleId)history.add(prev.cycleId);
  }
  if(history.size>1||history.has(spec.cycleId))throw Error('Lo storico indica più cicli o coincide con il nuovo. Controlla il pacchetto precedente.');
  template={...template,[verifiedSource]:{start:spec.source.start,archiveId:[...history][0]}};
  return template;
 }
 async function advance(actor,input,data,confirming=false,richiesta77=null){
  if(!actor||!approverId||actor!==approverId)throw Error('Solo Direzione');
  const s=data||await snapshot(),p=s.proposals.find(x=>x.id===input.id);
  if(p?.plan?.deferUntil&&today()<p.plan.deferUntil)stop('Il rinnovo è rinviato al '+p.plan.deferUntil)
  if(richiesta77&&(!p?.plan?.individual||p.plan.clients[0]?.sessions!==77))throw Error('Controlla il rinnovo individuale.');
  const manual=p?.plan?.individual===true&&!confirming&&['verify','activate'].includes(input.action);
  if(!p||p.state!==(confirming?'pending':'confirmed')||p.version!==input.version||p.plan.serviceId!=='pt11'||
     p.client_ids.length!==1||p.retired.length||p.recoveryFor||(p.plan.individual&&!manual)||
     p.excludedIds.length||s.issues[p.client_ids[0]])throw Error('Rinnovo non attivabile o cambiato. Ricarica.');
  const id=p.client_ids[0],c=s.clients.find(x=>x.id===id);
  if(manual&&(!c?.updated_at||!(c?.sessions_total>0)))throw Error('Verifica separata richiesta. Controlla lo storico del ciclo precedente.');
  if(!active(c)||c.sessions_remaining!==0||!(c.sessions_total>0)||!c.updated_at)throw Error('Completa il ciclo precedente.');
  const rows=s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)));
  const spec=p.plan.clients[0], slots=p.plan.slots;
  const partial=process.env.CALENDAR_RENEWALS_V2==='enabled'&&!manual&&!confirming&&rows.length<spec?.sessions&&p.plan.fixedMinutes===60;
  if(!spec?.cycleId||!Number.isFinite(spec.amount)||spec.amount<0||(!partial&&(!rows.length||rows.length!==spec.sessions))||
     new Set(rows.map(a=>a.date)).size!==rows.length||
     ledger(c).cycles.some(z=>z.id===spec.cycleId))throw Error('Riserve incomplete o ciclo già presente.');
  const noBook=!/\[\/?NEACEA-PACKAGE-LEDGER-V1\]/.test(c.notes||'');
  const noSchedule=!/\[\/?NEACEA-SCHEDULE-V1\]/.test(c.notes||'');
  if(new Set(rows.map(a=>a.id)).size!==rows.length||rows.some(a=>a.date<today()||(!confirming&&!a.notes.includes('[RINNOVO-CONFERMATO '+p.id+']'))||
    a.notes.split('[NEACEA-PT-SESSION-V1]').length!==2||a.notes.split('[RINNOVO-PREVISTO ').length!==2)||
    !noBook&&(c.notes.split('[NEACEA-PACKAGE-LEDGER-V1]').length!==2||c.notes.split('[/NEACEA-PACKAGE-LEDGER-V1]').length!==2||
    ledger(c).cycles.filter(z=>!z.closedAt).length!==1))throw Error('Registro o collegamenti da verificare.');
  let template=c,exception=false;
  if(noSchedule&&!p.plan.renewalHours){
   if(p.plan.periods?.length||p.plan.choice||!slots.length||slots.some(x=>x.duration!==60||x.operatorId!==c.pt_assegnato))throw Error('Schema settimanale da verificare');
   template={...c,notes:(c.notes||'')+'\n[NEACEA-SCHEDULE-V1]'+JSON.stringify({version:1,cycle:spec.source,
      patterns:[{from:p.plan.startDate,slots:slots.map(({day,time})=>({day,time}))}]})+'[/NEACEA-SCHEDULE-V1]'};
  }
  for(const a of rows){
   const part=session.read(a)?.participants?.[id];
   exact(a.date);
   if(a.date<p.plan.startDate||a.service_id!=='pt11'||a.status!=='prenotato'||a.client_ids.length!==1||
    a.client_ids[0]!==id||a.operator_id!==c.pt_assegnato&&!(
      (p.plan.replacements?.[a.date]?.id===a.id&&p.plan.replacements[a.date].trainer===a.operator_id)||
      packageSlots(c,a.date).some(x=>x.day===new Date(a.date+'T12:00Z').getUTCDay()&&x.time===a.start_time.slice(0,5)&&x.operatorId===a.operator_id))||a.duration_min!==60||
    part?.cycleId!==spec.cycleId||part.start!==p.plan.startDate||part.status!=='prenotato')
       throw Error('Verifica titolare, data, durata e trainer delle riserve.');
   if(!p.plan.renewalHours&&!selected(p.plan,a.date).some(x=>x.day===new Date(a.date+'T12:00Z').getUTCDay()&&x.time===a.start_time.slice(0,5)&&(x.operatorId===a.operator_id||p.plan.replacements?.[a.date]?.id===a.id&&p.plan.replacements[a.date].trainer===a.operator_id)&&x.duration===a.duration_min))exception=true;
  }
  if(noBook)template=legacySource(c,s,p,template);
  // SQL checks the original reservation IDs, dates, status, roles and operator under a lock.
  const clients=activationClients(p,[template],exception?[]:rows);
  const mode=p.plan.renewalHours?'ordinary':exception?'reviewed':noBook||noSchedule?'booked':'ordinary';
  if(manual){
   if(mode!=='ordinary'||p.plan.issue||!Number.isInteger(spec.sessions)||spec.sessions>100||
      c.pt_partner_id||spec.id!==id||rows.some(a=>Object.keys(session.read(a).participants).length!==1))
     throw Error('Verifica titolare, ciclo e orari delle riserve.');
   validatePlan(p,[c],rows);
   const agenda=rows.map(a=>[a.id,a.date,a.start_time.slice(0,5),a.operator_id,a.duration_min])
     .sort((a,b)=>a[1].localeCompare(b[1]));
   const payload={id:p.id,version:p.version,mode,clients,agenda};
   if(input.action==='verify'){
    const check=richiesta77?await revoca77(actor,input,'convalida',{richiesta:richiesta77,verifica:payload}):await rpc(actor,'verify_individual',payload);
    if(!check?.proof)throw Error('Verifica incompleta. Riapri il rinnovo.');
    return {readyForCheck:true,proof:check.proof,dates:agenda.map(([,date,time])=>({date,time})),
     message:agenda.length+' sedute verificate. Date e orari restano invariati.'};
   }
   if(typeof input.proof!=='string'||!/^[a-f0-9]{64}$/.test(input.proof))
    throw Error('Verifica le sedute prima di attivare il pacchetto.');
   const result=await rpc(actor,'activate_individual',{...payload,proof:input.proof});
   if(result?.state!=='activated'||result.id!==p.id)throw Error('Attivazione non confermata. Riapri il Quadro.');
   return result;
  }
  if(partial){
   if(mode!=='ordinary'||p.plan.startDate<today())throw Error('Verifica la decorrenza e le date approvate.');
   const result=await db('rpc/calendar_pt_pending_activate',{method:'POST',body:{p_actor_id:actor,p_action:'activate',p_payload:{id:p.id,version:p.version,mode,clients}}});
   if(result?.state!=='activated'||result.id!==p.id)throw Error('Verifica il nuovo pacchetto.');
   return result;
  }
  const result=await rpc(actor,confirming?'confirm':'activate',{id:p.id,version:p.version,mode,clients});
  if(result?.state!=='activated'||result.id!==p.id)throw Error('Attivazione non confermata, rileggi il quadro.');
  return result;
 }
 // Only after a persisted owner write. Listing, verification and the timer stay read-only.
 async function afterLesson(actor,result){
  if(require('./servizio.cjs').enabled()){
   const reviewed=await require('./servizio.cjs').connect(db,approverId).afterLesson(actor,result);
   if(reviewed)return reviewed;
  }
  const a=result?.appointment;
  if(actor&&actor===approverId&&process.env.CALENDAR_RENEWALS_V2==='enabled'&&a?.service_id==='pt12'&&a.client_ids?.length===2&&a.status==='fatto'){
    try{
     const found=await db('calendar_expected_renewals',{query:'?select=*&state=eq.confirmed&client_ids=eq.'+encodeURIComponent(JSON.stringify(a.client_ids))+'&limit=2'})
     if(!found.some(p=>p.plan?.future))return result
     if(found.length!==1)throw Error('Proposte multiple')
     const p=found[0]
     if(!p.client_ids.every(id=>result.clients?.some(c=>c.id===id&&c.sessions_remaining===0)))return result
     const saved=await handle(actor,{action:'activate',id:p.id,version:p.version})
     if(!saved.clients||!saved.currentBookings)throw Error('Rileggi il pacchetto')
     const changed=new Map([...(result.renewal_appointments||[]),...saved.currentBookings].map(t=>[t.id,t]))
     return {...result,clients:saved.clients,renewal_appointments:[...changed.values()],renewalState:saved.state}
    }catch{return {...result,renewalState:'review',warnings:[...(result.warnings||[]),'Seduta salvata. Riapri Gestisci cicli per controllare i crediti, senza ripetere la seduta.']}}
  }
  if(!actor||actor!==approverId||a?.service_id!=='pt11'||a.client_ids?.length!==1||
     !(a.status==='fatto'||a.status==='noshow'&&a.notes?.includes('[ASSENZA-SCALATA]')))return result;
  const id=a.client_ids[0],client=result.clients?.find(x=>x.id===id);
  if(client?.sessions_remaining!==0)return result;
  try{
   // A saved session with no confirmed individual renewal needs only a bounded check.
   const exactIds=encodeURIComponent(JSON.stringify([id]));
   const matches=await db('calendar_expected_renewals',{query:'?select=*&state=eq.confirmed&client_ids=eq.'+exactIds+'&limit=2'});
   const candidates=matches.filter(p=>p.state==='confirmed'&&p.client_ids.length===1&&p.client_ids[0]===id&&p.plan.serviceId==='pt11'&&!p.plan.individual);
   if(!candidates.length)return result;
   if(candidates.length!==1||matches.length!==1||!packages.inCycle(a,packages.context(client,[])))throw Error('Rileggi il ciclo');
   const p=candidates[0],pid=encodeURIComponent(p.id);
   const [links,appointments]=await Promise.all([
    db('calendar_expected_renewal_clients',{query:'?select=*&proposal_id=eq.'+pid+'&limit=3'}),
    db('appointments',{query:'?select=*&client_ids=eq.'+exactIds+'&status=eq.prenotato&order=id&limit=101'})
   ]);
   if(links.length!==1||links[0].retired_at||appointments.length>100)throw Error('Controlla i collegamenti');
   if(p.plan.deferUntil&&today()<p.plan.deferUntil)return {...result,renewalState:'confirmed'};
   p.retired=[];
   const s=cycleScope([client],[p],links,appointments);
   const saved=await advance(actor,p,{clients:[client],proposals:s.current,issues:s.issues,appointments});
   if(saved.currentClient?.id!==id||!Array.isArray(saved.currentBookings))throw Error('Rilettura richiesta');
   const changed=new Map([...(result.renewal_appointments||[]),...saved.currentBookings].map(x=>[x.id,x]));
   return {...result,clients:result.clients.map(x=>x.id===id?saved.currentClient:x),renewal_appointments:[...changed.values()],renewalState:'activated'};
  }catch{
   // Never repeat a paid/attended session on an activation error or a lost response.
   return {...result,renewalState:'review',warnings:[...(Array.isArray(result.warnings)?result.warnings:[]),'Seduta salvata. Riapri Rinnovi previsti e verifica il ciclo prima di riprovare.']};
  }
 }
 // A complete set of reservations can outlive its weekly template. Only the
 // template can be realigned here. The dates, choice, price and cycle are immutable.
 function normalHours(h,frequency){
  if(h?.mode==='keep'&&!h.slots&&!h.frequency)return {mode:'keep',frequency,slots:[]};
  if(h?.mode!=='custom'||!Number.isInteger(h.frequency)||h.frequency<1||h.frequency>7||!Array.isArray(h.slots)||
     h.slots.length>h.frequency||new Set(h.slots.map(x=>x?.day)).size!==h.slots.length||
     h.slots.some(x=>!Number.isInteger(x?.day)||x.day<0||x.day>6||typeof x.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)))
     throw Error('Scegli giorni distinti e indica un’ora valida per ogni giorno inserito.');
  return {mode:'custom',frequency:h.frequency,slots:h.slots.map(({day,time})=>({day,time}))};
 }
 const scheduleOnly=p=>process.env.CALENDAR_RENEWALS_V2==='enabled'&&p.plan.serviceId==='pt11'&&(p.plan.fixedMinutes===60||(!('fixedMinutes' in p.plan)&&p.plan.issue==='Quadro pacchetto → Orari abituali: proposta incompatibile'))&&!p.plan.future&&!p.plan.pendingReplan&&["Quadro pacchetto → Orari abituali: orari assenti o ambigui", "Quadro pacchetto → Orari abituali: orari mancanti", "Quadro pacchetto → Orari abituali: proposta incompatibile", "Quadro pacchetto → Orari abituali: nessuna decorrenza esplicita valida", "Quadro pacchetto → Orari abituali: periodi obsoleti", "Quadro pacchetto → Orari abituali: orari insufficienti"].includes(p.plan.issue);
 async function scheduleCheck(actor,p,s,input){
  if(p.state!=='pending'||p.plan.serviceId!=='pt11'||p.plan.issue&&!scheduleOnly(p)||
    p.recoveryFor||p.retired.length||p.excludedIds.length)return null;
  const c=s.clients.find(x=>x.id===p.client_ids[0]),plan=p.plan,spec=plan.clients[0];
  const rows=s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p))).sort((a,b)=>a.date.localeCompare(b.date));
  const individual=plan.individual===true;
  const last=dueEnd([c],s.appointments)||'';
  const staleDate=plan.startDate<today()||plan.startDate<=last;
  const first=rows[0]?.date;
  const moveStart=staleDate&&!individual&&c?.sessions_remaining===0&&rows.length===spec.sessions&&
    first>plan.startDate&&first>=today()&&first>last&&!plan.issue&&!plan.notice;
  const historical=process.env.CALENDAR_RENEWALS_V2==='enabled'&&!('fixedMinutes' in plan)&&
    !/\[\/?NEACEA-PACKAGE-LEDGER-V1\]/.test(c?.notes||'')&&!plan.future&&!plan.pendingReplan&&
    Array.isArray(plan.slots)&&(moveStart||plan.slots.some(x=>x.operatorId&&x.operatorId!==c?.pt_assegnato));
  let independent=historical||process.env.CALENDAR_RENEWALS_V2==='enabled'&&plan.fixedMinutes===60&&!plan.future&&!plan.pendingReplan;
  if(!independent&&plan.issue)return null;
  if(!independent&&individual&&rows.length<spec.sessions)return null;
  const view={remaining:c?.sessions_remaining,last:ordinaryEnd([c],s.appointments)};
  const block=reason=>({...view,reason});
  if(!actor||!approverId||actor!==approverId)return block('Serve la Direzione per confermare.');
  const incomplete=rows.length<spec.sessions&&process.env.CALENDAR_RENEWALS_V2==='enabled';
  if(incomplete)view.missing=spec.sessions-rows.length;
  if(!incomplete&&rows.length!==spec.sessions)return block('Copertura incompleta. Controlla le sedute mancanti nel Quadro.');
  if(!active(c)||p.client_ids.length!==1||s.issues[c.id])return block('Controlla ciclo e partecipante.');
  const dates=new Set(),problems=[];
  for(const a of rows){
   const members=session.read(a)?.participants,link=members?.[c.id];
   if(a.service_id!=='pt11'||a.client_ids?.length!==1||a.client_ids[0]!==c.id||!link||
    Object.keys(members).length!==1||link.cycleId!==spec.cycleId||link.start!==plan.startDate||link.status!==a.status)
    return block('Riserve e ciclo non coincidono. Verifica le sedute nel Quadro.');
   const other=plan.overlaps?.[a.id]
   const conflict=agendaConflict(a,s.appointments.filter(b=>b.id!==a.id&&!(other&&other.id===b.id&&b.date===a.date&&b.start_time.slice(0,5)===other.time&&b.duration_min===other.duration&&b.operator_id===other.trainer&&b.status==='prenotato'&&b.client_ids.length===1&&b.client_ids[0]===c.id)));
   if(conflict)problems.push({appointment:a.id,date:a.date,problem:conflict});
   if(dates.has(a.date))problems.push({appointment:a.id,date:a.date,problem:'Doppia prenotazione'});
   dates.add(a.date);
  }

  // Preserve the existing review for complete, already matching ordinary
  // plans. A scheduled exception belongs to its date, not to the whole week.
  // Never realign a non-matching plan in this branch.
  let standard=false;
  if(independent&&!historical&&!individual&&!incomplete&&!plan.issue&&!problems.length&&
     rows.every(a=>a.status==='prenotato'&&a.duration_min===60)){
   try{
    validatePlan(p,[c],rows);
    standard=rows.every(a=>{
     const day=new Date(a.date+'T12:00Z').getUTCDay(),slot=selected(plan,a.date).find(x=>x.day===day);
     const replacement=plan.replacements?.[a.date];
     return slot?.time===a.start_time.slice(0,5)&&slot.duration===a.duration_min&&
      (replacement?.id===a.id?replacement.trainer:slot.operatorId)===a.operator_id;
    });
   }catch{ /* The independent-hours path verifies non-matching schedules. */ }
   if(standard&&(plan.startDate<today()||rows.some(a=>a.operator_id!==c.pt_assegnato))){
    independent=false;
   }
  }
  let target;
  if(independent){
   exact(plan.startDate);
   if(staleDate&&!(historical&&moveStart)||!spec.source||spec.id!==c.id||key(spec.source)!==key(packages.context(c,[]))||
      plan.startDate<=spec.source.start)
     return block('Controlla la decorrenza rispetto al ciclo precedente prima di confermare.');
   if(!Number.isInteger(spec.sessions)||spec.sessions<1||spec.sessions>200||!Number.isFinite(spec.amount)||spec.amount<0||
      ledger(c).cycles.some(z=>z.id===spec.cycleId))return block('Controlla lezioni, importo e identità del ciclo.');
   for(const a of rows){
    if(a.status!=='prenotato'||a.date<plan.startDate||a.duration_min!==60||a.operator_id!==c.pt_assegnato)
     problems.push({appointment:a.id,date:a.date,problem:a.operator_id!==c.pt_assegnato?(historical?'Verifica il trainer della seduta':'Trainer diverso da quello assegnato'):'Controlla stato, durata e decorrenza'});
   }
   if(historical){
    view.independent=true;
    const planned=plan.slots[0]?.operatorId,held=c.pt_assegnato;
    const reject=reason=>({...block(reason),problems});
    if(new Set(rows.map(a=>a.operator_id)).size>1)
     return reject('Le sedute hanno trainer diversi. Controlla in agenda le date indicate, poi riapri il rinnovo.');
    if(problems.length)
     return reject('Verifica conflitti, orari e trainer delle singole sedute prima di confermare.');
    if(!held||!planned||planned===held&&!moveStart||!rows.length||rows.length!==spec.sessions||plan.slots.some(x=>x.operatorId!==planned)||
       plan.periods?.length||plan.choice||plan.replacements||plan.overlaps||plan.deferUntil||plan.renewalHours)
     return reject('Controlla la copertura e i trainer della proposta. Non è possibile mantenere automaticamente queste sedute.');
    try{
     if(c.notes.split('[NEACEA-SCHEDULE-V1]').length!==2||c.notes.split('[/NEACEA-SCHEDULE-V1]').length!==2||
        weekly.at(c,plan.startDate)?.some(x=>x.operatorId&&x.operatorId!==held))
       return reject('Controlla il trainer e il piano orario nel Quadro. I dati non sono univoci.');
     const verified=legacySource(c,s,p);
     const expected=packageSlots(verified,plan.startDate);
     if(shape(expected)!==shape(plan.slots)||weekly.patterns(c).some(x=>x.from>plan.startDate)||
        rows.some(a=>!expected.some(x=>x.day===new Date(a.date+'T12:00Z').getUTCDay()&&x.time===a.start_time.slice(0,5))))
       return reject('Controlla le differenze di giorno, ora e durata. Le sedute restano ferme.');
     if(moveStart)view.newStart=first;
     view.current=[{from:view.newStart||plan.startDate,slots:expected.map(x=>({...x,operatorId:held}))}];
     view.frequency=expected.length;
    }catch(e){return reject('Verifica il ciclo precedente e le fasce orarie prima di confermare.')}
   }else{
   let tips=[];
   try{tips=packageSlots(c,plan.startDate).map(x=>({...x,operatorId:x.operatorId||c.pt_assegnato}))}catch{}
   view.current=tips.length?[{from:plan.startDate,slots:tips}]:[];
   view.independent=true;
   view.frequency=[plan.freq,Number.parseInt(c.package_frequency),plan.slots?.length,tips.length].find(n=>Number.isInteger(n)&&n>=1&&n<=7)||1;
   if(problems.length)return {...block('Controlla le date indicate in agenda.'),problems};
   }
   target=plan;
  }else{
  let originalError;
  try{validatePlan(p,[c],rows)}catch(e){originalError=e.message}
  const missing=['orari assenti o ambigui','registro pacchetto assente o ambiguo'].some(m=>originalError==='Quadro pacchetto → Orari abituali: '+m);
  // Retain the protected, independently verified legacy paths. Never use them
  // to fix a stale weekly pattern or an unapproved schedule exception.
  if(missing||rows.some(a=>a.status!=='prenotato'||a.date<today())){
   if(problems.length)return {...block('Conflitto. Controlla le sedute in agenda.'),problems};
   if(individual)return block('Verifica le date, il registro e gli orari abituali nel Quadro prima di confermare.');
   if(standard&&!originalError&&plan.startDate<today()&&c.sessions_remaining===0&&
      rows.some(a=>a.date<today())&&rows.every(a=>!s.appointments.some(b=>b.id!==a.id&&b.date===a.date&&b.operator_id===a.operator_id&&b.status!=='annullato'))){
    const check=crypto.createHash('sha256').update(JSON.stringify([p.id,p.version,plan,c.updated_at,rows])).digest('hex');
    if(!input)return {...view,check,late:true,realign:false,current:[{from:plan.startDate,slots:plan.slots}]};
    if(input.reviewedHours!==true||input.scheduleCheck!==check||input.version!==p.version||input.hours||input.acceptSchedule)
      throw Error('Verifica di nuovo le date prima di confermare.');
    return {late:true};
   }
   if(standard)return block('Controlla le date passate e la disponibilità in agenda.');
   if(!originalError||missing&&c.sessions_remaining===0)return null;
   return block(originalError);
  }
  const sources=plan.fixedMinutes===60?[c]:[{...c,legacyRenewalDuration:true}];

  try{
   const slots=strictPlan(sources,plan.startDate,spec.sessions);
   target={...plan,slots,periods:periods(sources,plan.startDate,slots)};
   const start=weekly.patterns(c).map(x=>x.from).filter(x=>x<=plan.startDate).sort().at(-1);
   const compact=xs=>(xs||[]).map(({day,time,duration,operatorId})=>({day,time,duration,operatorId})).sort((a,b)=>a.day-b.day);
   const froms=[plan.startDate,...new Set([...(plan.periods||[]),...target.periods].map(x=>x.from).sort())];
   view.changes=froms.map(from=>({from,effective:from===plan.startDate?start:weekly.patterns(c).map(x=>x.from).filter(x=>x<=from).sort().at(-1),
     before:compact(selected(plan,from)),after:compact(selected(target,from)),
     changedPeriod:from!==plan.startDate&&!!plan.periods?.some(x=>x.from===from)!==target.periods.some(x=>x.from===from)}))
    .filter(x=>x.changedPeriod||JSON.stringify(x.before)!==JSON.stringify(x.after));
   if(!view.changes.length)target=plan;
   if(!incomplete)view.current=[plan.startDate,...(target.periods||[]).map(x=>x.from)].map(from=>({
     from,slots:compact(selected(target,from).filter(x=>!target.choice||target.choice.includes(x.day)))
   }));
   if(problems.length)return {...block('Conflitto. Controlla le sedute in agenda.'),problems};
   for(const a of rows){
    const day=new Date(a.date+'T12:00Z').getUTCDay(),slot=selected(target,a.date).find(x=>x.day===day);
    if(!slot||slot.time!==a.start_time.slice(0,5)||(target.replacements?.[a.date]?.id===a.id?target.replacements[a.date].trainer:slot.operatorId)!==a.operator_id||slot.duration!==a.duration_min||
      a.duration_min!==60||a.date<plan.startDate||plan.choice&&!plan.choice.includes(day)){
     problems.push({appointment:a.id,date:a.date,problem:a.duration_min!==60?'Attivazione ordinaria prevista per sedute da 60 min':a.operator_id!==c.pt_assegnato?'Trainer diverso da quello assegnato':!slot?'Giorno fuori schema':a.date<plan.startDate?'Prima della decorrenza':plan.choice&&!plan.choice.includes(day)?'Giorno escluso':'Orario, durata o trainer diversi',
        actual:{day,time:a.start_time.slice(0,5),operatorId:a.operator_id,duration:a.duration_min},expected:slot,
        effective:weekly.patterns(c).map(x=>x.from).filter(x=>x<=a.date).sort().at(-1)});
    }
   }
   if(problems.length){
    if(!individual&&!view.changes.length&&originalError?.endsWith(': date presenti incompatibili')&&c.sessions_remaining===0&&plan.slots.length===1&&
       !plan.periods?.length&&!plan.choice&&rows.every(a=>a.operator_id===c.pt_assegnato&&a.duration_min===60&&a.date>=plan.startDate)&&
       (await db('rpc/calendar_reserved_review',{method:'POST',body:{}})).some(x=>x.pid===p.id&&x.rev===p.version&&x.verdict==='covered'))return null;
    return {...block('Riserve diverse dagli orari abituali. Verifica le date indicate nel Quadro.'),problems};
   }
   validatePlan({...p,plan:target},[c],rows);
   if(individual){
    const expected=appointmentsFor({...p,plan:target},[],plan.startDate,[c],s.appointments);
    if(rows.length!==expected.length||!expected.every(e=>rows.some(b=>b.status==='prenotato'&&b.date===e.date&&
       b.start_time.slice(0,5)===e.start_time&&b.operator_id===e.operator_id&&b.duration_min===e.duration_min)))
      return block('Le riserve non corrispondono alla sequenza prevista. Verifica riserve e blocchi nel Quadro.');
   }
  }catch(e){return block(e instanceof SyntaxError?'Controlla il registro e gli orari del ciclo.':e.message)}
  }
  const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
  const payload={id:p.id,version:p.version,original:plan,target,remaining:c.sessions_remaining,stamp:c.updated_at,
    notesHash:hash(c.notes),agenda:rows.map(a=>[a.id,a.date,a.start_time.slice(0,5),a.duration_min,a.operator_id,a.status])};
  const currentReview=process.env.CALENDAR_RENEWALS_V2==='enabled'
  if(currentReview){
   const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
   payload.partial=incomplete
   payload.shared=rows.flatMap(a=>s.appointments.filter(b=>b.id!==a.id&&b.date===a.date&&b.service_id==='pt11'&&b.status!=='annullato'&&b.operator_id===a.operator_id&&
    minutes(b.start_time)<minutes(a.start_time)+a.duration_min&&minutes(a.start_time)<minutes(b.start_time)+b.duration_min)
    .map(b=>[a.date,a.id,b.id,b.start_time.length===5?b.start_time+':00':b.start_time,b.duration_min]))
   view.shared=[...new Set(payload.shared.map(x=>x[0]))]
  }
  if(individual){payload.individualReview=true;payload.partial=incomplete;}
  if(independent)payload.useChoice=true;
  if(view.newStart){
   // A historical proposal can predate the final visit. Keep the approved
   // bookings, including gaps. Only the server may derive their start date.
   if(view.shared.length)return block('Verifica in agenda le sedute condivise prima di cambiare la decorrenza.');
   const request={id:p.id,version:p.version,stamp:c.updated_at,original:plan,agenda:payload.agenda,start:first,keep:true};
   view.check=hash(JSON.stringify([request,payload.notesHash,last]));
   if(!input)return view;
   if(input.version!==p.version||input.scheduleCheck!==view.check||input.reviewedHours!==true||
      input.hours?.mode!=='keep'||input.acceptStart!==first||input.acceptSchedule)
     throw Error('Rileggi e conferma la nuova decorrenza e le date già prenotate.');
   const saved=await db('rpc/calendar_renewal_keep_bookings',{method:'POST',body:{p_actor_id:actor,p_payload:request}});
   if(saved?.state!=='activated'||saved.id!==p.id)throw Error('Riapri il rinnovo e verifica la decorrenza prima di riprovare.');
   return {saved};
  }
  if(input?.acceptStart)throw Error('La proposta è cambiata. Riapri i rinnovi.');
  view.check=hash(JSON.stringify(payload));
  view.realign=!!view.changes?.length;
  if(independent){
    if(input&&!input.hours)throw Error('Scegli gli orari o mantieni le date già fissate.');
    payload.target={...plan,issue:'',renewalHours:normalHours(input?input.hours:{mode:'keep'},view.frequency)};

  }
  if(input){
   if(view.current&&input.reviewedHours!==true)throw Error('Indica se vuoi mantenere le date o scegliere altri orari.');
   payload.reviewedHours=input.reviewedHours===true;
   if(p.version!==input.version||input.scheduleCheck!==view.check||view.realign!==(input.acceptSchedule===true))
     throw Error('Rileggi gli orari in Rinnovi previsti prima di confermare.');
   if(view.shared?.length&&input.acceptShared!==true)throw Error('Conferma la disponibilità condivisa del trainer o modifica le sedute indicate.')
   payload.acceptShared=input.acceptShared===true
   payload.apply=true;payload.accepted=independent||view.realign;
   if(standard&&independent&&c.sessions_remaining>0&&input.hours.mode==='keep'){
    // All reservations already match the native plan. Keep its original
    // confirmation receipt so an explicit deferral can revise the start date.
    payload.target=plan;
    delete payload.useChoice;
    payload.accepted=false;
   }
   if(independent&&!individual&&!incomplete&&c.sessions_remaining===0&&!plan.deferUntil){
    payload.clients=activationClients({...p,state:'confirmed',plan:payload.target},[historical?legacySource(c,s,p):c],rows);
   }
   if(!independent&&!individual&&!incomplete&&c.sessions_remaining===0)payload.clients=activationClients({...p,plan:target},[c],rows);
  }
  const response=await db(currentReview?'rpc/calendar_pt_review_confirm':incomplete?'rpc/calendar_pt_pending_confirm':'rpc/calendar_pt_schedule_confirm',{method:'POST',body:{p_actor_id:actor,p_payload:payload}});
  if(response?.blocked)return block(response.blocked);
  if(input){
   if(!['activated','confirmed'].includes(response?.state)||response.id!==p.id)throw Error('Riapri Rinnovi previsti e controlla lo stato prima di riprovare.');
   return {saved:response};
  }
  return response?.ready?view:block('Verifica non disponibile. Riapri i rinnovi.');
 }
 async function revoca77(actor,input,passo,dati){
  if(!actor||!approverId||actor!==approverId)throw Error('Solo Direzione');
  if(!Number.isSafeInteger(input.version)||!/^[a-f0-9-]{36}$/i.test(input.id))throw Error('Riapri il rinnovo per verificare la versione.');
  try{
   return await db('rpc/neacea_revoca',{method:'POST',body:{actor,pid_in:input.id,ver:input.version,passo,dati}});
  }catch(e){
   if(/Altra proposta|Collegamento/.test(e.message))throw Error('Controlla la partecipazione e le sedute della coppia prima di procedere. Non annullare la proposta di coppia.');
   throw Error('Esito non confermato. Riapri il rinnovo, verifica la sospensione, il ciclo e le 77 date prima di riprovare.');
  }
 }
 async function handle(actor,input){
  if(require('./servizio.cjs').enabled()){
   const service=require('./servizio.cjs').connect(db,approverId);
   if(['previewReview','confirmReview','resumeReview'].includes(input.action))return service.review(actor,input);
   if(['confirm','activate'].includes(input.action))await service.protect(actor,input.id);
  }
  if(input.action==='stato77')return revoca77(actor,input,'stato',{});
  if(input.action==='decidi77'){
   if(input.scelta!=='revoca_per_77'||input.lezioni!==77)throw Error('Indica la decisione per 77 lezioni.');
   return revoca77(actor,input,'decisione',{richiesta:crypto.randomUUID(),scelta:input.scelta,lezioni:77});
  }
  if(input.action==='convalida77'){
   if(!/^[a-f0-9-]{36}$/i.test(input.richiesta))throw Error('Riapri il rinnovo per rileggere la decisione.');
   return advance(actor,{action:'verify',id:input.id,version:input.version},undefined,false,input.richiesta);
  }
  if(input.action==='activate'){
   if(!actor||!approverId||actor!==approverId)throw Error('Solo Direzione');
   if(process.env.CALENDAR_RENEWALS_V2==='enabled'&&/^[a-f0-9-]{36}$/i.test(input.id)&&Number.isSafeInteger(input.version)){
    const [saved]=await db('calendar_expected_renewals',{query:'?select=id,plan&id=eq.'+encodeURIComponent(input.id)+'&limit=1'});
    if(saved?.plan?.future)return db('rpc/calendar_adesioni',{method:'POST',body:{p_actor:actor,p_input:{mode:'activate',id:input.id,rev:input.version}}});
   }
   return advance(actor,input);
  }
  if(input.action==='verify'){
   const data=await snapshot(),p=data.proposals.find(x=>x.id===input.id);
   if(p?.plan?.individual===true&&p.plan.serviceId==='pt11')return advance(actor,input,data);
   return reviewConfirmed(data,input);
  }
 if(input.action==='exceptionStatus'){
   const denied={allowed:false}
   if(!approverId||actor!==approverId||!scope||scope.actor!==actor||scope.client!==input.client||
      scope.id!==input.id||scope.version!==input.version||input.start!=='2026-12-23'||input.start<today())return denied
   const state=await snapshot(),c=state.clients.find(x=>x.id===input.client),p=state.proposals.find(x=>x.id===input.id)
   if(state.issues[input.client]||!c||!p||p.state!=='confirmed'||p.plan.serviceId!=='pt12'||!p.client_ids.includes(c.id)||
      p.retired.includes(c.id)||p.version!==input.version)return denied
   const source=key(packages.context(c,[]))
   if(scope.source!==source)return denied
   const result=await db('rpc/direction_split',{method:'POST',body:{actor_id_in:actor,old_id:p.id,who:c.id,source_id:source,ver:p.version,begins:null,excluded:'2027-01-06'}})
   return {allowed:result===p.id}
 }
 if(input.action==='split'){
 if(!approverId||actor!==approverId)stop('Solo Direzione')
 const state=await snapshot(),c=state.clients.find(x=>x.id===input.client),p=state.proposals.find(x=>x.id===input.id)
 if(state.issues[input.client]||!c||!p||p.recoveryFor&&p.recoveryFor!==input.client||!p.client_ids.includes(c.id)||p.retired.includes(c.id)||input.version!==p.version||input.accept!==true||!/^\d{4}-\d{2}-\d{2}$/.test(input.start)||input.start<today())stop('Verifica ciclo e decorrenza')
 const source=key(packages.context(c,[]))
 if(input.exclude===true&&(!scope||scope.actor!==actor||scope.client!==c.id||scope.source!==source||scope.version!==p.version||scope.id!==p.id||input.start!=='2026-12-23'))stop('Pratica non autorizzata')
 const receipt=await db('rpc/direction_split',{method:'POST',body:{actor_id_in:actor,old_id:p.id,who:c.id,source_id:source,ver:p.version,begins:input.start,excluded:input.exclude===true?'2027-01-06':null}})
 return {receipt}
 }
  if(['review','reserve'].includes(input.action)&&(!approverId||actor!==approverId))stop('Approvazione personale richiesta')
  if(['review','reserve'].includes(input.action))return require('./individual.cjs').handle(actor,input,await snapshot(),db)
  if(input.action==='confirm'&&actor!==approverId)stop('Solo Direzione');if(input.action==='duration')return db('rpc/lab_duration',{method:'POST',body:{p_actor_id:actor,p_payload:input}})
  if(input.action==='refresh'){
   if(actor===approverId&&process.env.CALENDAR_RENEWALS_V2==='enabled'&&process.env.CALENDAR_RENEWALS_GENERATE==='enabled'){
    const check=await dueRenewals()
    if(check.review)stop('Attivazione sospesa. Apri Rinnovi e verifica decorrenza, ciclo e prenotazioni.')

   }
   const result=await run(actor,today(),process.env.CALENDAR_RENEWALS_V2==='enabled'&&process.env.CALENDAR_RENEWALS_GENERATE==='enabled'&&actor===approverId);input={action:'list',generationErrors:result.results.filter(r=>r.error)};
  }
  if(input.action==='list'){
   const s=await snapshot('list')
   for(const p of s.proposals.filter(x=>x.state==='pending'&&x.plan.serviceId==='pt11'&&x.client_ids.every(id=>!s.issues[id]))){
    try{p.schedule=await scheduleCheck(actor,p,s);if(p.schedule?.independent&&scheduleOnly(p))p.plan={...p.plan,issue:''}}
    catch{p.schedule={reason:'Verifica non conclusa. Riapri i rinnovi e controlla ciclo e collegamenti nel Quadro.'}}
   }
   return {recoveries:actor===approverId?s.proposals.filter(p=>p.recoveryFor&&!s.issues[p.recoveryFor]).map(p=>({client:p.recoveryFor,id:p.id,version:p.version})):[],history:s.history,issues:{...s.issues,...s.notices},separated:actor===approverId?s.links.filter(l=>l.split_start&&s.clients.some(c=>c.id===l.client_id&&key(packages.context(c,[]))===l.source_key)).map(l=>({client:l.client_id,start:l.split_start,skip:l.skip_day})):[],generationErrors:input.generationErrors||[],unresolved:s.appointments.filter(a=>a.status==='prenotato'&&a.date<today()&&['pt11','pt12','circuit'].includes(a.service_id)&&a.client_ids.some(id=>s.clients.find(c=>c.id===id)?.active!==false)).map(a=>({id:a.id,date:a.date,time:a.start_time.slice(0,5),clientIds:a.client_ids,names:a.client_ids.map(id=>{const c=s.clients.find(c=>c.id===id);return `${c?.nome||''} ${c?.cognome||''}`.trim();})})),proposals:s.proposals.filter(p=>['pending','confirmed'].includes(p.state)&&p.client_ids.every(id=>!s.issues[id]&&active(s.clients.find(c=>c.id===id)))).map(p=>({...p,alignment:approverId&&actor===approverId?alignment(p,s):null,scheduled:s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)))
    .map(a=>({id:a.id,status:a.status,date:a.date,time:a.start_time.slice(0,5),duration:a.duration_min,trainer:a.operator_id,names:a.client_ids.map(id=>{const c=s.clients.find(x=>x.id===id);return [c?.nome,c?.cognome].filter(Boolean).join(' ')})})).sort((a,b)=>a.date.localeCompare(b.date)),...(p.plan.serviceId==='pt11'&&actor===approverId?{manualRemaining:s.clients.find(c=>c.id===p.client_ids[0])?.sessions_remaining}:{}),firstBooking:s.appointments.filter(a=>a.status==='prenotato'&&a.notes?.includes(tag(p))).map(a=>a.date).sort()[0]||null,canActivate:!!approverId&&actor===approverId&&p.state==='confirmed'&&p.plan.serviceId==='pt11'&&(!p.plan.individual||p.plan.individual===true&&!p.recoveryFor&&!p.excludedIds.length)&&!p.retired.length&&!p.plan.issue&&p.client_ids.length===1&&s.clients.find(c=>c.id===p.client_ids[0])?.sessions_remaining===0,nativeLast:p.schedule?.last||ordinaryEnd(p.client_ids.map(id=>s.clients.find(c=>c.id===id)).filter(Boolean),s.appointments),futureNames:p.plan.future?.people.map(id=>{const c=s.clients.find(x=>x.id===id);return [c?.nome,c?.cognome].filter(Boolean).join(' ')}),names:p.client_ids.map(id=>{const c=s.clients.find(c=>c.id===id);return `${c?.nome||''} ${c?.cognome||''}`.trim();}),performed:s.appointments.filter(a=>a.notes?.includes(tag(p))&&['fatto','noshow'].includes(a.status)).length,booked:s.appointments.filter(a=>a.notes?.includes(tag(p))&&a.status==='prenotato').length}))};}
  const preview=input.action==='previewEdit'
  if(preview){
   if(!approverId||actor!==approverId||input.alignCheck!=null)throw Error('Anteprima riservata alla Direzione.')
   input={...input,action:'edit'}
  }
  if(!['edit','confirm','decline','frequenza'].includes(input.action))throw Error('Azione rinnovo non valida');
  const s=await snapshot(),p=s.proposals.find(p=>p.id===input.id);if(!p)throw Error('Proposta non trovata');
  if(input.action==='edit'&&input.version!==p.version)throw Error('Il rinnovo è già cambiato in un’altra finestra. Questa modifica non è stata salvata. Riapri il rinnovo e controlla le date prima di riprovare.')
  if(p.client_ids.some(id=>s.issues[id]))stop('Verifica ciclo e partecipanti');if(p.recoveryFor||p.retired.length)stop('Ciclo separato, proposta protetta');
  if(input.action==='frequenza'){
   if(!approverId||actor!==approverId||p.version!==input.version||p.state!=='pending'||p.plan.serviceId!=='pt11'||p.plan.future||p.plan.individual||p.plan.choice||p.plan.periods?.length||p.plan.openDates||p.plan.fixedMinutes!==60)stop('Rileggi le date e le eccezioni del rinnovo')
   const c=s.clients.find(x=>x.id===p.client_ids[0]),start=p.plan.startDate
   const schema=input.schema
   if(!Array.isArray(schema)||!schema.length||schema.length>7||new Set(schema.map(x=>x.day)).size!==schema.length||
     schema.some(x=>x.tr!==c.pt_assegnato||!Number.isInteger(x.day)||x.day<0||x.day>6||!Number.isInteger(x.t)||x.t<0||x.t>1380))stop('Completa gli orari abituali')
   const saved=c.notes.split('[NEACEA-SCHEDULE-V1]')[1].split('[/NEACEA-SCHEDULE-V1]')[0]
   const raw=JSON.parse(saved)
   if(raw.patterns.some(x=>x.from>start))stop('Verifica prima gli orari futuri')
   raw.patterns=raw.patterns.filter(x=>x.from!==start)
   raw.patterns.push({from:start,slots:schema.map(x=>({day:x.day,time:[Math.floor(x.t/60),x.t%60].map(n=>String(n).padStart(2,'0')).join(':'),duration:60}))})
   const notes=c.notes.replace(saved,JSON.stringify(raw))
   const group=[{...c,notes}], slots=strictPlan(group,start,p.plan.clients[0].sessions)
   const linked=s.appointments.filter(x=>x.status!=='annullato'&&x.notes?.includes(tag(p)))
   if(linked.some(x=>x.status!=='prenotato'||x.date<today())||linked.length!==p.plan.clients[0].sessions)stop('Verifica prima le riserve esistenti')
   const plan={...p.plan,slots}
   const appointments=appointmentsFor({...p,plan},linked,today(),group,s.appointments)
   const dates=appointments.map(a=>[a.id,a.date,a.start_time,a.duration_min,a.operator_id])
   const check=crypto.createHash('sha256').update(JSON.stringify([p.id,p.version,c.updated_at,dates])).digest('hex')
   if(!input.accept)return {check,dates}
   if(input.check!==check)stop('Rivedi le date prima di cambiare frequenza')
   return db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{action:'frequenza',id:p.id,rev:p.version,stamp:c.updated_at,notes,payload:{id:p.id,version:p.version,plan,appointments}}}})
  }
  if(p.plan.individual&&(!['edit','confirm'].includes(input.action)||!approverId||actor!==approverId))stop('Riserva individuale protetta')
  const group=p.client_ids.map(id=>s.clients.find(c=>c.id===id));
  if(input.action!=='decline'&&p.state!=='pending'&&!(input.action==='edit'&&p.state==='confirmed'))stop('proposta già confermata');
  if(input.action==='confirm'){
   const check=await scheduleCheck(actor,p,s,input);
   if(check?.reason)throw Error(check.reason);
   if(check?.saved)return check.saved;
   if(!check?.late&&(input.hours||input.scheduleCheck||input.acceptSchedule))throw Error('Proposta cambiata. Riapri i rinnovi.');
   try{validatePlan(p,group,s.appointments)}
   catch(error){
    if(p.plan.individual||p.plan.serviceId!=='pt11'||group[0]?.sessions_remaining!==0||
       !['orari assenti o ambigui','registro pacchetto assente o ambiguo','date presenti incompatibili'].some(x=>error.message==='Quadro pacchetto → Orari abituali: '+x))throw error;
    // Confirm and activate as one unit. No inferred payments or changes to reservations.
    return advance(actor,input,s,true);
   }
  }
 if(p.plan.individual&&input.action==='confirm'){
 const expected=appointmentsFor(p,[],p.plan.startDate,group,s.appointments)
 const booked=s.appointments.filter(x=>x.notes?.includes(tag(p))&&x.status==='prenotato')
 if(booked.length!==expected.length||!expected.every(e=>booked.some(b=>b.date===e.date&&b.start_time.slice(0,5)===e.start_time&&b.operator_id===e.operator_id&&b.duration_min===e.duration_min)))stop('Verifica blocchi e orari')
 }
  if(input.action==='edit'){
   if(input.alignCheck!=null){
    const proposal=alignment(p,s);
    if(!approverId||actor!==approverId||!proposal?.allow||proposal.check!==input.alignCheck||
       p.version!==input.version||input.startDate!==proposal.start)throw Error('Proposta cambiata. Aggiorna e ricontrolla le date.');
    input={...input,clients:p.plan.clients.map(({id,sessions,amount})=>({id,sessions,amount}))};
   }
   const items=input.clients;
   if(!Array.isArray(items)||items.length!==p.plan.clients.length||
      !p.plan.clients.every(c=>items.filter(x=>x?.id===c.id).length===1)||
      items.some(x=>!Number.isInteger(x.sessions)||x.sessions<1||x.sessions>100||
        !Number.isFinite(x.amount)||x.amount<0||!Number.isSafeInteger(Math.round(x.amount*100))||
        Math.round(x.amount*100)/100!==x.amount))stop('Controlla partecipanti, lezioni e prezzo');
   const clients=p.plan.clients.map(c=>{
    const {amount,sessions}=items.find(x=>x.id===c.id);
    return {...c,amount,sessions};
   });
   if(clients.some(c=>c.sessions!==clients[0].sessions))stop('Numero sedute discordante');
   const linked=s.appointments.filter(a=>a.notes?.includes(tag(p))&&a.status!=='annullato');
   // Preview and commit use the same calculation. A generated ID is not a date change.
   const finish=payload=>{
    if(preview||input.previewKey!==undefined){
     const old=new Map(linked.map(a=>[a.id,a]))
     const slot=a=>({date:a.date,time:a.start_time.slice(0,5),duration:a.duration_min})
     const rows=[...(payload.appointments||linked)].sort((a,b)=>a.date.localeCompare(b.date))
     const changes=rows.map(a=>{
      const from=old.get(a.id), to=slot(a)
      if(!from)return {...to,kind:'added'}
      const prior=slot(from)
      const same=JSON.stringify(prior)===JSON.stringify(to)&&from.operator_id===a.operator_id
      return {...to,kind:same?'kept':'moved',...(!same?{from:prior}:{})}
     })
     const signature=[actor,p.id,p.version,payload.plan,changes,rows.map(a=>[old.has(a.id)?a.id:null,a.operator_id,a.status]),payload.release||[]]
     const previewKey=crypto.createHash('sha256').update(JSON.stringify(signature)).digest('hex')
     if(preview)return {rows:changes,previewKey}
     if(input.previewKey!==previewKey)throw Error('Le date sono cambiate. Nessuna modifica salvata. Riapri il rinnovo e controlla la nuova anteprima.')
    }
    return rpc(actor,'edit',payload)
   }
   const count=clients[0].sessions
   const remove=linked.length-count;
   if(remove>0||input.release?.length){
    const drop=input.release
    if(!approverId||actor!==approverId||input.startDate!==p.plan.startDate||p.plan.future||
      !Array.isArray(drop)||drop.length!==remove||new Set(drop).size!==remove||
      drop.some(id=>!linked.some(x=>x.id===id&&x.status==='prenotato'&&x.date>=today())))
      stop('Mantieni la decorrenza e seleziona esattamente '+Math.max(0,remove)+' date future da liberare.')
    const remaining=linked.filter(x=>!drop.includes(x.id))
    const plan={...p.plan,clients}
    validatePlan({...p,plan},group,remaining)
    return finish({id:p.id,version:input.version,plan,appointments:remaining,release:drop})
   }
   const separate=p.plan.individual&&p.state==='pending';
   const sameDates=input.startDate===p.plan.startDate&&clients.every((c,i)=>c.sessions===p.plan.clients[i].sessions);
   const priceChanged=clients.some((c,i)=>c.amount!==p.plan.clients[i].amount);
   const terms=separate&&input.startDate===p.plan.startDate&&clients[0].sessions>=linked.length;
   if(terms||sameDates&&priceChanged){
    if(terms&&sameDates&&!priceChanged)stop('Nessuna variazione');
    if(terms&&!sameDates&&linked.length){
     const rows=appointmentsFor({...p,plan:{...p.plan,clients}},[],p.plan.startDate,group,s.appointments);
     if(linked.some(a=>!rows.some(b=>a.date===b.date&&a.start_time.slice(0,5)===b.start_time&&a.operator_id===b.operator_id&&a.duration_min===b.duration_min)))stop('Le nuove condizioni escludono una riserva esistente. Verifica prima le date.')
    }
    if(input.slots&&shape(p.plan.slots)!==shape(input.slots))stop('orari modificati');
    if(group.some(c=>!active(c))||p.excludedIds.length||clients.some(c=>!c.source||key(c.source)!==key(packages.context(group.find(x=>x.id===c.id),[]))))stop('Verifica il ciclo del rinnovo');
    return finish({id:p.id,version:input.version,keepDates:true,...(terms?{termsOnly:true}:{}),plan:{...p.plan,clients}});
   }

   if(p.state==='confirmed'&&p.plan.renewalHours?.mode==='custom'){
    if(!approverId||actor!==approverId||p.plan.serviceId!=='pt11'||p.plan.individual||p.plan.future||
      p.plan.replacements||p.plan.choice||p.plan.issue||input.slots||input.alignCheck||
      linked.some(a=>a.status!=='prenotato'||a.date<today()))
     stop('Verifica con la Direzione le sedute e le eccezioni prima della modifica.')
    const h=p.plan.renewalHours, start=input.startDate;
    exact(start);
    if(start<today()||start<p.plan.startDate||input.defer&&
       (input.defer!==true||start===p.plan.startDate||count!==p.plan.clients[0].sessions||priceChanged)||
       start!==p.plan.startDate&&!input.defer)
     stop('Controlla la decorrenza e usa Rinvia per posticipare il rinnovo.')
    if(sameDates)stop('Nessuna variazione')
    if(h.slots.length!==h.frequency)stop('Apri il rinnovo e scegli Completa le fasce prima di cercare altre date.')
    // The existing agenda wins. Only earlier dates are moved, with their original IDs.
    const plan={...p.plan,clients,startDate:start,...(start!==p.plan.startDate?{manualStart:true}:{}),
      ...(input.defer?{deferUntil:start}:{})}
    const kept=linked.filter(a=>a.date>=start), earlier=linked.filter(a=>a.date<start).sort((a,b)=>a.date.localeCompare(b.date))
    const tr=group[0].pt_assegnato
    const pattern=h.slots.map(x=>({...x,duration:60,operatorId:tr}))
    const after=kept.length?plus(kept.map(x=>x.date).sort().at(-1),1):start
    const closed=await db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{action:'chiusure',start}}})
    const projection={...plan,slots:pattern,periods:[],clients:[{...clients[0],sessions:count-kept.length}]}
    const added=count===kept.length?[]:appointmentsFor({...p,plan:projection},[],after,group,s.appointments,closed)
    earlier.forEach((a,i)=>{added[i].id=a.id})
    const retained=kept.map(a=>start===p.plan.startDate?a:{...a,notes:a.notes.replace(/(\[NEACEA-PT-SESSION-V1\])([\s\S]*?)(\[\/NEACEA-PT-SESSION-V1\])/,(_,l,json,r)=>{
     const data=JSON.parse(json);data.participants[clients[0].id].start=start;return l+JSON.stringify(data)+r
    })})
    validatePlan({...p,plan},group,[...retained,...added])
    return finish({id:p.id,version:input.version,plan,appointments:[...retained,...added],defer:!!input.defer})
   }
   const slots=strictPlan(group,input.startDate,clients[0].sessions);
   if(input.slots&&shape(slots)!==shape(input.slots))stop('orari modificati');
   if(input.defer&&(input.defer!==true||!approverId||actor!==approverId||p.plan.serviceId!=='pt11'||p.plan.individual||p.plan.future||input.startDate<=p.plan.startDate))stop('Rinvio non consentito. Controlla la data con la Direzione.')
   if(p.plan.deferUntil&&input.startDate!==p.plan.startDate&&!input.defer)stop('Usa Rinvia per aggiornare la data di attivazione.')
   const next={...p,plan:{...p.plan,...(input.defer&&p.state==='confirmed'?{deferUntil:input.startDate}:{}),...(input.startDate!==p.plan.startDate?{manualStart:input.alignCheck==null}:{}),fixedMinutes:60,startDate:input.startDate,slots,periods:periods(group,input.startDate,slots),issue:'',clients}};
   if(s.appointments.some(a=>a.notes?.includes(tag(p))&&['fatto','noshow'].includes(a.status))&&next.plan.startDate!==p.plan.startDate)throw Error('La decorrenza resta invariata dopo la prima lezione svolta');
   if(separate&&!linked.length){
    validatePlan(next,group,[]);
    if(input.startDate<today())stop('Data passata');
    return finish({id:p.id,version:input.version,plan:next.plan,appointments:[],noBookings:true});
   }
   // appointmentsFor validates the retained history, then the entire replacement.
   // The old future reservations are the input to replace, not the new schedule.
   const past=s.appointments.filter(a=>a.notes?.includes(tag(p))&&a.status==='prenotato'&&a.date<today()).map(a=>a.id).sort()
   if(past.length&&(actor!==approverId||p.state!=='confirmed'||p.plan.serviceId!=='pt11'||input.startDate<today()||
      !Array.isArray(input.replanPast)||JSON.stringify(past)!==JSON.stringify(input.replanPast)))
    throw Error('Indica quali riserve passate non sono state svolte prima di cambiare la decorrenza.');
   let replacements=appointmentsFor({...next,state:'pending'},linked,today(),group,s.appointments);
   if(p.plan.replacements)stop('Controlla i cambi trainer già approvati prima di rigenerare le date.')
   delete next.plan.openDates
   if(!p.plan.individual&&p.plan.serviceId==='pt11'&&p.plan.startDate===input.startDate&&
      clients[0].sessions>p.plan.clients[0].sessions&&process.env.CALENDAR_RENEWALS_V2==='enabled'){
     if(actor!==approverId)stop('Serve la Direzione')
     const closed=await db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{action:'chiusure',start:input.startDate}}})
     const last=linked.map(a=>a.date).sort().at(-1)
     const additions=appointmentsFor({...next,state:'pending'},[],today(),group,[],{...closed,ranges:closed.ranges.filter(r=>!r[1])})
      .filter(x=>!last||x.date>last).slice(0,clients[0].sessions-linked.length)
     if(additions.length!==clients[0].sessions-linked.length)stop('Controlla le eccezioni prima di aggiungere date.')
     replacements=[...linked,...availableRows(next.plan,additions,s.appointments,closed)]
   }
   if(p.plan.individual){
    if(p.state==='pending'&&replacements.length>linked.length)stop('Modifica prima la decorrenza a parità di lezioni riservate, poi aggiungi le sedute.');
    for(const a of replacements)if(a.status==='prenotato'&&!a.notes.includes('[APPROVAZIONE-NOTIFICA-RICHIESTA]'))a.notes+='\n[APPROVAZIONE-NOTIFICA-RICHIESTA]';
   }
   return finish({id:p.id,version:input.version,plan:next.plan,appointments:replacements,...(past.length?{replanPast:past}:{})});
  }
  const saved=await rpc(actor,input.action,{id:p.id,version:input.version});
  if(input.action==='confirm'&&saved?.state==='confirmed'&&p.plan.future&&process.env.CALENDAR_RENEWALS_V2==='enabled'&&actor===approverId&&group.every(c=>c.sessions_remaining===0)){
   try{return await handle(actor,{action:'activate',id:p.id,version:saved.version})}
   catch(e){return {...saved,activationError:'Rileggi Gestisci cicli per verificare le posizioni.'}}
  }
  if(input.action==='confirm'&&saved?.state==='confirmed'&&p.plan.serviceId==='pt11'&&!p.plan.individual&&group[0]?.sessions_remaining===0){
   try{return await advance(actor,saved)}
   catch{return {...saved,activationError:'Controlla lo stato del ciclo e le date prima di riprovare.'}}
  }
  return saved;
 }
 // Only a previously confirmed, explicitly deferred ordinary renewal is eligible.
 // Both the scheduler and the director's refresh use the same guarded transition.
 async function dueRenewals(){
  if(!approverId||process.env.CALENDAR_RENEWALS_V2!=='enabled')throw Error('RINNOVI_CONFIG')
  const day=today(),s=await snapshot(),result={activated:0,review:0}
  const due=s.proposals.filter(p=>p.state==='confirmed'&&p.plan?.deferUntil&&p.plan.deferUntil<=day)
  for(const p of due){
   try{
    exact(p.plan.deferUntil)
    if(p.plan.startDate!==p.plan.deferUntil||p.plan.issue||p.plan.individual||p.plan.future||
       p.plan.serviceId!=='pt11'||p.client_ids.length!==1)throw Error('Verifica decorrenza')
    const client=s.clients.find(c=>c.id===p.client_ids[0])
    if(client?.sessions_remaining!==0){result.review++;continue}
    await advance(approverId,{id:p.id,version:p.version},s)
    result.activated++
   }catch{
    // A racing tick or a lost response must never cause a second activation.
    const [current]=await db('calendar_expected_renewals',{query:'?select=id,state&id=eq.'+encodeURIComponent(p.id)+'&limit=1'})
    if(current?.id!==p.id||current.state!=='activated')result.review++
   }
  }
  return result
 }
 async function tick(asOf){const {results}=await run(undefined,asOf);return {review:results.filter(x=>x.error||x.reservation&&x.reservation!=='covered').length,proposals:results.filter(x=>x.preview).length}}
 return {run,handle,snapshot,tick,afterLesson,dueRenewals};
}
module.exports={alignment,infer,appointmentsFor,activationClients,createService};
