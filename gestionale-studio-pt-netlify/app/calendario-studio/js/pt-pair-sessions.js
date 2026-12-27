/* Owner pair planning; presence belongs to each client, compensation to the session. */
(function(){
 'use strict';
 const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const name=c=>[c.nome,c.cognome].filter(Boolean).join(' ');
 const value=id=>document.getElementById(id)?.value||'';
 const localDateStr=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
 const money=cents=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(cents/100);
 const weekdays=['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
 let firstId='',plan=null,busy=false,renewFirst=true,solo=false,joinPlan=null;
 const eligible=c=>c.active!==false&&!/ibern/i.test(c.statoAbbonamento||'')&&(c.packageTypes||[]).includes('PT 1:2');
 function panel(title,body,footer){UI.openModal(`<div class="modal-header"><h2>${title}</h2><button class="modal-close" onclick="UI.closeModal()">×</button></div><div class="modal-body pt-pair-panel"><p id="pair-plan-error" class="form-warning" role="alert" tabindex="-1" hidden></p>${body}</div><div class="modal-footer">${footer}</div>`);}
 function showPlanError(error){
  const message=error.message||'Verifica il piano prima di confermare';
  const alert=document.getElementById('pair-plan-error');
  if(alert){alert.textContent=message;alert.hidden=false;alert.scrollIntoView?.({block:'nearest'});alert.focus?.();}
  UI.showToast(message,'error');
 }
 function available(c,appointments=State.getAppointments()){return Math.max(0,Number(c.sessionsRemaining||0)-appointments.filter(a=>a.status==='prenotato'&&a.clientIds?.includes(c.id)&&Services.serviceUsesPackageSessions(a.serviceId)&&Services.appointmentInCurrentPackageCycle(a,c)).length);}
 function fields(c,index){const m=Services.getClientSessionMetrics(c);if(!renewFirst)return `<fieldset><legend>${escape(name(c))}</legend><p>Sedute ancora da programmare nel pacchetto corrente: ${available(c)}.</p></fieldset>`;return `<fieldset><legend>${escape(name(c))}</legend><p>Residuo registrato: ${escape(c.sessionsRemaining)} · Presenze: ${m.completed} · Assenze scalate: ${m.chargedAbsences||0}</p><label><input type="checkbox" id="pair-renew-${index}" ${index===0&&renewFirst?'checked':''}> Rinnova il pacchetto di questa persona</label><p>Se non selezionato, usa il pacchetto corrente. Il residuo del vecchio ciclo resta nello storico e non si somma al nuovo.</p><label>Nuove sedute <input id="pair-count-${index}" type="number" min="1" max="100" value="${escape(c.sessionsTotal||8)}"></label><label>Importo pacchetto € <input id="pair-amount-${index}" type="number" min="0" step="0.01" value=""></label><label>Incasso ricevuto € <input id="pair-paid-${index}" type="number" min="0" step="0.01" value="0"></label><label>Data incasso <input id="pair-payment-${index}" type="date"></label></fieldset>`;}
 async function open(id,renew=true){
  if(!App.guardStudioManagement())return;
  if(renew&&typeof ExpectedRenewals!=='undefined'&&await ExpectedRenewals.forClient(id))return;
  firstId=id;plan=null;joinPlan=null;renewFirst=renew;solo=false;
  const client=Services.getClient(id);if(!client||!eligible(client))return UI.showToast('Serve un cliente attivo con pacchetto PT 1:2','error');
  const partner=Services.getClient(client.ptPartnerId);
  if(!renew&&partner&&(partner.active===false||/ibern/i.test(partner.statoAbbonamento||''))){
   return panel('Completa il pacchetto corrente PT 1:2',`<p>Il partner ${escape(name(partner))} è sospeso. Puoi recuperare da solo le ${available(client)} lezioni ancora da programmare.</p><p>Il tuo pacchetto resta PT 1:2. Le sedute individuali useranno soltanto il tuo residuo; il pacchetto del partner resta conservato. Compenso PT individuale: ${money(1000)} per ora.</p>`,`<button class="btn-primary" onclick="PTPairSessions.openSolo('${escape(id)}')">Recupera da solo</button>`);
  }
  panel(renew?'Calendario e rinnovo PT 1:2':'Completa il pacchetto corrente PT 1:2',`${renew?'':'<p>Programma le sedute mancanti o da recuperare nei pacchetti correnti. Le date del prossimo rinnovo restano separate.</p>'}<p>Una seduta condivisa per due persone. Pacchetti, incassi e presenze restano separati.</p><label>Partner <select id="pair-partner"><option value="">Seleziona la seconda persona</option>${State.getClients().filter(c=>c.id===client.ptPartnerId&&eligible(c)).sort((a,b)=>name(a).localeCompare(name(b),'it')).map(c=>`<option value="${escape(c.id)}" selected>${escape(name(c))}</option>`).join('')}</select></label>`,`<button class="btn-primary" onclick="PTPairSessions.configure()">Continua</button>`);
 }
 function openSolo(id){
  if(!App.guardStudioManagement())return;
  firstId=id;plan=null;renewFirst=false;solo=true;
  try{const client=Services.getClient(id);assertSolo(client,Services.getClient(client?.ptPartnerId));configure();}catch(e){showPlanError(e);}
 }
 function assertSolo(client,partner){
  if(!client||!eligible(client)||!partner||partner.id===client.id||client.ptPartnerId!==partner.id||partner.ptPartnerId!==client.id||!(partner.packageTypes||[]).includes('PT 1:2')||!(partner.active===false||/ibern/i.test(partner.statoAbbonamento||'')))throw Error('Il recupero individuale richiede un cliente attivo e il suo partner sospeso');
 }
 function configure(){try{
  const pair=solo?[Services.getClient(firstId)]:[Services.getClient(firstId),Services.getClient(value('pair-partner'))];
  if(pair.some(c=>!c)||!solo&&pair[0].id===pair[1].id)throw Error('Scegli due persone distinte');
  const missing=Math.min(...pair.map(c=>available(c)));
  if(!renewFirst&&missing<=0){if(!solo&&offerJoin(pair))return;throw Error('Non ci sono sedute condivise mancanti: verifica il residuo e le prenotazioni di entrambe le persone');}
  const operators=State.getOperators().filter(o=>o.active!==false&&o.id===pair[0].ptAssegnato&&(o.roles||[]).some(r=>/^(PT|personal_trainer|personal trainer)$/i.test(r)));
  if(!operators.length||pair.some(c=>c.ptAssegnato!==operators[0].id))throw Error('Verifica il PT assegnato a entrambe le persone prima di programmare la coppia');
  panel(solo?'Programma recuperi individuali':renewFirst?'Programma le sedute della coppia':'Programma recuperi nel pacchetto corrente',`<div id="pair-form" data-partner="${escape(pair[1]?.id||'')}">${pair.map(fields).join('')}<fieldset><legend>${solo?'Calendario individuale':'Calendario condiviso'}</legend><label>Prima data utile <input id="pair-start" type="date"></label><label>Orario <input id="pair-time" type="time" value="17:00"></label><label>PT assegnato <select id="pair-operator" disabled>${operators.map(o=>`<option value="${escape(o.id)}" ${o.id===pair[0].ptAssegnato?'selected':''}>${escape(name(o))}</option>`).join('')}</select></label><div>${weekdays.map((d,i)=>`<label><input class="pair-day" type="checkbox" value="${i}"> ${d}</label>`).join('')}</div><label>${solo?'Recuperi individuali':'Sedute condivise'} da generare <input id="pair-sessions" type="number" min="1" max="${renewFirst?100:missing}" value="${renewFirst?Math.min(...pair.map(c=>Number(c.sessionsTotal)||8)):missing}"></label></fieldset>${solo?'<p>Ogni recupero usa una lezione del tuo pacchetto corrente PT 1:2, senza rinnovo o nuovi incassi. Il partner sospeso non partecipa e non consuma lezioni.</p>':renewFirst?'<p>Chiudi prima le vecchie sedute ancora prenotate delle persone che rinnovi. Non verranno spostate nel nuovo pacchetto.</p>':'<p>Ogni recupero appartiene al pacchetto corrente di ciascuna persona. Scegli data e orario del recupero; il rinnovo già programmato conserva le sue date e il suo numero di lezioni.</p>'}<p>${solo?`Il PT matura ${money(1000)} per ogni ora individuale alla chiusura della seduta, secondo le normali regole delle presenze e delle assenze scalate.`:`Un’assenza scala la seduta a entrambi. Il PT matura ${money(1500)} per un’ora condivisa, anche con uno o entrambi assenti.`}</p></div>`,`<button class="btn-primary" onclick="PTPairSessions.preview()">Verifica e mostra anteprima</button>`);
 }catch(e){showPlanError(e);}}
 function joinOptions(pair){
  const joining=pair.find(c=>available(c)>0),source=pair.find(c=>c!==joining);
  if(!joining||!source||!eligible(joining)||!eligible(source)||joining.ptPartnerId!==source.id||source.ptPartnerId!==joining.id||joining.ptAssegnato!==source.ptAssegnato)return null;
  const now=new Date(),day=localDateStr(now),time=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  const rows=State.getAppointments().filter(a=>a.status==='prenotato'&&a.serviceId==='pt11'&&a.clientIds?.length===1&&a.clientIds[0]===source.id&&a.operatorId===source.ptAssegnato&&Number(a.durationMin)===60&&Services.appointmentInCurrentPackageCycle(a,source)&&!PTSessionModel.provisional(a)&&(a.date>day||a.date===day&&a.startTime.slice(0,5)>time)).sort((a,b)=>(a.date+a.startTime+a.id).localeCompare(b.date+b.startTime+b.id));
  return rows.length?{joining,source,rows,capacity:available(joining)}:null;
 }
 function offerJoin(pair){
  const option=joinOptions(pair);if(!option)return false;joinPlan=null;
  panel('Completa la coppia dalle sedute già prenotate',`<p><strong>${escape(name(option.joining))}</strong> ha ${option.capacity} lezioni ancora da programmare. <strong>${escape(name(option.source))}</strong> ha già il proprio residuo prenotato.</p><p>Puoi aggiungere ${escape(name(option.joining))} alle sedute individuali qui sotto: diventano condivise PT 1:2, con gli stessi appuntamenti, giorni, orari e PT.</p><p>Seleziona fino a ${option.capacity} sedute. Nessun rinnovo, nuovo incasso o consumo di lezioni alla prenotazione.</p><div id="pair-join-options" data-joining="${escape(option.joining.id)}" data-source="${escape(option.source.id)}">${option.rows.map((a,i)=>`<label class="pair-join-option"><input type="checkbox" class="pair-join-selection" value="${escape(a.id)}" ${i<option.capacity?'checked':''}> <span>${escape(a.date)} · ${escape(a.startTime.slice(0,5))} · ${escape(name(option.source))} → ${escape(name(option.source))} e ${escape(name(option.joining))}</span></label>`).join('')}</div>`,`<button class="btn-primary" id="pair-join-review" onclick="PTPairSessions.previewJoin()">Mostra anteprima delle sedute condivise</button>`);
  return true;
 }
 async function previewJoin(){
  if(busy||!App.guardStudioManagement())return;busy=true;const button=document.getElementById('pair-join-review');if(button)button.disabled=true;
  try{
   const form=document.getElementById('pair-join-options'),pair=[Services.getClient(form.dataset.joining),Services.getClient(form.dataset.source)],option=joinOptions(pair);
   const selected=[...document.querySelectorAll('.pair-join-selection:checked')].map(e=>e.value);
   if(!option||!selected.length||selected.length>option.capacity||selected.some(id=>!option.rows.some(a=>a.id===id)))throw Error('Seleziona almeno una seduta senza superare il residuo da programmare');
   joinPlan={requestId:crypto.randomUUID(),clients:pair.map(c=>({id:c.id,expectedUpdatedAt:c.serverUpdatedAt})),expectedAppointments:option.rows.filter(a=>selected.includes(a.id))};
   const result=await SupabaseSync.joinPairSessions(joinPlan,true);if(result?.error)throw Error(result.error);
   panel('Conferma le sedute condivise PT 1:2',`<p>Aggiungi <strong>${escape(name(option.joining))}</strong> a ${result.appointments.length} sedute già prenotate di <strong>${escape(name(option.source))}</strong>.</p>${result.appointments.map(a=>`<p>${escape(a.date)} · ${escape(a.start_time.slice(0,5))} · Individuale → PT 1:2 · ${escape(name(option.source))} e ${escape(name(option.joining))}</p>`).join('')}${result.warnings?.length?'<p class="form-warning">⚠ Sono presenti sovrapposizioni o capacità sala da verificare.</p>':''}<p>Stessi appuntamenti, orari e PT. Residui, pagamenti e storico restano invariati. Alla chiusura ogni seduta scalerà una lezione a ciascuna persona; il compenso PT sarà quello della seduta condivisa.</p>`,`<button class="btn" onclick="PTPairSessions.open('${escape(firstId)}',false)">Modifica selezione</button><button class="btn-primary" id="pair-join-confirm" onclick="PTPairSessions.saveJoin()">Conferma sedute condivise</button>`);
  }catch(e){joinPlan=null;showPlanError(e);}finally{busy=false;if(button?.isConnected)button.disabled=false;}
 }
 async function saveJoin(){
  if(busy||!joinPlan||!App.guardStudioManagement())return;busy=true;const button=document.getElementById('pair-join-confirm');if(button)button.disabled=true;
  try{const result=await SupabaseSync.joinPairSessions(joinPlan,false);if(result?.error)throw Error(result.error);await SupabaseSync.pullAll();joinPlan=null;UI.closeModal();Calendar.render();Clients.render();App.openPackageOverview(firstId);UI.showToast('Sedute condivise confermate nei pacchetti correnti','success');}
  catch(e){showPlanError(e);}finally{busy=false;if(button?.isConnected)button.disabled=false;}
 }
 function buildPlan(input,clients,appointments){
  const {start,time,operatorId,days,count,renewals}=input;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{2}:\d{2}$/.test(time)||!operatorId||!days.length||!Number.isInteger(count)||count<1||count>100)throw Error('Completa data, orario, PT, giorni e numero sedute');
  if(start<localDateStr(new Date()))throw Error('La programmazione deve partire da oggi o da una data futura');
  if(clients.some(c=>!c.ptAssegnato||c.ptAssegnato!==operatorId))throw Error('La programmazione della coppia fa capo al PT assegnato a entrambe le persone');
  const changed=clients.map((c,i)=>{
   if(!eligible(c)||!c.serverUpdatedAt)throw Error('Ricarica il calendario per verificare i pacchetti');
   const pending=appointments.filter(a=>a.status==='prenotato'&&a.clientIds?.includes(c.id)&&Services.serviceUsesPackageSessions(a.serviceId));
   if(renewals[i]){
    if(pending.length)throw Error(`${name(c)} ha ${pending.length} sedute ancora prenotate: chiudile o annullale prima del rinnovo`);
    const r=PackageLedger.renew(c,{...Services.getClientSessionMetrics(c),remaining:Number(c.sessionsRemaining)},{...renewals[i],startDate:start,frequency:days.length+' volte a settimana',days:days.map(d=>weekdays[d]),time,operatorId});
    const updated={...r.client,sessionsTotal:r.cycle.sessionsTotal,sessionsRemaining:r.cycle.sessionsTotal,packageStart:start,packageCycleStart:start,packageFrequency:r.cycle.frequency,giorniSettimana:r.cycle.days,tipoServizio:'PT 1:2'};
    if(count>updated.sessionsRemaining)throw Error(`Le sedute richieste superano il nuovo pacchetto di ${name(c)}`);
    return {id:c.id,expectedUpdatedAt:c.serverUpdatedAt,renewal:SupabaseSync.pairRenewalPatch(updated)};
   }
   if(count>available(c,appointments))throw Error(`Residuo disponibile insufficiente per ${name(c)}: seleziona il rinnovo oppure riduci le sedute`);
   return {id:c.id,expectedUpdatedAt:c.serverUpdatedAt,renewal:null};
  });
  const rows=[],planningWarnings=[],date=new Date(start+'T12:00:00');
  for(let n=0;rows.length<count&&n<730;n++,date.setDate(date.getDate()+1)){
   if(!days.includes(date.getDay()))continue;
   const day=localDateStr(date),minute=Number(time.slice(0,2))*60+Number(time.slice(3));
   if(appointments.some(a=>a.status!=='annullato'&&!PTSessionModel.provisional(a)&&a.date===day&&(a.operatorId===operatorId||a.clientIds?.some(id=>clients.some(c=>c.id===id)))&&Services.timeToMin(a.startTime)<minute+60&&Services.timeToMin(a.startTime)+Number(a.durationMin)>minute))planningWarnings.push(`Sovrapposizione il ${day} alle ${time}: inserimento consentito, verifica gli appuntamenti`);
   rows.push({id:'pair_'+crypto.randomUUID(),service_id:'pt12',client_ids:clients.map(c=>c.id),operator_id:operatorId,date:day,start_time:time,duration_min:60,buffer_min:10,status:'prenotato',notes:'Seduta condivisa PT 1:2'});
  }
  if(rows.length!==count)throw Error('Piano troppo lungo');
  return {requestId:crypto.randomUUID(),clients:changed,appointments:rows,planningWarnings};
 }
 function buildSoloPlan(input,client,partner,appointments){
  assertSolo(client,partner);
  const result=buildPlan({...input,renewals:[null]},[client],appointments),cycle=Services.getPackageCycleContext(client);
  return {...result,mode:'pair_solo',suspendedPartnerId:partner.id,appointments:result.appointments.map(a=>({...a,service_id:'pt11',notes:`Recupero individuale da pacchetto PT 1:2 [CICLO-PACCHETTO-ID ${cycle.id}] [CICLO-PACCHETTO ${cycle.start}]`}))};
 }
 function preview(){try{
  plan=null;
  const clients=solo?[Services.getClient(firstId)]:[Services.getClient(firstId),Services.getClient(document.getElementById('pair-form').dataset.partner)];
  const renewals=clients.map((_,i)=>renewFirst&&document.getElementById('pair-renew-'+i).checked?{sessions:Number(value('pair-count-'+i)),amount:value('pair-amount-'+i),paidNow:value('pair-paid-'+i),paymentDate:value('pair-payment-'+i)}:null);
  if(renewals.some(r=>r&&r.amount===''))throw Error('Indica l’importo di ogni pacchetto da rinnovare (anche 0 se gratuito)');
  const input={start:value('pair-start'),time:value('pair-time'),operatorId:value('pair-operator'),days:[...document.querySelectorAll('.pair-day:checked')].map(e=>Number(e.value)),count:Number(value('pair-sessions')),renewals};
  plan=solo?buildSoloPlan(input,clients[0],Services.getClient(clients[0].ptPartnerId),State.getAppointments()):buildPlan(input,clients,State.getAppointments());
  if(solo){panel('Conferma recuperi individuali',`${plan.planningWarnings.map(w=>`<p class="form-warning" role="alert">⚠ ${escape(w)}</p>`).join('')}<p>${escape(name(clients[0]))}: ${plan.appointments.length} sedute individuali di 60 minuti nel pacchetto corrente PT 1:2.</p><p>Nessun rinnovo o nuovo incasso. Il partner sospeso conserva tutte le lezioni residue. Il PT matura ${money(1000)} per ora individuale; le ore già svolte restano nel riepilogo.</p><ul>${plan.appointments.map(a=>`<li>${escape(a.date)} · ${escape(a.start_time)} · 60 minuti</li>`).join('')}</ul>`,`<button class="btn" onclick="PTPairSessions.openSolo('${escape(firstId)}')">Modifica piano</button><button id="pair-confirm" class="btn-primary" onclick="PTPairSessions.save()">Conferma e salva recuperi</button>`);return;}
  panel(renewFirst?'Conferma calendario della coppia':'Conferma recuperi nel pacchetto corrente',`${plan.planningWarnings.map(w=>`<p class="form-warning" role="alert">⚠ ${escape(w)}</p>`).join('')}<p>${plan.appointments.length} appuntamenti condivisi · ${plan.appointments.length} ore PT prenotate. Il compenso matura alla chiusura della seduta.</p>${clients.map((c,i)=>`<p><strong>${escape(name(c))}</strong>: ${renewals[i]?`nuovo pacchetto di ${renewals[i].sessions} sedute; importo ${money(Number(renewals[i].amount)*100)}, incasso registrato ${money(Number(renewals[i].paidNow)*100)}. Vecchio residuo ${c.sessionsRemaining} conservato nello storico.`:'pacchetto corrente, nessun rinnovo e nessun nuovo incasso.'}</p>`).join('')}<ul>${plan.appointments.map(a=>`<li>${escape(a.date)} · ${escape(a.start_time)} · 60 minuti</li>`).join('')}</ul>${renewFirst?'<p>Il salvataggio comprende entrambi i pacchetti selezionati e tutte le sedute. Le sedute già esistenti restano nel loro ciclo.</p>':'<p>Le nuove sedute completano i pacchetti correnti delle due persone.</p>'}`,`<button class="btn" onclick="PTPairSessions.open('${escape(firstId)}',${renewFirst})">Modifica piano</button><button id="pair-confirm" class="btn-primary" onclick="PTPairSessions.save()">Conferma e salva coppia</button>`);
 }catch(e){showPlanError(e);}}
 async function save(){if(busy||!plan||!App.guardStudioManagement())return;busy=true;const btn=document.getElementById('pair-confirm');if(btn)btn.disabled=true;try{if(solo)await SupabaseSync.planPairSolo(plan);else await SupabaseSync.renewPtPair(plan);plan=null;UI.closeModal();Calendar.render();UI.showToast(solo?'Recuperi individuali salvati nello stesso pacchetto':'Coppia salvata: una sola seduta per ogni ora PT','success');}catch(e){showPlanError(e);}finally{busy=false;if(btn)btn.disabled=false;}}
 function detail(a){if(a.serviceId!=='pt12'||!PTSessionModel.read(a))return '';return `<div class="detail-section">${a.clientIds.map(id=>`<p>${escape(name(Services.getClient(id)||{}))}: ${escape({fatto:'Presente',noshow:'Assente · seduta scalata',prenotato:'Prenotato',annullato:'Annullato'}[a.status==='annullato'?'annullato':PTSessionModel.status(a,id)])}</p>`).join('')}</div>`;}
 function attendance(a){try{
  if(a.clientIds?.length!==2)throw Error('Questa vecchia seduta contiene una sola persona: correggi prima la coppia dalla Direzione');
  if(!PTSessionModel.read(a)&&a.status!=='prenotato')throw Error('Questa seduta storica richiede una correzione della Direzione');
  panel('Presenze PT 1:2',`<p>Conferma ogni presenza. Anche «Assente» scala una seduta dal pacchetto. Compenso PT per 60 minuti: ${money(1500)}.</p>${a.clientIds.map((id,i)=>`<label>${escape(name(Services.getClient(id)||{}))}<select id="pair-attendance-${i}">${PTSessionModel.status(a,id)==='prenotato'?'<option value="" selected disabled>Da confermare</option>':''}<option value="fatto">Presente</option><option value="noshow" ${PTSessionModel.status(a,id)==='noshow'?'selected':''}>Assente · scala la seduta</option></select></label>`).join('')}`,`<button class="btn-primary" onclick="PTPairSessions.saveAttendance('${escape(a.id)}')">Salva entrambe le presenze</button>`);
 }catch(e){UI.showToast(e.message,'error');}}
 async function saveAttendance(id){if(busy)return;const a=State.getAppointments().find(a=>a.id===id);if(!a||!App.guardPortalEdit('appointment',a))return;busy=true;try{if(a.clientIds.some((_,i)=>!['fatto','noshow'].includes(value('pair-attendance-'+i))))throw Error('Conferma la presenza o l’assenza di ciascun partecipante.');const prepared=PTSessionModel.prepare(a,State.getClients(),Services.getPackageCycleContext,a);const next=PTSessionModel.attendance(prepared,Object.fromEntries(a.clientIds.map((id,i)=>[id,value('pair-attendance-'+i)])));const saved=await SupabaseSync.saveAppointmentAtomic(next,a);if(saved?.error)throw Error(saved.error);UI.closeModal();Calendar.render();UI.showToast('Presenze salvate, una seduta scalata a ciascuno','success');}catch(e){UI.showToast(e.message,'error');}finally{busy=false;}}
 window.PTPairSessions={joinOptions,previewJoin,saveJoin,open,openSolo,configure,preview,save,buildPlan,buildSoloPlan,attendance,saveAttendance,detail,escape};
})();
