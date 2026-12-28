'use strict'
const {change,view}=require('./rinnovi-motore.cjs')
const {isDeepStrictEqual}=require('node:util')
const allowed=new Set('recuperato rete invia conferma pacchetto preventivo schema sposta aggiungi scegli trainer piano scarta coppia individuale si versa quote pausa riprendi rinvia assenza svolta annulla riepilogo rinuncia decorrenza testo approva elimina'.split(' '))
function clean(s){
 const {other,history,foreign,authorizedDrafts,approved,...v}=view(s)
 return v
}
async function handle(db,actor,{id,rev,key,op,args={}}){
 const rpc=(action,body={})=>db('rpc/calendar_rinnovi_v2',{method:'POST',body:{p_actor:actor,p_input:{action,id,key,...body}}})
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
 const present=async (state,deliver=true)=>{
  const receipts=await require('./rinnovi-consegne.cjs').reconcile(db,actor,state,deliver)
  return clean({...state,...receipts})
 }
 if(['testo','approva','invia'].includes(op)&&/^[a-f0-9-]{36}$/.test(id)){
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p){
   if(actor!==process.env.RENEWAL_APPROVER_ID||p.version!==rev)throw Error('Rileggi il rinnovo come Direzione')
   if(op!=='testo'&&process.env.CALENDAR_RENEWALS_DRAFTS!=='simulation')throw Error('Consegna non attiva. Mantieni la bozza.')
   return rpc('bozza',{rev,op,args})
  }
 }
 if(op==='preventivo'&&Number.isSafeInteger(args.n)&&args.n>=1&&args.n<=100&&actor===process.env.RENEWAL_APPROVER_ID){
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p){
   if(rev!==p.version||p.state!=='pending'||p.plan.serviceId!=='pt11')throw Error('Rileggi il pacchetto della proposta.')
   const spec=p.plan.clients[0]
   const price=spec.sessions===args.n?Math.round(spec.amount*100):JSON.parse(process.env.CALENDAR_RENEWALS_PRICES||'{}').pt11?.[args.n]
   return {quote:Number.isSafeInteger(price)&&price>=0?price:null}
  }
 }
 if(['recuperato','riepilogo','modificaAttivo','pausa','riprendi','annulla'].includes(op)&&/^[a-f0-9-]{36}$/.test(id)){
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p?.state==='activated')return rpc('attivo',{op,rev,args,stamp:args.stamp})
 }
 if(['anteprimaRinvio','rinvia','decorrenza'].includes(op)&&/^[a-f0-9-]{36}$/.test(id)){
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p){
   if(p.version!==rev)throw Error('Il rinnovo è già cambiato in un’altra finestra. Questo rinvio non è stato salvato. Riapri il rinnovo e controlla le date prima di riprovare.')
   if(p.plan.serviceId!=='pt11'||p.plan.individual||!['pending','confirmed'].includes(p.state)||args.d<=p.plan.startDate||args.d<today())throw Error('Scegli una data successiva.')
   const native=require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID,scope:null})
   const result=await native.handle(actor,{action:op==='anteprimaRinvio'?'previewEdit':'edit',id,version:rev,clients:p.plan.clients,startDate:args.d,previewKey:args.previewKey,defer:op!=='decorrenza',replanPast:op==='decorrenza'?args.replanPast:null})
   if(op==='anteprimaRinvio')return result
   return {rev:result.version,state:result.state}
  }
 }
 if(['schema','piano'].includes(op)&&/^[a-f0-9-]{36}$/.test(id)){
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p){
   if(!Array.isArray(args.slots)||args.slots.length!==args.freq)throw Error('Indica tutti gli orari')
   return require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID,scope:null}).handle(actor,{action:'frequenza',id,version:rev,schema:args.slots,check:args.check,accept:op==='piano'&&args.accept===true})
  }
 }
 if(op==='scegli'&&/^[a-f0-9-]{36}$/.test(id)){
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p){
   if(args.accept!==true)return {changed:false}
   const x=p.plan.openDates?.find(z=>z.date===args.d)
   if(!x||p.state!=='pending'||p.version!==rev||p.plan.serviceId!=='pt11'||!args.tr||args.d<today())throw Error('Rileggi le date da scegliere')
   return rpc('scelta',{rev,args,limit:Math.min(6,Number(process.env.CALENDAR_ROOM_SAFETY)||6)})
  }
 }
 const limit=Math.min(6,Number(process.env.CALENDAR_ROOM_SAFETY)||6)
 if(op==='condividi')return rpc(op,{rev,limit,args})
 if(op==='elenco'){
  // Derive native cards from the authoritative agenda. No duplicate lifecycle, no inferred payments.
  const native=require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID,scope:null})
  const {proposals}=await native.handle(actor,{action:'list'})
  for(const p of proposals)if(p.state==='pending'&&p.schedule?.problems?.some(x=>x.problem==='Trainer diverso da quello assegnato'))p.transfer=await rpc('condividi',{id:p.id,rev:p.version,limit})
  const ids=new Set(proposals.map(p=>p.id))
  const {items:all,activated=[],currentPT=[]}=await rpc('list');for(const x of [...activated,...currentPT])ids.add(x.id)
  const items=all.filter(s=>!s.nativeCash)
  const cash=new Map()
  for(const s of all.filter(s=>s.nativeCash))cash.set(s.id,await present(s))
  const apple=new Set((await rpc('pendingApple')).ids)
  const totals=p=>{
   const f=p.plan.future,linked=cash.get(p.id),paid=linked?.paid||0,price=f?f.price:p.plan.clients.reduce((a,b)=>a+Math.round(b.amount*100),0)
   const remaining=f?.shares?Object.fromEntries(f.people.map(id=>[id,f.shares[id]-Object.values(linked?.cash||{}).filter(x=>x.p===id).reduce((a,b)=>a+b.value,0)])):null
   return {remaining,labels:p.futureNames||p.names,pair:p.plan.serviceId==='pt12',future:f,paid,price,due:price==null?null:Math.max(0,price-paid),excess:price==null?0:Math.max(0,paid-price),suspended:linked?.suspended||0,
    pending:linked?.pending||(apple.has(p.id)?['Apple']:[]),cashRev:linked?.rev||1,people:f?.people||p.plan.clients.map(c=>c.id),
    today:today(),trainers:[],canPay:(p.plan.serviceId!=='pt12'||f?.mode==='singolo'||!!f?.shares||!!f?.owner)&&process.env.CALENDAR_RENEWALS_DELIVERY==='enabled'&&Number.isSafeInteger(price)}
  }
  if(items.some(s=>ids.has(s.id)))throw Error('Rinnovo presente due volte. Torna a Rinnovi previsti e verifica il ciclo originale.')
  return {items:[...activated.map(x=>({...x,native:true,archived:true,name:x.positions.map(p=>p.label).join(' + '),state:'Attivo',rows:[],alerts:[],pending:apple.has(x.id)?['Apple']:[],booked:x.positions[0].booked,n:x.positions[0].credits})),...proposals.map(p=>({
   ...totals(p),transfer:p.transfer||[],ordinary:p.plan.serviceId==='pt11'&&!p.plan.individual&&!p.plan.future&&!p.plan.choice&&!p.plan.periods?.length&&!p.plan.openDates&&!p.plan.replacements,past:p.scheduled.filter(x=>x.date<today()&&x.status==='prenotato').map(x=>[x.id,x.date]),openDates:p.plan.openDates||[],slots:p.plan.renewalHours?.slots||p.plan.slots||[],last:p.schedule?.last||p.nativeLast,partial:p.state==='confirmed'&&p.plan.serviceId==='pt11'&&(p.plan.renewalHours?p.plan.renewalHours.slots.length===p.plan.renewalHours.frequency:!p.plan.individual)&&p.booked<p.plan.clients[0]?.sessions,id:p.id,rev:p.version,native:true,name:(p.futureNames||p.names).join(' + '),n:p.plan.future?.n||p.plan.clients[0]?.sessions,booked:p.booked,
   state:p.state==='confirmed'?'Confermato':'Da confermare',confirms:Number(p.state==='confirmed'),start:p.plan.startDate,
   rows:p.scheduled.map(a=>{const [h,m]=a.time.split(':').map(Number);return {d:a.date,t:h*60+m,end:h*60+m+a.duration,tr:a.trainer||'Agenda',names:a.names}}),
   alerts:[p.plan.issue,p.schedule?.reason,...(p.booked<p.plan.clients[0].sessions?(p.plan.openDates||[]).filter(x=>!p.scheduled.some(a=>a.date===x.date)).map(x=>x.date+' · '+x.time+' · '+x.reason+(x.other?' · In agenda '+x.other.time+' per '+x.other.duration+' minuti':'')+'. Verifica la data in Agenda.'):[])].filter(Boolean)
  })),...currentPT.map(x=>{
     const mov=cash.get(x.id),paid=mov?.paid||0
     return {...x,native:true,current:true,rows:[],alerts:[],state:'Attivo',paid,due:Math.max(0,x.price-paid),suspended:mov?.suspended||0,
       pending:[...new Set([...(mov?.pending||[]),...(apple.has(x.id)?['Apple']:[])])]}
   }),...await Promise.all(items.map(s=>present(s))),
    ...[...cash.values()].filter(s=>!ids.has(s.id)).map(s=>({...s,native:true,archived:true,name:'Versamenti del ciclo concluso',state:s.decision?'Rinunciato':'Storico',alerts:s.decision?['Acconto conservato. Decidi come gestirlo con Incassi. Nessun rimborso automatico.']:[],booked:0,n:0}))].sort((a,b)=>Number(!!b.alerts?.length)-Number(!!a.alerts?.length))}
 }
 if(!/^[a-zA-Z0-9_-]{1,120}$/.test(id))throw Error('Proposta non valida')
 if(['adesioni','sospendiPosti','aderisci','ritira','singolo','affianca','ripartisci'].includes(op)){
  if(!Number.isSafeInteger(rev)||!/^[-a-zA-Z0-9_]{1,90}$/.test(key))throw Error('Rileggi il rinnovo')
  return require('./rinnovi-adesioni.cjs').handle(db,actor,{op,id,key,rev,args})
 }
 if(op==='confermaPosti'||op==='attivaPosti'){
  const native=require('./expected-renewals').createService({db,approverId:process.env.RENEWAL_APPROVER_ID,scope:null})
  if(!Number.isSafeInteger(rev))throw Error('Rileggi il rinnovo')
  if(op==='attivaPosti'){
   const saved=await native.handle(actor,{action:'activate',id,version:rev})
   return {rev:saved.version,state:saved.state}
  }
  const [p]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(p?.plan?.future&&p.state==='activated'&&p.version===rev+2)return {rev:p.version,state:'activated'}
  if(!p?.plan?.future?.ready)throw Error('Completa adesioni e prezzo')
  if(p.state==='confirmed'&&p.version===rev+1)return {rev:p.version}
  if(p.state!=='pending'||p.version!==rev)throw Error('Rileggi il rinnovo')
  const saved=await native.handle(actor,{action:'confirm',version:rev,id})
  return {rev:saved.version,state:saved.state}
 }
 if(op==='completaFasce'){
  const {slots,trainer,booked}=args
  if(!actor||actor!==process.env.RENEWAL_APPROVER_ID||!Number.isSafeInteger(rev)||!Number.isSafeInteger(booked)||
     typeof trainer!=='string'||!trainer||!Array.isArray(slots)||!slots.length||slots.length>7||
     slots.some(x=>!Number.isInteger(x?.day)||x.day<0||x.day>6||typeof x.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))||
     new Set(slots.map(x=>x.day)).size!==slots.length)throw Error('Indica giorni diversi e un orario valido per ogni fascia.')
  return rpc('completa',{version:rev,booked,schema:{trainer,appendSlots:slots.map(({day,time})=>({day,time}))}})
 }
 if(op==='completaDate'&&!Array.isArray(args.schema))throw Error('Rileggi le fasce prima di riservare.')
 if(op==='leggiOrari'||op==='completaDate')return rpc(op==='leggiOrari'?op:'completa',{version:rev,booked:args.booked,schema:args.schema})
 if(op==='acconto'){
  if(process.env.CALENDAR_RENEWALS_DELIVERY!=='enabled')throw Error('Collegamento Incassi non attivo')
  if(!Number.isInteger(args.version)||!Number.isInteger(rev)||!Number.isSafeInteger(args.value)||args.value<=0||!/^\d{4}-\d{2}-\d{2}$/.test(args.d)||args.d>today()||!Number.isFinite(Date.parse(args.d))||new Date(args.d).toISOString().slice(0,10)!==args.d)throw Error('Controlla data e importo')
  const [proposal]=await db('calendar_expected_renewals',{query:'?select=id,plan,state,version&id=eq.'+encodeURIComponent(id)+'&limit=1'})
  if(proposal?.plan.serviceId==='pt12'){
   const f=proposal.plan.future
   if(!f?.people.includes(args.p)||(!f.shares&&f.mode!=='singolo'&&f.owner!==args.p))
    throw Error('Apri Adesioni e scegli l’intestatario del totale o le quote separate prima del versamento.')
  }
  await rpc('bind',{version:args.version})
 }
 const {state:s,prior}=await rpc('read')
 if(s.nativeCash){
  if(op==='apri')return present(s)
  if(op!=='acconto'||!s.people.includes(args.p))throw Error('Apri il rinnovo originale')
  s.today=today()
  return present(await transition(s,prior,{op:'versa',args,key,rev},rpc))
 }
 if(op==='acconto')throw Error('Controlla la scheda originale')
 if(op==='apri')return present(s)
 if(!allowed.has(op))throw Error('Comando non disponibile')
 return present(await transition(s,prior,{op,args,key,rev},rpc),op==='versa')
}
async function transition(s,prior,{op,args={},key,rev},rpc){
 const request={op,args}
 if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,90}$/.test(key)||Object.hasOwn(Object.prototype,key))throw Error('Identificativo non valido')
 if(prior){
  if(!isDeepStrictEqual(JSON.parse(JSON.stringify(request)),prior))throw Error('Tentativo diverso')
  return s
 }
 if(rev!==s.rev)throw Error('Versione cambiata. Rileggi la proposta')
 if(args.tr&&!s.trainers.includes(args.tr)||args.slots?.some(z=>!s.trainers.includes(z.tr)))throw Error('Verifica il trainer')
 if(op==='coppia'&&!s.partners.includes(args.p))throw Error('Partecipante non ammesso')
 change(s,op,args,key)
 s.rev++
 return rpc('save',{request,state:s})
}
module.exports={handle,transition}
