/* Direction reviews planned renewals; confirmation never records a payment. */
(function(){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const assignedIds=p=>[...new Set(p.client_ids.map(id=>Services.getClient(id)?.ptAssegnato).filter(Boolean))];
 const assignedLabel=p=>assignedIds(p).map(id=>Services.operatorFullName(id)).join(' + ')||'Non assegnato';
 const awaitingDates=p=>p.state==='pending'&&p.plan.individual&&Number(p.booked)===0&&Number(p.performed)===0;
 const activationCandidate=p=>p.canActivate&&!p.plan.issue&&p.booked>0&&p.booked===p.plan.clients[0].sessions&&!p.performed;
 const firstDate=p=>p.firstBooking?esc(p.firstBooking.split('-').reverse().join('/')):'';
 const needsReprogramming=p=>p.state==='confirmed'&&Number(p.booked)===0&&Number(p.performed)===0;
 const days=['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
 function cycleInfo(r,id){
 const warnings=Object.entries(r.issues||{}).filter(([key])=>!id||id===key).map(([key,msg])=>'<p role="alert">'+esc(Services.getClient(key)?.nome||'Profilo')+' · '+esc(msg)+'</p>').join('')
 const rows=(r.history||[]).filter(x=>!id||x.client===id)
 return warnings+(rows.length?'<details style="padding:12px;background:#edf5fa;border-radius:12px"><summary>Storico · cicli precedenti ('+rows.length+')</summary>'+rows.map(x=>'<p>'+esc(Services.getClient(x.client)?.nome||'Profilo')+' · '+esc(x.start)+' · '+(x.service==='pt12'?'PT 1:2':'PT 1:1')+'</p>').join('')+'</details>':'')
 }
 let info=''
 let proposals=[],unresolved=[],busy=false,clientFilter=null;
 const api=async payload=>{const r=await CalendarAudit.call('expected_renewals',payload);if(r.error)throw Error(r.error);return r;};
 async function open(refresh=false,clientId=null,complete=false){
  clientFilter=clientId;
  if(!App.guardStudioManagement())return;
  UI.openModal('<div class="modal-header"><h3>Rinnovi previsti</h3><button class="modal-close" aria-label="Chiudi rinnovi" type="button" onclick="UI.closeModal()">×</button></div><div class="modal-body" id="expected-renewals-body">Caricamento…</div>');
  try{const r=await api({action:refresh?'refresh':'list'});info=cycleInfo(r,clientFilter);unresolved=(r.unresolved||[]).filter(a=>!clientFilter||a.clientIds.includes(clientFilter));proposals=r.proposals.filter(p=>!clientFilter||p.client_ids.includes(clientFilter)&&!p.retired?.includes(clientFilter)).map(p=>{const error=r.generationErrors?.find(e=>e.id===p.id);return error?{...p,plan:{...p.plan,issue:'Date non generate: '+error.error}}:p});render();if(complete&&!proposals[0]?.retired?.length&&proposals.length===1&&(needsReprogramming(proposals[0])||proposals[0].state==='pending'&&proposals[0].plan.issue))edit(proposals[0].id);await SupabaseSync.pullAll();Calendar.render();}
  catch(e){const b=document.getElementById('expected-renewals-body');if(b)b.textContent=e.message;}
 }
 function activationDetails(p){
  if(p.retired?.length)return '<p>Storico condiviso protetto · verificare il ciclo residuo</p>';if(p.state!=='confirmed')return '';
  if(p.plan.individual)return '<p>Attivazione e messaggi richiedono approvazioni separate.</p>';
  const blockers=State.getAppointments().filter(a=>a.status==='prenotato'&&a.date>=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date())&&!String(a.notes||'').includes('[RINNOVO-PREVISTO ')&&p.client_ids.some(id=>a.clientIds?.includes(id)&&Services.appointmentInCurrentPackageCycle(a,Services.getClient(id))));
  const detail=blockers.length?'<p role="alert">Il pacchetto precedente ha ancora queste lezioni aperte:</p>'+blockers.map(a=>`<p><button class="btn" onclick="App.openDetail('${esc(a.id)}')">${esc(a.date)} · ${esc(a.startTime)} · ${esc((a.clientIds||[]).map(id=>Services.clientFullName(id)).join(' + '))} · Prenotato</button></p>`).join(''):'';
  if(needsReprogramming(p))return detail+`<p>Le prenotazioni del rinnovo sono state annullate. Imposta le nuove date e conferma di nuovo il rinnovo. Il recupero resta nel pacchetto corrente.</p><button class="btn-primary" data-action="edit" data-id="${esc(p.id)}">Riprogramma rinnovo</button>`;
  if(activationCandidate(p)&&!blockers.length)return detail+`<div class="expected-advance"><strong>Ciclo precedente esaurito</strong><p>Controlla le date per trasferire le sedute nel ciclo corrente.</p><button class="btn-primary" type="button" data-action="verify" data-id="${esc(p.id)}">Verifica per attivare</button><p role="status" tabindex="-1" data-review></p><button hidden class="btn-primary" type="button" data-action="activate" data-id="${esc(p.id)}">Attiva pacchetto</button></div>`;
  return detail+`<button class="btn-primary" type="button" data-action="verify" data-id="${esc(p.id)}">Verifica rinnovo</button><p role="status" data-review></p>`;
 }
 function unresolvedHtml(){return unresolved.length?'<section role="alert"><h4>Esiti da verificare</h4><p>Queste sedute passate sono ancora prenotate. Non sono state trasformate in presenze o assenze.</p>'+unresolved.map(a=>`<p><button class="btn" data-unresolved="${esc(a.id)}">${esc(a.names.join(' + '))} · ${esc(a.date)} ${esc(a.time)}</button></p>`).join('')+'</section>':'';}
 const section=p=>p.retired?.length||p.plan.issue?'Verifica dati':awaitingDates(p)||needsReprogramming(p)?'Da programmare':p.state==='pending'?'Da confermare':activationCandidate(p)?'Da verificare':'Confermati in attesa';
 function render(){
  const b=document.getElementById('expected-renewals-body');if(!b)return;
  b.innerHTML=unresolvedHtml()+'<p>La conferma di un PT 1:1 con tutte le date riservate può attivare il nuovo pacchetto a ciclo esaurito. Nessun incasso automatico.</p><div class="agenda-links" data-categories aria-label="Filtra rinnovi" role="group"></div><button class="btn" id="expected-refresh">Aggiorna proposte</button>'+proposals.map(p=>awaitingDates(p)?`<section class="expected-card"><h4>${p.names.map((n,i)=>typeof App._agendaPerson==='function'?App._agendaPerson(p.client_ids[i],false,n):esc(n)).join(' + ')} · PT 1:1</h4><strong>In attesa delle date</strong><p>0 di ${Number(p.plan.clients[0].sessions)} sedute riservate. Nessun nuovo pacchetto attivo.</p><p>Verifica le disponibilità prima di approvare le date.</p><button type="button" class="btn" data-action="edit" data-id="${esc(p.id)}">Esamina disponibilità</button></section>`:`<section class="expected-card"><h4>${p.names.map((n,i)=>typeof App._agendaPerson==='function'?App._agendaPerson(p.client_ids[i],false,n):esc(n)).join(' + ')} · ${p.plan.serviceId==='pt12'?'PT 1:2':'PT 1:1'}</h4><strong>${needsReprogramming(p)?'Rinnovo da riprogrammare':p.state==='confirmed'?'Confermato · attesa di attivazione':'Rinnovo previsto — da confermare'}</strong><p>PT assegnato: ${esc(assignedLabel(p))}</p><p>${firstDate(p)?'Prima prenotazione · '+firstDate(p):'Inizio previsto · '+esc(p.plan.startDate)} · ${p.booked} prenotate · ${p.performed} svolte/assenze registrate</p><p>${[{from:p.plan.startDate,slots:p.plan.slots},...(p.plan.periods||[])].map((w,i)=>(i?'Dal '+esc(w.from):'Orario del rinnovo')+' · '+w.slots.map(s=>days[s.day]+' '+esc(s.time)+' ('+esc(s.duration)+' min)').join(', ')).join('<br>')}</p>${p.plan.notice?`<p role="status">${esc(p.plan.notice)}</p>`:''}${p.plan.clients.map((c,i)=>`<p>${esc(p.names[i])}: ${c.sessions} lezioni · € ${Number(c.amount).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2})} · incasso da registrare separatamente</p>`).join('')}${p.plan.issue?`<p role="alert">${esc(p.plan.issue)}</p>`:''}${activationDetails(p)}${p.state==='pending'?`<div class="expected-actions"><button class="btn-primary" data-action="confirm" data-id="${p.id}" ${p.plan.issue||p.plan.individual&&p.booked!==p.plan.clients[0].sessions?'disabled':''}>Conferma rinnovo</button><button class="btn" data-action="edit" data-id="${p.id}">${p.plan.individual?'Verifica riserve':'Modifica proposta'}</button><button class="btn" ${p.plan.individual?'hidden disabled':''} data-action="decline" data-id="${p.id}">Non rinnova</button></div>`:''}</section>`).join('')+(proposals.length?'':'<p>Nessun rinnovo in attesa.</p>')+'<p id="expected-status" role="status"></p>';
  if(clientFilter){
    const header=document.createElement('p');
    header.textContent='Solo '+Services.clientFullName(clientFilter);
    const all=document.createElement('button');all.className='btn';all.type='button';all.textContent='Mostra tutti';all.onclick=()=>open();
    header.append(' · ',all);b.prepend(header);
  }
  if(info)b.insertAdjacentHTML('beforeend',info);
  const cards=[...b.querySelectorAll('.expected-card')];
  const groups=b.querySelector('[data-categories]');
  const names=proposals.map(section);
  if(cards.length===names.length && names.length){
    const select=key=>{
      cards.forEach((card,i)=>{card.hidden=key!=='Tutti'&&key!==names[i]});
      for(const button of groups.children)button.setAttribute('aria-pressed',String(button.dataset.filter===key));
    };
    for(const key of new Set(['Tutti',...names])){
      const btn=document.createElement('button');btn.className='btn';btn.type='button';btn.dataset.filter=key;
      btn.textContent=key+' · '+names.filter(v=>key==='Tutti'||v===key).length;
      btn.onclick=()=>select(key);groups.append(btn);
    }
    select('Tutti');
  }
  b.querySelectorAll('[data-unresolved]').forEach(btn=>btn.onclick=()=>App.openDetail(btn.dataset.unresolved));
  b.querySelector('#expected-refresh').onclick=()=>open(true,clientFilter);
  b.querySelectorAll('[data-action]').forEach(btn=>btn.onclick=()=>btn.dataset.action==='verify'?verifyRenewal(btn):btn.dataset.action==='edit'?edit(btn.dataset.id):act(btn.dataset.action,btn.dataset.id));
 }
 async function verifyRenewal(btn){
  const p=proposals.find(x=>x.id===btn.dataset.id);
  if(!p||p.state!=='confirmed'||btn.disabled||busy)return;
  const output=btn.closest('.expected-card').querySelector('[data-review]');
  const activate=btn.closest('.expected-card').querySelector('[data-action="activate"]');
  if(activate)activate.hidden=true;
  btn.disabled=true;
  output.textContent='Verifica in corso…';
  try{
   const result=await api({action:'verify',id:p.id,version:p.version});
   output.textContent=result.message||'Verifica non disponibile.';
   if(activate&&result.readyForCheck===true){
    activate.hidden=false;
    output.textContent=output.textContent.replace('Verifica in sola lettura.', 'Date e orari restano invariati.');
    output.focus();
   }
  }catch(e){output.textContent=e.message;}
  finally{btn.disabled=false;}
 }
 async function act(action,id,extra={}){
  if(busy)return;const p=proposals.find(p=>p.id===id);if(!p)return;
  if(action==='activate'&&!activationCandidate(p))return;
  if(action==='confirm'&&p.state!=='pending')return UI.showToast('Rinnovo già confermato','error');
  if(action==='decline'&&!confirm('Liberare le prenotazioni del rinnovo? Le lezioni già svolte e i compensi maturati vengono conservati.'))return;
  busy=true;const b=document.getElementById('expected-renewals-body');const enabled=[...b.querySelectorAll('button:not(:disabled)')];enabled.forEach(x=>x.disabled=true);const status=b.querySelector('#expected-status');if(status)status.textContent='Verifica e salvataggio in corso…';
  try{const saved=await api({action,id,version:p.version,...extra});await SupabaseSync.pullAll();Calendar.render();if(typeof Clients!=='undefined')Clients.render();await open(false,clientFilter);UI.showToast(action==='activate'?'Pacchetto attivo. Sedute trasferite nel ciclo corrente.':saved.activationError?'Rinnovo confermato. '+saved.activationError:action==='confirm'?(saved.state==='activated'?'Nuovo pacchetto attivo. Nessun incasso registrato':'Rinnovo confermato. Verifica le condizioni di attivazione.'):action==='decline'?'Prenotazioni liberate':'Proposta aggiornata',saved.activationError?'error':'success');}
  catch(e){const status=document.getElementById('expected-status');if(status)status.textContent=e.message;enabled.forEach(x=>x.disabled=false);if(status){status.tabIndex=-1;status.focus()}}
  finally{busy=false;}
 }
 function edit(id){
  const p=proposals.find(p=>p.id===id),b=document.getElementById('expected-renewals-body');
  if(p.plan.individual)return window.ExpectedRenewals.review(p.client_ids[0]);
  b.innerHTML=`<h4>${needsReprogramming(p)?'Riprogramma rinnovo':'Modifica proposta'} · ${p.names.map(esc).join(' + ')}</h4>${needsReprogramming(p)?'<p>Salva le nuove date, poi conferma il rinnovo. Il pacchetto corrente e il suo recupero restano separati.</p>':''}<p>PT assegnato: ${esc(assignedLabel(p))}</p><form id="expected-edit"><label>Decorrenza <input name="startDate" type="date" value="${p.plan.startDate}" required ${p.performed?'readonly':''}></label>${p.plan.clients.map((c,i)=>`<fieldset><legend>${esc(p.names[i])}</legend><label>Numero lezioni <input name="sessions${i}" type="number" min="${Math.max(1,p.performed)}" max="100" value="${c.sessions}" required></label><label>Importo pacchetto € <input name="amount${i}" type="number" min="0" step="0.01" value="${c.amount}" required></label></fieldset>`).join('')}<p id="locked-slots" role="status"></p><button class="btn-primary" type="submit">Salva proposta</button> <button class="btn" type="button" id="expected-back">Indietro</button><p id="expected-status" role="status"></p></form>`;
  b.querySelector('#expected-back').onclick=render;
  const f=b.querySelector('form'),out=b.querySelector('#locked-slots'),submit=f.querySelector('[type=submit]');
  function review(){
   submit.disabled=true;
   try{
    const group=p.client_ids.map(id=>Services.getClient(id))
    const count=Number(f.elements.sessions0.value)
    if(group.some((_,i)=>Number(f.elements['sessions'+i].value)!==count))throw Error('Numero sedute discordante')
    const {rows}=RenewalPolicy.plan(group,f.elements.startDate.value,count)
    out.textContent=rows.map(r=>r.date+' · '+r.time+' · '+r.duration+' min').join(' / ')
    submit.disabled=false;return true
   }catch(e){out.textContent=e.message;return false}
  }
  f.oninput=review;review()
  f.onsubmit=e=>{e.preventDefault();if(review())act('edit',id,{startDate:f.elements.startDate.value,clients:p.plan.clients.map((c,i)=>({id:c.id,sessions:Number(f.elements['sessions'+i].value),amount:Number(f.elements['amount'+i].value)}))})}
 }
 async function forClient(id){try{const r=await api({action:'list'});if(r.issues?.[id]||r.proposals.some(p=>!p.retired?.includes(id)&&p.client_ids.includes(id))){await open(false,id);return true;}return false;}catch(e){UI.showToast('Rinnovo non avviato: '+e.message,'error');return true;}}
 // Proposals needing review can have zero appointments. Read the proposal itself
 // before offering a second renewal, and do not update a replaced client dialog.
 async function attachPackage(clientId){
  const host=document.getElementById('pkg-expected-renewal');
  if(!host||host.dataset.clientId!==clientId)return;
  const manual=document.getElementById('pkg-manual-renewal');
  if(manual){
    manual.hidden=true;
    host.hidden=false;
    host.textContent='Verifica del rinnovo in corso…';
  }
  const current=()=>host.isConnected&&document.getElementById('pkg-expected-renewal')===host;
  try{
   const r=await api({action:'list'});if(!current())return;
   if(r.issues?.[clientId]){host.hidden=false;host.innerHTML=cycleInfo(r,clientId);return}
   const recovery=r.recoveries?.find(x=>x.client===clientId); const p=recovery?{...recovery,state:"confirmed",plan:{serviceId:"pt12"},booked:0,performed:0}:r.proposals.find(p=>!p.retired?.includes(clientId)&&p.client_ids.includes(clientId));
   if(!p){
 const split=r.separated?.find(s=>s.client===clientId)
 const date=document.getElementById('pkg-renew-start')
 if(date&&date.dataset.client===clientId){
 date.dataset.skip=split?.skip||''
 date.dataset.begins=split?.start||''
 if(split){date.value=split.start;date.readOnly=true}
 App._updateRenewalPlanPreview()
 }
 host.innerHTML=cycleInfo(r,clientId);host.hidden=!host.innerHTML;if(manual)manual.hidden=false;return;}
   host.hidden=false;
   if(p.plan.serviceId==='pt12'&&needsReprogramming(p)&&App.canManageStudioData()&&Services.getClient(clientId)?.packageTypes?.includes('PT 1:1')){
 host.innerHTML='<section style="padding:16px;border:1px solid #becfe1;border-radius:14px;background:#f3f8fc"><strong>Passaggio a PT 1:1</strong><p>Chiudi solo il collegamento al rinnovo 1:2 senza sedute attive. Lo storico e il secondo profilo restano invariati.</p><div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap"><label>Decorrenza <input style="padding:8px;border:1px solid #aebed0;border-radius:8px" type="date" required></label><button type="button" class="btn" disabled>Verifica passaggio</button></div><div data-exception style="margin-top:12px"></div><p role="status" style="color:#275475"></p></section>'
 const btn=host.querySelector('button'),msg=host.querySelector('[role=status]'),date=host.querySelector('input'),panel=host.querySelector('[data-exception]')
 let seq=0,checkedDate='',check=null
 async function refresh(){
   const token=++seq,start=date.value
   checkedDate='';check=null;panel.replaceChildren();btn.disabled=true
   msg.textContent=start?'Verifica in corso…':'Scegli la decorrenza per verificare le eccezioni.'
   if(!start)return
   try{
     const status=await api({action:'exceptionStatus',id:p.id,version:p.version,client:clientId,start})
     if(token!==seq||!current()||!date.isConnected||date.value!==start)return
     if(typeof status?.allowed!=='boolean')throw Error()
     if(status.allowed){
       panel.innerHTML='<label style="display:flex;align-items:center;gap:10px;padding:12px;border-radius:10px;background:#d9f4e9;color:#164e42;cursor:pointer"><input type="checkbox" style="width:18px;height:18px;accent-color:#036952"> Escludi il 6 gennaio 2027 solo per questo ciclo</label>'
       check=panel.querySelector('input')
       msg.textContent='Se selezioni la casella, la seduta passa alla prima fascia utile in coda.'
     }else msg.textContent='Nessuna esclusione autorizzata per questa decorrenza. Si applicano gli orari abituali.'
     checkedDate=start;btn.disabled=false
   }catch(e){if(token===seq&&current())msg.textContent='Verifica non riuscita. Riapri il pacchetto prima di procedere.'}
 }
 date.oninput=refresh
 date.onchange=()=>{if(!date.disabled&&date.value!==checkedDate&&!btn.disabled)refresh()}
 refresh()
 btn.onclick=async()=>{
 if(!current()||!date.value||date.value!==checkedDate||btn.disabled)return
 if(!date.disabled){date.disabled=true;if(check)check.disabled=true;btn.textContent='Conferma passaggio a PT 1:1';msg.textContent='Dal '+date.value+(check?.checked?' · 6 gennaio escluso':' · nessuna esclusione')+' · nessuna prenotazione';return}
 btn.disabled=true
 try{await api({action:'split',id:p.id,version:p.version,client:clientId,start:date.value,exclude:check?.checked===true,accept:true});if(current())await attachPackage(clientId)}
 catch(e){date.disabled=false;btn.textContent='Verifica passaggio';await refresh();msg.textContent=e.message}
 };return}
   if(p.retired?.length){host.textContent='Storico condiviso protetto · verificare il ciclo residuo';return}
   if(awaitingDates(p)){
    host.innerHTML=`<strong>In attesa delle date</strong><p>Nessuna delle ${Number(p.plan.clients[0].sessions)} sedute è riservata.</p><button type="button" class="btn">Esamina disponibilità</button>`;
    host.querySelector('button').onclick=()=>review(clientId);return
   }
   host.innerHTML=`<p>PT assegnato: ${esc(assignedLabel(p))}</p><strong>${needsReprogramming(p)?'Rinnovo da riprogrammare':p.plan.issue?'Rinnovo da completare':activationCandidate(p)?'Confermato · verifica per attivare':p.state==='confirmed'?'Rinnovo confermato':'Rinnovo previsto — da confermare'}</strong><p>${p.plan.issue?esc(p.plan.issue):`${Number(p.booked)||0} lezioni prenotate per il prossimo pacchetto.`}</p><button class="btn-primary" type="button">${needsReprogramming(p)?'Riprogramma rinnovo':p.plan.issue?'Completa rinnovo':'Apri rinnovo previsto'}</button>`;
   const action=host.querySelector('button');
   if(p.state==='pending'&&p.plan.individual&&!p.plan.issue){
    action.textContent='Verifica riserve';
    action.onclick=()=>review(clientId);
   }else action.onclick=()=>open(false,clientId,true);
  }catch(e){
   if(!current())return;
   host.hidden=false;host.innerHTML=`<p role="alert">Verifica rinnovo non riuscita: ${esc(e.message)}</p><button class="btn" type="button">Riprova verifica rinnovo</button>`;
   host.querySelector('button').onclick=()=>attachPackage(clientId);
  }
 }
 async function review(client,start,count,choice){
  if(!App.guardStudioManagement()||busy)return
  try{
   const r=await api({action:'review',client,start,count,choice})
   const names=r.group.map(id=>{const c=Services.getClient(id);return [c.nome,c.cognome].join(' ').trim()}).join(' + ')
   const details=x=>[names,x.service==='pt12'?'PT 1:2':'PT 1:1',Services.operatorFullName(x.pt),x.date,x.time,x.minutes+' min'].join(' · ')
   const n=r.items.length,held=r.items.filter(x=>x.held).length
   const ready=!r.blocked&&n>0&&held===n&&n===Number(r.count)&&Number.isInteger(r.version)
   const reason=r.blocked?'Verifica il legame di coppia del ciclo corrente in Quadro pacchetto.':!n||n!==Number(r.count)?'Sedute incomplete. Controlla le fasce e la decorrenza.':held<n?'Riservate '+held+' su '+n+'. Per continuare seleziona «Riserva questo posto» per ogni seduta mancante.':!ready?'Proposta non aggiornata. Riapri il riepilogo.':'Tutte le sedute sono riservate. Ora puoi confermare il rinnovo.'
   UI.openModal(`<div class="modal-body" style="max-height:82dvh;overflow:auto;padding:16px;color:#15334b">
    <h3>Riepilogo · ${n} sedute</h3><p style="margin:5px 0 12px">${esc(names)} · ${esc(r.items[0]?.service==='pt12'?'PT 1:2':'PT 1:1')}</p>
    <div style="background:#eff7fa;padding:14px;border-radius:14px;margin-bottom:12px">
    <div id="renew-msg" role="status" style="line-height:1.4;font-weight:650">${reason}</div>
    <button class="btn-primary" type="button" id="renew-confirm" style="display:block;width:100%;margin:12px 0;padding:14px;font-size:17px;border-radius:10px;color:white;background:${ready?'#006950':'#536b7d'}" ${ready?'':'disabled'}>Conferma rinnovo</button>
    <small>Nessun incasso automatico. I passaggi da coppia a individuale richiedono una verifica separata.</small></div>
    ${r.items.map((x,i)=>`<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;border-bottom:1px solid #dae5ef;padding:7px 0;font-size:14px"><span><b>${esc(x.date.split('-').reverse().join('/'))} · ${esc(x.time)}</b> · ${esc(x.minutes)} min · ${esc(Services.operatorFullName(x.pt))}</span>${r.blocked?'':x.held?'<strong style="color:#006950">Riservato</strong>':'<button class="btn" data-reserve="'+i+'">Riserva questo posto</button>'}</div>`).join('')}
    <button class="btn" style="margin-top:12px" id="review-close">Torna ai rinnovi</button></div>`)
   const send=document.getElementById('renew-confirm'),msg=document.getElementById('renew-msg')
   if(ready)send.onclick=async()=>{
    if(busy||send.disabled||!send.isConnected)return
    busy=true;send.disabled=true;send.textContent='Verifica in corso…'
    try{
     let failed=false
     let response;try{response=await api({action:'confirm',id:r.id,version:r.version})}catch{failed=true}
     const current=(await api({action:'list'})).proposals.find(p=>p.id===r.id)
     if(response?.state==='activated'&&!current){
      send.textContent='Pacchetto attivo';msg.textContent='Controlla le sedute nel ciclo corrente. Nessun incasso registrato.';
      await SupabaseSync.pullAll();Calendar.render();
     }else if(current?.state==='confirmed'){
      send.textContent='Rinnovo confermato'
      msg.textContent='Conferma salvata e verificata · '+current.booked+' sedute riservate.'
      try{await SupabaseSync.pullAll();Calendar.render()}catch{msg.textContent+=' Aggiorna il calendario.'}
     }else{
      send.textContent='Conferma non verificata'
      msg.textContent=failed&&current?.state==='pending'?'Proposta ancora in attesa. Torna ai rinnovi e controlla riserve e autorizzazione Direzione.':'Stato cambiato. Torna ai rinnovi e verifica la proposta.'
     }
    }catch{send.textContent='Esito da verificare';msg.textContent='Rilettura non riuscita. Controlla Rinnovi previsti prima di riprovare.'}
    finally{busy=false}
   }
   document.getElementById('review-close').onclick=()=>open(false,client)
   document.querySelectorAll('[data-reserve]').forEach(btn=>btn.onclick=async()=>{
    const item=r.items[Number(btn.dataset.reserve)]
    if(busy||!confirm('Riservare solo questa seduta? '+details(item)))return
    busy=true
    try{await api({action:'reserve',choice:r.choice,id:r.id,start:r.start,count:r.count,client,code:item.code,approved:item.code})}
    catch(e){msg.textContent='Riserva non verificata. Torna ai rinnovi e controlla il posto prima di riprovare.';btn.disabled=true;return}
    finally{busy=false}
    await review(client,r.start,r.count,r.choice)
   })
  }catch(e){UI.showToast(e.message,'error')}
 }
 window.ExpectedRenewals={review,open,forClient,attachPackage};
})();
