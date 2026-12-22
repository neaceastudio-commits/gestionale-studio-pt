function unavailable(rows,date,s){
 const min=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
 return rows.some(a=>{
 if((a.service_id??a.serviceId)!=='blocco'||a.status==='annullato'||a.date!==date||(a.operator_id??a.operatorId)!==s.operatorId)return false
 const t=min(a.start_time??a.startTime),end=t+Number(a.duration_min??a.durationMin),start=min(s.time)
 if(!Number.isFinite(end)||end<=t)throw Error('Blocco non valido')
 return t<start+Number(s.duration)&&end>start
 })
}

const RenewalPolicy=(()=>{
const weekly=PackageSchedule
const DAYS = ['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
const active = c => c && c.active !== false && !/ibern|non\s+rinnova|eliminat/i.test(c.stato_abbonamento || '');
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date());
const plus = (date,n) => new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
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
function packageSlots(c,date){
 const notes=c.notes||'';
 if(notes.split('[NEACEA-PACKAGE-LEDGER-V1]').length!==2||notes.split('[/NEACEA-PACKAGE-LEDGER-V1]').length!==2)stop('registro pacchetto assente o ambiguo');
 const current=ledger(c).cycles.filter(z=>!z.closedAt);
 if(current.length!==1||!current[0].id)stop('pacchetto non univoco');
 const duration=current[0].sessionDurationMin;
 if(!Number.isInteger(duration)||duration<15||duration>240||duration%15)stop('indica la durata unica del pacchetto');
 const raw=JSON.parse(notes.split('[NEACEA-SCHEDULE-V1]')[1].split('[/NEACEA-SCHEDULE-V1]')[0]);
 if(!raw.cycle||raw.cycle.cycleId!==current[0].id||raw.cycle.start!==current[0].startDate)stop('orari di un altro pacchetto');
 const list=weekly.at(c,date);
 if(!Array.isArray(list)||list.some(x=>'duration' in x&&x.duration!==duration))stop('orari o durata discordanti');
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

function plan(group,start,n,choice){
 const all=strictPlan(group.map(c=>({...c,pt_partner_id:c.ptPartnerId,package_types:c.packageTypes,pt_assegnato:c.ptAssegnato,stato_abbonamento:c.statoAbbonamento})),start,n)
 const slots=choice?all.filter(x=>choice.includes(x.day)):all
 if(!slots.length||choice&&slots.length!==choice.length)stop('seleziona almeno una fascia valida')
 if(group.some(c=>c.ptAssegnato!==slots[0].operatorId)||start<today())stop('PT o data da verificare')
 const rows=[]
 for(let i=0;rows.length<n&&i<730;i++){
 const date=plus(start,i),s=atDate(group,date,slots[0].operatorId).find(x=>(!choice||choice.includes(x.day))&&x.day===new Date(date+'T12:00Z').getUTCDay())
 if(group.length===1&&group[0].splitStart===start&&group[0].skipDay===date)continue;if(s&&unavailable(State.getAppointments(),date,s))continue;if(s)rows.push({...s,date})
 }
 if(rows.length!==n)stop('piano incompleto')
 return {slots,rows}
}
function renew(group,c,metrics,input){
 const {slots}=plan(group,input.startDate,Number(input.sessions))
 const r=PackageLedger.renew(c,metrics,{...input,frequency:slots.length+' volte a settimana',days:slots.map(s=>DAYS[s.day]),time:slots[0].time,operatorId:slots[0].operatorId})
 r.cycle.sessionDurationMin=slots[0].duration
 const next={version:1,cycle:{cycleId:r.cycle.id,start:r.cycle.startDate},patterns:[{from:r.cycle.startDate,slots:slots.map(({day,time})=>({day,time}))},...weekly.patterns(c).filter(p=>p.from>r.cycle.startDate)]}
 r.client.notes=weekly.strip(PackageLedger.serialize(r.client.notes,r.ledger))+'\n[NEACEA-SCHEDULE-V1]'+JSON.stringify(next)+'[/NEACEA-SCHEDULE-V1]'
 return r
}
return {plan,renew}
})()
