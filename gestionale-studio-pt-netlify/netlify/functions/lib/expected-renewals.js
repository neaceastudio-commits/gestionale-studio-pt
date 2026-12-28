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
 return list.map(({day,time})=>({day,time,duration}));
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
  const current=shape(slots);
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
 return slots.map(({day,time,duration})=>({day,time,operatorId:operator,duration}));
}
function atDate(cs,date,operatorId){
 const first=packageSlots(cs[0],date),sig=shape(first)
 if(cs.some(c=>shape(packageSlots(c,date))!==sig))stop('orari della coppia discordanti nel periodo')
 return first.map(s=>({...s,operatorId}))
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
 const expected=strictPlan(cs,plan.startDate,plan.clients[0].sessions);
 if(plan.choice!=null&&(!Array.isArray(plan.choice)||!plan.choice.length||new Set(plan.choice).size!==plan.choice.length||plan.choice.some(d=>!expected.some(s=>s.day===d))))stop('seleziona almeno una fascia valida')
 const wanted=periods(cs,plan.startDate,expected)
 if(JSON.stringify((plan.periods||[]).map(x=>[x.from,shape(x.slots),x.slots.map(s=>s.operatorId)]))!==JSON.stringify(wanted.map(x=>[x.from,shape(x.slots),x.slots.map(s=>s.operatorId)])))stop('periodi obsoleti')
 if(shape(plan.slots)!==shape(expected)||plan.slots.some(s=>s.operatorId!==expected[0].operatorId))stop('proposta incompatibile');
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
function alignment(p,s,day=today()){
 if(!p||!['pending','confirmed'].includes(p.state)||p.retired?.length||p.recoveryFor||p.excludedIds?.length||
   p.plan.issue||p.plan.pendingReplan||p.plan.skipDay||!['pt11','pt12'].includes(p.plan.serviceId)||
   s.links?.some(l=>l.proposal_id===p.id&&(l.split_start||l.skip_day||l.retired_at)))return null;
 try{
  const group=p.client_ids.map(id=>s.clients.find(c=>c.id===id));
  if(group.some(c=>!active(c)||s.issues?.[c.id]))return null;
  const last=ordinaryEnd(group,s.appointments);
  if(!last)return null;
  const start=last>=day?plus(last,1):day;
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
function appointmentsFor(p,existing=[],day=today(),group,agenda=[]) {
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
 const selectedSlots=p.plan.slots.filter(s=>!p.plan.choice||p.plan.choice.includes(s.day))
 const now=new Date().toISOString();
 return p.plan.clients.map(spec=>{
  const c=clients.find(c=>c.id===spec.id),l=ledger(c);const prev=[...l.cycles].reverse().find(x=>!x.closedAt);
  if(prev){prev.closedAt=now;prev.sessionsRemainingAtClose=Number(c.sessions_remaining);prev.sessionsCompletedAtClose=Number(c.sessions_total)-Number(c.sessions_remaining);prev.sessionsScheduledAtClose=0;}
  else l.cycles.push({id:c[verifiedSource]?.archiveId||'legacy_'+spec.id+'_'+spec.source.start,startDate:spec.source.start,legacy:true,source:'legacy',closedAt:now,sessionsTotal:Number(c.sessions_total),sessionsRemainingAtClose:Number(c.sessions_remaining),amount:Number(c.importo)||0,openingPaidAmount:c.stato_pagamento==='Pagato'?Number(c.importo)||0:0,legacyPaymentStatus:c.stato_pagamento,payments:[]});
  const used=appointments.filter(a=>a.status!=='annullato'&&(session.status(a,c.id)==='fatto'||p.plan.serviceId==='pt12'&&session.status(a,c.id)==='noshow')).length;
  l.cycles.push({id:spec.cycleId,source:'renewal',sessionDurationMin:selectedSlots[0].duration,legacy:false,startDate:p.plan.startDate,createdAt:now,closedAt:'',sessionsTotal:spec.sessions,amount:spec.amount,openingPaidAmount:0,payments:[],frequency:selectedSlots.length+'x settimana',days:selectedSlots.map(s=>DAYS[s.day]),time:selectedSlots[0].time,operatorId:selectedSlots[0].operatorId,note:'Rinnovo previsto confermato dalla Direzione'});l.updatedAt=now;l.createdAt||=now;
  const currentSchedule=JSON.parse(c.notes.split('[NEACEA-SCHEDULE-V1]')[1].split('[/NEACEA-SCHEDULE-V1]')[0]);
  const nextSchedule={version:1,cycle:{cycleId:spec.cycleId,start:p.plan.startDate},patterns:[{from:p.plan.startDate,slots:selectedSlots.map(({day,time,duration})=>({day,time,duration}))},...currentSchedule.patterns.filter(z=>z.from>p.plan.startDate)]};
  const clean=String(c.notes||'').replace(/\[NEACEA-PACKAGE-LEDGER-V1\][\s\S]*?\[\/NEACEA-PACKAGE-LEDGER-V1\]/g,'').replace(/\[CICLO-PACCHETTO\s+[^\]]+\]/g,'').trim();
  return {id:c.id,expectedUpdatedAt:c.updated_at,patch:{id:c.id,notes:weekly.strip(clean)+'\n[NEACEA-SCHEDULE-V1]'+JSON.stringify(nextSchedule)+'[/NEACEA-SCHEDULE-V1]\n[NEACEA-PACKAGE-LEDGER-V1]\n'+JSON.stringify(l)+'\n[/NEACEA-PACKAGE-LEDGER-V1]',sessions_total:spec.sessions,sessions_remaining:Math.max(0,spec.sessions-used),package_start:p.plan.startDate,data_conferma:p.plan.startDate,package_frequency:selectedSlots.length+'x settimana',giorni_settimana:selectedSlots.map(s=>DAYS[s.day]),importo:spec.amount,stato_pagamento:'Da pagare'}};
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
 if(group.some(c=>!weekly.patterns(c).length))messages.push('Orari abituali del ciclo precedente assenti. Verifica le date del rinnovo.');
 const exceptions=[];
 for(const a of booked){
  exact(a.date);
  const t=String(a.start_time||'').slice(0,5);
  const match=selected(p.plan,a.date)?.some(slot=>slot.day===new Date(a.date).getUTCDay()&&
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
 }
 return state;}
 async function all(table){const rows=[];for(let n=0;n<100000;n+=1000){const page=await db(table,{query:`?select=*&order=id&limit=1000&offset=${n}`});rows.push(...page);if(page.length<1000)return rows;}throw Error('Calendario troppo ampio');}
 async function run(actor='staff_1',asOf=today()) {
  const s=await snapshot(true,asOf),results=[];
  for(const [id,reservation] of s.reserved)results.push({id,reservation});
  const reported=new Set()
  for(const [client,error] of Object.entries(s.issues)){
   if(s.notices[client]||reported.has(error))continue
   reported.add(error)
   results.push({error,clients:Object.keys(s.issues).filter(id=>!s.notices[id]&&s.issues[id]===error)})
  }
  for(const p of s.proposals.filter(p=>['pending','confirmed'].includes(p.state))){
   if(s.reserved.has(p.id)||p.recoveryFor||p.retired.length||p.client_ids.some(id=>s.issues[id]))continue;try{validatePlan(p,p.client_ids.map(id=>s.clients.find(c=>c.id===id)),s.appointments)}
   catch(e){results.push({id:p.id,error:e.message})}
  }
  for(const c of s.clients.filter(c=>active(c)&&c.package_types?.some(t=>/^PT 1:[12]$/.test(t)))){
   if(s.links.some(l=>l.client_id===c.id&&l.split_start&&l.source_key===key(packages.context(c,[]))))continue; if(s.proposals.some(p=>['pending','confirmed'].includes(p.state)&&!p.excludedIds.includes(c.id)&&p.client_ids.includes(c.id)))continue;
   const cs=c.pt_partner_id?[c,s.clients.find(x=>x.id===c.pt_partner_id)]:[c];
   if(cs.length===2&&cs[1]?.pt_partner_id===c.id&&cs[1].id<c.id)continue;
   try{
    if(cs.some(x=>s.issues[x?.id]))continue; if(cs.some(x=>!active(x)))stop('coppia incompleta');
    if(s.proposals.some(p=>cs.some(x=>!p.excludedIds.includes(x.id)&&p.client_ids.includes(x.id)&&(['pending','confirmed'].includes(p.state)||p.plan.clients.some(z=>z.id===x.id&&z.source&&key(z.source)===key(packages.context(x,[])))))))continue;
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
 async function advance(actor,input,data,confirming=false){
  if(!actor||!approverId||actor!==approverId)throw Error('Solo Direzione');
  const s=data||await snapshot(),p=s.proposals.find(x=>x.id===input.id);
  const manual=p?.plan?.individual===true&&!confirming&&['verify','activate'].includes(input.action);
  if(!p||p.state!==(confirming?'pending':'confirmed')||p.version!==input.version||p.plan.serviceId!=='pt11'||
     p.client_ids.length!==1||p.retired.length||p.recoveryFor||(p.plan.individual&&!manual)||
     p.excludedIds.length||s.issues[p.client_ids[0]])throw Error('Rinnovo non attivabile o cambiato. Ricarica.');
  const id=p.client_ids[0],c=s.clients.find(x=>x.id===id);
  if(manual&&(!c?.updated_at||!(c?.sessions_total>0)))throw Error('Verifica separata richiesta. Controlla lo storico del ciclo precedente.');
  if(!active(c)||c.sessions_remaining!==0||!(c.sessions_total>0)||!c.updated_at)throw Error('Completa il ciclo precedente.');
  const rows=s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)));
  const spec=p.plan.clients[0], slots=p.plan.slots;
  if(!spec?.cycleId||!Number.isFinite(spec.amount)||spec.amount<0||!rows.length||
     rows.length!==spec.sessions||new Set(rows.map(a=>a.date)).size!==rows.length||
     ledger(c).cycles.some(z=>z.id===spec.cycleId))throw Error('Riserve incomplete o ciclo già presente.');
  const noBook=!/\[\/?NEACEA-PACKAGE-LEDGER-V1\]/.test(c.notes||'');
  const noSchedule=!/\[\/?NEACEA-SCHEDULE-V1\]/.test(c.notes||'');
  if(noBook){
   const ctx=packages.context(c,[]);
   if(ctx.id||spec.source?.cycleId!==''||!ctx.start||ctx.start!==spec.source.start||ctx.start>=p.plan.startDate||
      ![c.package_start,c.data_conferma,c.data_inizio].includes(ctx.start)&&!ctx.persisted||
      (c.notes||'').split('[CICLO-PACCHETTO ').length>2)
     throw Error('Verifica il collegamento al pacchetto precedente.');
  }
  if(new Set(rows.map(a=>a.id)).size!==rows.length||rows.some(a=>a.date<today()||(!confirming&&!a.notes.includes('[RINNOVO-CONFERMATO '+p.id+']'))||
    a.notes.split('[NEACEA-PT-SESSION-V1]').length!==2||a.notes.split('[RINNOVO-PREVISTO ').length!==2)||
    !noBook&&(c.notes.split('[NEACEA-PACKAGE-LEDGER-V1]').length!==2||c.notes.split('[/NEACEA-PACKAGE-LEDGER-V1]').length!==2||
    ledger(c).cycles.filter(z=>!z.closedAt).length!==1))throw Error('Registro o collegamenti da verificare.');
  let template=c,exception=false;
  if(noSchedule){
   if(p.plan.periods?.length||p.plan.choice||!slots.length||slots.some(x=>x.duration!==60||x.operatorId!==c.pt_assegnato))throw Error('Schema settimanale da verificare');
   template={...c,notes:(c.notes||'')+'\n[NEACEA-SCHEDULE-V1]'+JSON.stringify({version:1,cycle:spec.source,
      patterns:[{from:p.plan.startDate,slots:slots.map(({day,time})=>({day,time}))}]})+'[/NEACEA-SCHEDULE-V1]'};
  }
  for(const a of rows){
   const part=session.read(a)?.participants?.[id];
   exact(a.date);
   if(a.date<p.plan.startDate||a.service_id!=='pt11'||a.status!=='prenotato'||a.client_ids.length!==1||
    a.client_ids[0]!==id||a.operator_id!==c.pt_assegnato||a.duration_min!==60||
    part?.cycleId!==spec.cycleId||part.start!==p.plan.startDate||part.status!=='prenotato')
       throw Error('Verifica titolare, data, durata e trainer delle riserve.');
   if(!selected(p.plan,a.date).some(x=>x.day===new Date(a.date+'T12:00Z').getUTCDay()&&x.time===a.start_time.slice(0,5)&&x.operatorId===a.operator_id&&x.duration===a.duration_min))exception=true;
  }
  if(noBook){
   const history=new Set();
   for(const a of s.appointments){
    if(!a.client_ids?.includes(id)||!['pt11','pt12'].includes(a.service_id)||!['fatto','noshow'].includes(a.status)||a.notes?.includes('[RINNOVO-PREVISTO '))continue;
    const prev=session.read(a)?.participants?.[id];
    if(prev?.start===spec.source.start&&prev.cycleId)history.add(prev.cycleId);
   }
   if(history.size>1||history.has(spec.cycleId))throw Error('Lo storico indica più cicli o coincide con il nuovo. Controlla il pacchetto precedente.');
   template={...template,[verifiedSource]:{start:spec.source.start,archiveId:[...history][0]}};
  }
  // SQL checks the original reservation IDs, dates, status, roles and operator under a lock.
  const clients=activationClients(p,[template],exception?[]:rows);
  const mode=exception?'reviewed':noBook||noSchedule?'booked':'ordinary';
  if(manual){
   if(mode!=='ordinary'||p.plan.issue||!Number.isInteger(spec.sessions)||spec.sessions>100||
      c.pt_partner_id||spec.id!==id||rows.some(a=>Object.keys(session.read(a).participants).length!==1))
     throw Error('Verifica titolare, ciclo e orari delle riserve.');
   validatePlan(p,[c],rows);
   const agenda=rows.map(a=>[a.id,a.date,a.start_time.slice(0,5),a.operator_id,a.duration_min])
     .sort((a,b)=>a[1].localeCompare(b[1]));
   const payload={id:p.id,version:p.version,mode,clients,agenda};
   if(input.action==='verify'){
    const check=await rpc(actor,'verify_individual',payload);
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
  const result=await rpc(actor,confirming?'confirm':'activate',{id:p.id,version:p.version,mode,clients});
  if(result?.state!=='activated'||result.id!==p.id)throw Error('Attivazione non confermata, rileggi il quadro.');
  return result;
 }
 // Only after a persisted owner write. Listing, verification and the timer stay read-only.
 async function afterLesson(actor,result){
  const a=result?.appointment;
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
 async function scheduleCheck(actor,p,s,input){
  if(p.state!=='pending'||p.plan.serviceId!=='pt11'||p.plan.individual||p.plan.issue||
    p.recoveryFor||p.retired.length||p.excludedIds.length)return null;
  const c=s.clients.find(x=>x.id===p.client_ids[0]),plan=p.plan,spec=plan.clients[0];
  const rows=s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p))).sort((a,b)=>a.date.localeCompare(b.date));
  const view={remaining:c?.sessions_remaining,last:ordinaryEnd([c],s.appointments)};
  const block=reason=>({...view,reason});
  if(!actor||!approverId||actor!==approverId)return block('Serve la Direzione per confermare.');
  if(rows.length!==spec.sessions)return block('Copertura incompleta. Controlla le sedute mancanti nel Quadro.');
  if(!active(c)||p.client_ids.length!==1||s.issues[c.id])return block('Controlla ciclo e partecipante.');
  const dates=new Set(),problems=[];
  for(const a of rows){
   const members=session.read(a)?.participants,link=members?.[c.id];
   if(a.service_id!=='pt11'||a.client_ids?.length!==1||a.client_ids[0]!==c.id||!link||
    Object.keys(members).length!==1||link.cycleId!==spec.cycleId||link.start!==plan.startDate||link.status!==a.status)
    return block('Riserve e ciclo non coincidono. Verifica le sedute nel Quadro.');
   const conflict=agendaConflict(a,s.appointments.filter(b=>b.id!==a.id));
   if(conflict)problems.push({appointment:a.id,date:a.date,problem:conflict});
   if(dates.has(a.date))problems.push({appointment:a.id,date:a.date,problem:'Doppia prenotazione'});
   dates.add(a.date);
  }
  if(problems.length)return {...block('Conflitto. Controlla le sedute in agenda.'),problems};
  let originalError;
  try{validatePlan(p,[c],rows)}catch(e){originalError=e.message}
  const missing=['orari assenti o ambigui','registro pacchetto assente o ambiguo'].some(m=>originalError==='Quadro pacchetto → Orari abituali: '+m);
  // Retain the protected, independently verified legacy paths. Never use them
  // to fix a stale weekly pattern or an unapproved schedule exception.
  if(missing||rows.some(a=>a.status!=='prenotato'||a.date<today())){
   if(!originalError||missing&&c.sessions_remaining===0)return null;
   return block(originalError);
  }
  const sources=plan.fixedMinutes===60?[c]:[{...c,legacyRenewalDuration:true}];
  let target;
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
   for(const a of rows){
    const day=new Date(a.date+'T12:00Z').getUTCDay(),slot=selected(target,a.date).find(x=>x.day===day);
    if(!slot||slot.time!==a.start_time.slice(0,5)||slot.operatorId!==a.operator_id||slot.duration!==a.duration_min||
      a.operator_id!==c.pt_assegnato||a.duration_min!==60||a.date<plan.startDate||plan.choice&&!plan.choice.includes(day)){
     problems.push({appointment:a.id,date:a.date,problem:a.duration_min!==60?'Attivazione ordinaria prevista per sedute da 60 min':a.operator_id!==c.pt_assegnato?'Trainer diverso da quello assegnato':!slot?'Giorno fuori schema':a.date<plan.startDate?'Prima della decorrenza':plan.choice&&!plan.choice.includes(day)?'Giorno escluso':'Orario, durata o trainer diversi',
        actual:{day,time:a.start_time.slice(0,5),operatorId:a.operator_id,duration:a.duration_min},expected:slot,
        effective:weekly.patterns(c).map(x=>x.from).filter(x=>x<=a.date).sort().at(-1)});
    }
   }
   if(problems.length){
    if(!view.changes.length&&originalError?.endsWith(': date presenti incompatibili')&&c.sessions_remaining===0&&plan.slots.length===1&&
       !plan.periods?.length&&!plan.choice&&rows.every(a=>a.operator_id===c.pt_assegnato&&a.duration_min===60&&a.date>=plan.startDate)&&
       (await db('rpc/calendar_reserved_review',{method:'POST',body:{}})).some(x=>x.pid===p.id&&x.rev===p.version&&x.verdict==='covered'))return null;
    return {...block('Riserve diverse dagli orari abituali. Verifica le date indicate nel Quadro.'),problems};
   }
   validatePlan({...p,plan:target},[c],rows);
  }catch(e){return block(e instanceof SyntaxError?'Controlla il registro e gli orari del ciclo.':e.message)}
  const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
  const payload={id:p.id,version:p.version,original:plan,target,remaining:c.sessions_remaining,stamp:c.updated_at,
    notesHash:hash(c.notes),agenda:rows.map(a=>[a.id,a.date,a.start_time.slice(0,5),a.duration_min,a.operator_id,a.status])};
  view.check=hash(JSON.stringify(payload));
  view.realign=!!view.changes.length;
  if(input){
   if(p.version!==input.version||input.scheduleCheck!==view.check||view.realign!==(input.acceptSchedule===true))
     throw Error('Rileggi gli orari in Rinnovi previsti prima di confermare.');
   payload.apply=true;payload.accepted=view.realign;
   if(c.sessions_remaining===0)payload.clients=activationClients({...p,plan:target},[c],rows);
  }
  const response=await db('rpc/calendar_pt_schedule_confirm',{method:'POST',body:{p_actor_id:actor,p_payload:payload}});
  if(response?.blocked)return block(response.blocked);
  if(input){
   if(!['activated','confirmed'].includes(response?.state)||response.id!==p.id)throw Error('Riapri Rinnovi previsti e controlla lo stato prima di riprovare.');
   return {saved:response};
  }
  return response?.ready?view:block('Verifica non disponibile. Riapri i rinnovi.');
 }
 async function handle(actor,input){
  if(input.action==='activate')return advance(actor,input);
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
   const result=await run(actor);input={action:'list',generationErrors:result.results.filter(r=>r.error)};
  }
  if(input.action==='list'){
   const s=await snapshot('list')
   for(const p of s.proposals.filter(x=>x.state==='pending'&&x.plan.serviceId==='pt11'&&!x.plan.individual&&x.client_ids.every(id=>!s.issues[id]))){
    try{p.schedule=await scheduleCheck(actor,p,s)}
    catch{p.schedule={reason:'Verifica non conclusa. Riapri i rinnovi e controlla ciclo e collegamenti nel Quadro.'}}
   }
   return {recoveries:actor===approverId?s.proposals.filter(p=>p.recoveryFor&&!s.issues[p.recoveryFor]).map(p=>({client:p.recoveryFor,id:p.id,version:p.version})):[],history:s.history,issues:{...s.issues,...s.notices},separated:actor===approverId?s.links.filter(l=>l.split_start&&s.clients.some(c=>c.id===l.client_id&&key(packages.context(c,[]))===l.source_key)).map(l=>({client:l.client_id,start:l.split_start,skip:l.skip_day})):[],generationErrors:input.generationErrors||[],unresolved:s.appointments.filter(a=>a.status==='prenotato'&&a.date<today()&&['pt11','pt12','circuit'].includes(a.service_id)&&a.client_ids.some(id=>s.clients.find(c=>c.id===id)?.active!==false)).map(a=>({id:a.id,date:a.date,time:a.start_time.slice(0,5),clientIds:a.client_ids,names:a.client_ids.map(id=>{const c=s.clients.find(c=>c.id===id);return `${c?.nome||''} ${c?.cognome||''}`.trim();})})),proposals:s.proposals.filter(p=>['pending','confirmed'].includes(p.state)&&p.client_ids.every(id=>!s.issues[id]&&active(s.clients.find(c=>c.id===id)))).map(p=>({...p,alignment:approverId&&actor===approverId?alignment(p,s):null,scheduled:s.appointments.filter(a=>a.status!=='annullato'&&a.notes?.includes(tag(p)))
    .map(a=>({date:a.date,time:a.start_time.slice(0,5),duration:a.duration_min})).sort((a,b)=>a.date.localeCompare(b.date)),...(p.plan.serviceId==='pt11'&&actor===approverId?{manualRemaining:s.clients.find(c=>c.id===p.client_ids[0])?.sessions_remaining}:{}),firstBooking:s.appointments.filter(a=>a.status==='prenotato'&&a.notes?.includes(tag(p))).map(a=>a.date).sort()[0]||null,canActivate:!!approverId&&actor===approverId&&p.state==='confirmed'&&p.plan.serviceId==='pt11'&&(!p.plan.individual||p.plan.individual===true&&!p.recoveryFor&&!p.excludedIds.length)&&!p.retired.length&&!p.plan.issue&&p.client_ids.length===1&&s.clients.find(c=>c.id===p.client_ids[0])?.sessions_remaining===0,names:p.client_ids.map(id=>{const c=s.clients.find(c=>c.id===id);return `${c?.nome||''} ${c?.cognome||''}`.trim();}),performed:s.appointments.filter(a=>a.notes?.includes(tag(p))&&['fatto','noshow'].includes(a.status)).length,booked:s.appointments.filter(a=>a.notes?.includes(tag(p))&&a.status==='prenotato').length}))};}
  if(!['edit','confirm','decline'].includes(input.action))throw Error('Azione rinnovo non valida');
  const s=await snapshot(),p=s.proposals.find(p=>p.id===input.id);if(!p)throw Error('Proposta non trovata');if(p.client_ids.some(id=>s.issues[id]))stop('Verifica ciclo e partecipanti');if(p.recoveryFor||p.retired.length)stop('Ciclo separato, proposta protetta');
  if(p.plan.individual&&(!['edit','confirm'].includes(input.action)||!approverId||actor!==approverId))stop('Riserva individuale protetta')
  const group=p.client_ids.map(id=>s.clients.find(c=>c.id===id));
  if(input.action!=='decline'&&p.state!=='pending'&&!(input.action==='edit'&&p.state==='confirmed'))stop('proposta già confermata');
  if(input.action==='confirm'){
   const check=await scheduleCheck(actor,p,s,input);
   if(check?.reason)throw Error(check.reason);
   if(check?.saved)return check.saved;
   if(input.scheduleCheck||input.acceptSchedule)throw Error('Proposta cambiata. Riapri i rinnovi.');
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
    return rpc(actor,'edit',{id:p.id,version:input.version,keepDates:true,...(terms?{termsOnly:true}:{}),plan:{...p.plan,clients}});
   }

   const slots=strictPlan(group,input.startDate,clients[0].sessions);
   if(input.slots&&shape(slots)!==shape(input.slots))stop('orari modificati');
   const next={...p,plan:{...p.plan,...(input.startDate!==p.plan.startDate?{manualStart:input.alignCheck==null}:{}),fixedMinutes:60,startDate:input.startDate,slots,periods:periods(group,input.startDate,slots),issue:'',clients}};
   if(s.appointments.some(a=>a.notes?.includes(tag(p))&&['fatto','noshow'].includes(a.status))&&next.plan.startDate!==p.plan.startDate)throw Error('La decorrenza resta invariata dopo la prima lezione svolta');
   if(separate&&!linked.length){
    validatePlan(next,group,[]);
    if(input.startDate<today())stop('Data passata');
    return rpc(actor,'edit',{id:p.id,version:input.version,plan:next.plan,appointments:[],noBookings:true});
   }
   // appointmentsFor validates the retained history, then the entire replacement.
   // The old future reservations are the input to replace, not the new schedule.
   if(s.appointments.some(a=>a.notes?.includes(tag(p))&&a.status==='prenotato'&&a.date<today()))
    throw Error('Verifica prima le sedute passate ancora prenotate.');
   const replacements=appointmentsFor({...next,state:'pending'},linked,today(),group,s.appointments);
   if(p.plan.individual){
    if(p.state==='pending'&&replacements.length>linked.length)stop('Modifica prima la decorrenza a parità di lezioni riservate, poi aggiungi le sedute.');
    for(const a of replacements)if(a.status==='prenotato'&&!a.notes.includes('[APPROVAZIONE-NOTIFICA-RICHIESTA]'))a.notes+='\n[APPROVAZIONE-NOTIFICA-RICHIESTA]';
   }
   return rpc(actor,"edit" ,{id:p.id,version:input.version,plan:next.plan,appointments:replacements});
  }
  const saved=await rpc(actor,input.action,{id:p.id,version:input.version});
  if(input.action==='confirm'&&saved?.state==='confirmed'&&p.plan.serviceId==='pt11'&&!p.plan.individual&&group[0]?.sessions_remaining===0){
   try{return await advance(actor,saved)}
   catch{return {...saved,activationError:'Controlla lo stato del ciclo e le date prima di riprovare.'}}
  }
  return saved;
 }
 async function tick(asOf){const {results}=await run(undefined,asOf);return {review:results.filter(x=>x.error||x.reservation&&x.reservation!=='covered').length,proposals:results.filter(x=>x.preview).length}}
 return {run,handle,snapshot,tick,afterLesson};
}
module.exports={alignment,infer,appointmentsFor,activationClients,createService};
