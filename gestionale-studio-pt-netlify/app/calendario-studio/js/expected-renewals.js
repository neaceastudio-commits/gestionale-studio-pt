/* Direction reviews planned renewals; confirmation never records a payment. */
(function(){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const assignedIds=p=>[...new Set(p.client_ids.map(id=>Services.getClient(id)?.ptAssegnato).filter(Boolean))];
 const assignedLabel=p=>assignedIds(p).map(id=>Services.operatorFullName(id)).join(' + ')||'Non assegnato';
 const awaitingDates=p=>!p.schedule?.independent&&p.state==='pending'&&p.plan.individual&&Number(p.booked)===0&&Number(p.performed)===0;
 const activationCandidate=p=>p.canActivate&&!p.plan.issue&&p.booked>0&&p.booked===p.plan.clients[0].sessions&&!p.performed;
 const needsReprogramming=p=>!p.plan.renewalHours&&p.state==='confirmed'&&Number(p.booked)===0&&Number(p.performed)===0;
 const days=['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
 function cycleInfo(r,id){
 const warnings=Object.entries(r.issues||{}).filter(([key])=>!id||id===key).map(([key,msg])=>'<p role="alert">'+esc(Services.getClient(key)?.nome||'Profilo')+' · '+esc(msg)+'</p>').join('')
 const rows=(r.history||[]).filter(x=>!id||x.client===id)
 return warnings+(rows.length?'<details style="padding:12px;background:#edf5fa;border-radius:12px"><summary>Storico · cicli precedenti ('+rows.length+')</summary>'+rows.map(x=>'<p>'+esc(Services.getClient(x.client)?.nome||'Profilo')+' · '+esc(x.start)+' · '+(x.service==='pt12'?'PT 1:2':'PT 1:1')+'</p>').join('')+'</details>':'')
 }
 // Display only. The service supplies localized strings, not verdict codes.
 // Only the exact success message may be folded away. Unknown messages stay visible.
 const coveredText='Date già riservate e verificate. Il ciclo storico resta separato.';
 const clashText='Conflitto tra prenotazioni. Verifica le date prima di procedere.';
 const money=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'});
 const civil=new Intl.DateTimeFormat('it-IT',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
 const fmt=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))?civil.format(new Date(d)):esc(d||'Da definire');
 const person=(id,n)=>typeof App._agendaPerson==='function'?App._agendaPerson(id,false,n):esc(n);
 const ico=(path)=>`<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
 const caret=ico('M6 9l6 6 6-6'), pen=ico('M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4');
 function signals(r,id){
   const entries=Object.entries(r.issues||{}).filter(([k])=>!id||id===k);
   const name=k=>{const c=Services.getClient(k),n=c?Services.clientFullName(k):'Profilo';return c?person(k,n):esc(n)};
   const checks=entries.filter(([,msg])=>msg!==coveredText);
   const ok=entries.filter(([,msg])=>msg===coveredText);
   const past=(r.history||[]).filter(x=>!id||x.client===id);
   const top=[true,false].map(conflict=>{
     const list=checks.filter(([,msg])=>(msg===clashText)===conflict);
     if(!list.length)return '';
     const title=conflict?(list.length===1?'Conflitto tra prenotazioni':'Conflitti tra prenotazioni'):'Dati da verificare';
     return `<section class="rn-alert ${conflict?'rn-clash':''}" role="alert">
       <h4>${ico('M12 3 2 21h20L12 3z M12 9v5m0 3v.1')}${title}</h4>
       ${list.map(([k,msg])=>`<div>${name(k)} <span>${conflict?'Verifica le date prima di procedere.':esc(msg)}</span></div>`).join('')}
     </section>`;
   }).join('');
   const bottom=(ok.length?`<details class="rn-log rn-ok"><summary>Date già riservate e verificate (${ok.length})</summary><p>Il ciclo storico resta separato.</p>${ok.map(([k])=>`<div>${name(k)}</div>`).join('')}</details>`:'')+
     (past.length?`<details class="rn-log"><summary>Storico · cicli precedenti (${past.length})</summary>${past.map(x=>`<p>${name(x.client)} · ${fmt(x.start)} · ${x.service==='pt12'?'PT 1:2':'PT 1:1'}</p>`).join('')}</details>`:'');
   return {top,bottom};
 }
// Riesame riservato alla Direzione.
let reviews=[];
function mountReviews(body){
 if(!reviews.length)return;
 const area=document.createElement('section');
 area.dataset.reviews='true';
 area.setAttribute('aria-label','Riesame della Direzione');
 const name=id=>Services.getClient(id)?Services.clientFullName(id):'Profilo non disponibile';
 const trainer=id=>Services.operatorFullName(id)||'Trainer da verificare';
 const label=x=>x.state==='activated'?'Attivato':x.inactive?'Fuori ciclo':
  x.reviewed?(x.current?(x.open?'In attesa delle ultime presenze':'Da attivare'):'Da ricontrollare'):'Da esaminare';
 const rows=reviews.slice().sort((x,y)=>Number(x.inactive)-Number(y.inactive)||String(x.start).localeCompare(String(y.start)));
 area.innerHTML=`<div class="rn-review-head">
   <h3>Riesame della Direzione</h3><span role="status" data-count></span>
   <p>Verifica le prenotazioni prima di confermare. L’attivazione non registra incassi.</p>
   <input type="search" aria-label="Cerca nel riesame" placeholder="Cerca un cliente nel riesame">
  </div>`;
 area.firstElementChild.append(body.querySelector('#expected-refresh'));
 const search=area.querySelector('input');
 const cards=rows.map(x=>{
  const card=document.createElement('article');
  card.dataset.proposal=x.id;card.dataset.state=x.state;
  const names=x.people.map(name).join(' + ');
  card.innerHTML=`<div class="rn-review-person">
    <strong>${esc(names)}</strong>
    <p>${esc(x.booked)} su ${esc(x.n)} prenotate · ${fmt(x.start)}</p>
   </div>
   <span class="rn-tag ${x.inactive?'rn-archive':x.state==='activated'?'rn-held':x.reviewed?'rn-review':'rn-schedule'}">${esc(label(x))}</span>
   <div data-detail></div>`;
  area.append(card);
  const target=card.lastElementChild;
  const retry=x.reviewed&&x.current&&!x.open;
  if(x.inactive||x.state==='activated'||x.reviewed&&!retry)return {names,card};
  const button=document.createElement('button');
  button.type='button';button.className='btn';button.dataset.preview='';
  button.textContent=retry?'Verifica per attivare':'Esamina rinnovo';
  card.insertBefore(button,target);
  const query={id:x.id,version:x.version};
  const fail=e=>{
   target.replaceChildren();target.setAttribute('role','alert');
   target.textContent=e.message+' ';
   const reload=document.createElement('button');
   reload.type='button';reload.className='btn';reload.textContent='Rileggi';
   reload.onclick=()=>open(false,clientFilter);target.append(reload)
  };
  async function save(payload){
   if(busy||!target.isConnected)return;
   busy=true;
   try{
    const saved=await api({...query,...payload});
    if(saved.id!==x.id||!['activated','confirmed'].includes(saved.state))throw Error('Esito incerto. Rileggi senza ripetere la presenza.');
    if(body.isConnected)await open(false,clientFilter)
   }catch(e){if(target.isConnected)fail(e)}
   finally{busy=false}
  }
  button.onclick=async()=>{
   if(busy||button.disabled)return;
   button.disabled=true;target.textContent='Controllo delle prenotazioni…';
   try{
    if(retry){
     target.innerHTML='<p>Consenso già registrato. Il sistema ricontrollerà saldo e agenda.</p><button class="btn-primary" type="button">Attiva senza incasso</button>';
     target.querySelector('button').onclick=()=>save({action:'resumeReview'});return
    }
    const v=await api({...query,action:'previewReview'});
    if(!target.isConnected)return;
    const form=document.createElement('form');
    const checks=[];
    const required=(key,text)=>{
     const l=document.createElement('label'),box=document.createElement('input');
     box.type='checkbox';box.required=true;box.name=key;
     l.append(box,document.createTextNode(' '+text));form.append(l);checks.push(box)
    };
    const zero=Object.values(v.charges).includes(0),later=v.start>v.first;
    form.innerHTML='<p>Decorrenza proposta '+fmt(v.old)+' · Primo giorno utile '+fmt(v.first)+'</p>'+
      '<details><summary>'+v.seats.length+' sedute da conservare</summary>'+
      v.seats.map(s=>'<p>'+fmt(s.d)+' · '+esc(s.time.slice(0,5))+' · '+esc(trainer(s.tr))+'</p>').join('')+'</details>';
    required('start','Confermo la decorrenza del '+fmt(v.start));
    if(later)required('later','Confermo anche l’anno e la data successiva al primo giorno utile');
    v.people.forEach((id,i)=>required('vote'+i,'Confermo '+name(id)+' · '+money.format(v.charges[id]/100)+' · '+v.remaining[id]+' sedute residue del ciclo precedente'));
    if(zero)required('zero','Autorizzo esplicitamente la quota a zero euro');
    if(v.missing)required('missing','Lascio '+v.missing+' date da fissare senza creare appuntamenti');
    if(v.dangling.length)required('dangling','Rimuovo solo i riferimenti senza appuntamento ('+v.dangling.length+')');
    if(v.legacy.length)required('legacy','Confermo il collegamento al ciclo storico verificato per '+v.legacy.map(name).join(' e '));
    if(v.alternate.length)required('alternate','Confermo il cambio di trainer per '+v.seats.filter(s=>v.alternate.includes(s.id)).map(s=>fmt(s.d)+' · '+trainer(s.tr)).join(', '));
    if(v.shared.length)required('shared','Accetto le compresenze di '+v.shared.map(s=>trainer(s[5])+' il '+fmt(s[2])+' alle '+s[3].slice(0,5)).join(', '));
    const submit=document.createElement('button'),cancel=document.createElement('button');
    submit.type='submit';submit.className='btn-primary';submit.disabled=true;
    submit.textContent=Object.values(v.remaining).some(n=>n>0)?'Conferma senza incasso':'Conferma e attiva senza incasso';
    cancel.type='button';cancel.className='btn';cancel.textContent='Annulla';
    cancel.onclick=()=>{target.replaceChildren();button.disabled=false;button.focus()};
    const actions=document.createElement('div');
    actions.className='expected-actions';
    actions.append(submit,cancel);form.append(actions);target.replaceChildren(form);
    form.onchange=()=>{submit.disabled=!checks.every(c=>c.checked)};
    form.onsubmit=async e=>{
     e.preventDefault();
     if(!checks.every(c=>c.checked)||submit.disabled||busy)return;
     submit.disabled=cancel.disabled=true;
     await save({action:'confirmReview',stamp:v.stamp,decision:{confirm:true,start:v.start,missing:v.missing,
      dangling:v.dangling,legacy:v.legacy,alternate:v.alternate,shared:v.shared,amounts:v.charges,votes:v.people,zero,later}})
    };
   }catch(e){fail(e)}
  };
  return {names,card}
 });
 search.oninput=()=>{
  const q=search.value.toLocaleLowerCase('it').trim();
  let n=0;
  for(const {card,names} of cards){card.hidden=!names.toLocaleLowerCase('it').includes(q);if(!card.hidden)n++}
  area.querySelector('[data-count]').textContent=n+' di '+cards.length+' pratiche'
 };
 search.oninput();
 body.querySelector('.rn-tools').before(area)
}

 let info={top:'',bottom:''},selected='Tutti',query='',expanded=new Set();
 let proposals=[],unresolved=[],busy=false,clientFilter=null;
 const api=async payload=>{const r=await CalendarAudit.call('expected_renewals',payload);if(r.error)throw Error(r.error);return r;};
 async function open(refresh=false,clientId=null,complete=false){
  clientFilter=clientId;
  if(!App.guardStudioManagement())return;
  UI.openModal('<div class="modal-header"><h3>Rinnovi previsti</h3><button class="modal-close" aria-label="Chiudi rinnovi" type="button" onclick="UI.closeModal()">×</button></div><div class="modal-body" id="expected-renewals-body">Caricamento…</div>');
  const panel=document.getElementById('expected-renewals-body');
  const dialog=panel.parentElement;
  const close=dialog.querySelector('.modal-close');
  close.focus({preventScroll:true});
  const header=dialog.querySelector('.modal-header');
  function cycles(result){
    if(!header.isConnected||!result?.hasCycles)return
    for(const p of result.proposals||[])p.seats=p.plan?.serviceId==='pt12'
    const launch=document.createElement('button')
    launch.dataset.cycles='true';launch.hidden=!!complete;launch.type='button';launch.className='btn';launch.textContent='Gestisci cicli'
    launch.onclick=()=>{
     const which=launch.dataset.adesioni;delete launch.dataset.adesioni
     if(!App.guardStudioManagement())return
     const root=document.createElement('dialog');root.id='cicli-dialog'
     root.style.cssText='padding:0;border:0;width:min(1240px,100vw);height:96dvh;max-width:100%;max-height:100%'
     root.innerHTML='<iframe title="Gestione dei rinnovi" style="border:0;width:100%;height:100%" src="./cicli.html?v=date1"></iframe>'
     if(which)root.querySelector('iframe').src='./cicli.html?adesioni='+encodeURIComponent(which)
     root.openNative=(id,rev,control)=>{
      const p=proposals.find(x=>x.id===id)
      if(!p||p.version!==rev)throw Error('Elenco cambiato. Chiudi e riapri Rinnovi previsti.')
      root.onclose=()=>{root.remove();selected='Tutti';query='';expanded.add(id);render()
       const button=Array.from(panel.querySelectorAll('[data-id]')).find(x=>x.dataset.id===id&&x.dataset.action===control&&!x.disabled)
       const el=button||panel.querySelectorAll('.expected-card')[proposals.indexOf(p)]?.querySelector('.rn-toggle')
       if(button&&control==='edit'){button.click();return}
       el?.focus();el?.scrollIntoView({block:'center'})
      }
      root.close()
     }
     root.onclose=()=>{root.remove();if(which)open(false,clientId);else launch.focus()}
     document.body.append(root);root.showModal()
    }
    header.insertBefore(launch,close)
  }
  header.addEventListener('keydown',cycleTab);panel.addEventListener('keydown',cycleTab);
  function cycleTab(e){
    if(e.key!=='Tab')return;
    const items=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex="0"]')].filter(el=>el.getClientRects().length&&!el.closest('details:not([open]) > :not(summary)'));
    if(e.shiftKey&&e.target===items[0]){e.preventDefault();items.at(-1)?.focus()}
    else if(!e.shiftKey&&e.target===items.at(-1)){e.preventDefault();items[0]?.focus()}
  }
  try{const r=await api({action:refresh?'refresh':'list'});if(!panel.isConnected)return;cycles(r);
   reviews=(r.reviews||[]).filter(p=>!clientFilter||p.people.includes(clientFilter));
   r.proposals=r.proposals.filter(p=>!reviews.some(x=>x.id===p.id));
   info=signals(r,clientFilter);selected='Tutti';query='';expanded.clear();unresolved=(r.unresolved||[]).filter(a=>!clientFilter||a.clientIds.includes(clientFilter));proposals=r.proposals.filter(p=>!clientFilter||p.client_ids.includes(clientFilter)&&!p.retired?.includes(clientFilter)).map(p=>{const error=r.generationErrors?.find(e=>e.id===p.id);return error?{...p,plan:{...p.plan,issue:'Date non generate: '+error.error}}:p});if(clientFilter&&proposals.length===1)expanded.add(proposals[0].id);render();if(complete&&!proposals[0]?.retired?.length&&proposals.length===1&&(needsReprogramming(proposals[0])||proposals[0].state==='pending'&&proposals[0].plan.issue))edit(proposals[0].id);await SupabaseSync.pullAll();Calendar.render();}
  catch(e){const b=document.getElementById('expected-renewals-body');if(b===panel){b.setAttribute('role','alert');b.textContent=e.message;}}
 }
 function activationDetails(p){
  if(p.retired?.length)return '<p>Storico condiviso protetto · verificare il ciclo residuo</p>';if(p.state!=='confirmed')return '';
  if(p.plan.individual){
   if(p.plan.serviceId!=='pt11')return '<p>Attivazione e messaggi richiedono approvazioni separate.</p>';
   if(p.manualRemaining>0)return '<p role="status">Rinnovo confermato. Completa il ciclo precedente (sedute residue: '+esc(p.manualRemaining)+'). Poi verifica le riserve e attiva il pacchetto.</p>';
   if(!activationCandidate(p))return '<p role="status">Attivazione in attesa. La Direzione deve controllare il ciclo e la copertura di tutte le sedute.</p>';
   return `<div class="expected-advance"><strong>Ciclo precedente esaurito</strong>
    <p>Accesso Direzione · ${esc(p.booked)} sedute prenotate. La verifica non attiva il pacchetto.</p>
    <button class="btn-primary" type="button" data-action="verify" data-id="${esc(p.id)}">Verifica sedute</button>
    <p role="status" tabindex="-1" data-review></p>
    <details class="rn-dates" hidden><summary></summary><ol></ol></details>
    <button hidden class="btn-primary" type="button" data-action="activate" data-id="${esc(p.id)}">Attiva pacchetto</button></div>`;
  }
  const blockers=State.getAppointments().filter(a=>a.status==='prenotato'&&a.date>=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date())&&!String(a.notes||'').includes('[RINNOVO-PREVISTO ')&&p.client_ids.some(id=>a.clientIds?.includes(id)&&Services.appointmentInCurrentPackageCycle(a,Services.getClient(id))));
  const detail=blockers.length?'<p role="alert">Il pacchetto precedente ha ancora queste lezioni aperte:</p>'+blockers.map(a=>`<p><button class="btn" onclick="App.openDetail('${esc(a.id)}')">${esc(a.date)} · ${esc(a.startTime)} · ${esc((a.clientIds||[]).map(id=>Services.clientFullName(id)).join(' + '))} · Prenotato</button></p>`).join(''):'';
  if(needsReprogramming(p))return detail+`<p>Non ci sono prenotazioni attive per il rinnovo. Imposta le nuove date. Il rinnovo resta confermato. Il recupero resta nel pacchetto corrente.</p><button class="btn-primary" data-action="edit" data-id="${esc(p.id)}">Riprogramma rinnovo</button>`;
  if(activationCandidate(p)&&!blockers.length)return detail+`<div class="expected-advance"><strong>Ciclo precedente esaurito</strong><p>Controlla le date per trasferire le sedute nel ciclo corrente.</p><button class="btn-primary" type="button" data-action="verify" data-id="${esc(p.id)}">Verifica per attivare</button><p role="status" tabindex="-1" data-review></p><button hidden class="btn-primary" type="button" data-action="activate" data-id="${esc(p.id)}">Attiva pacchetto</button></div>`;
  return detail+`<button class="btn-primary" type="button" data-action="verify" data-id="${esc(p.id)}">Verifica rinnovo</button><p role="status" data-review></p>`;
 }
 function unresolvedHtml(){
   if(!unresolved.length)return '';
   return `<details class="rn-log"><summary>Sedute passate senza esito (${unresolved.length})</summary>
     <p>Restano prenotate. Nessuna presenza o assenza è stata registrata.</p>
     ${unresolved.map(a=>`<div><button type="button" class="btn" data-unresolved="${esc(a.id)}">${esc(a.names.join(' + '))} · ${fmt(a.date)} · ${esc(a.time)}</button></div>`).join('')}</details>`;
 }
 const section=p=>p.schedule?.reason||p.retired?.length||p.plan.issue?'Verifica dati':p.schedule?.realign?'Da verificare':awaitingDates(p)||needsReprogramming(p)?'Da programmare':p.state==='pending'?'Da confermare':activationCandidate(p)?'Da verificare':'Confermati in attesa';
 const editable=p=>['pending','confirmed'].includes(p.state)&&!p.retired?.length&&!p.recoveryFor;
 const norm=t=>t.toLocaleLowerCase('it-IT').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
 function dateComparison(a,id){
  if(!a)return '';
  if(a.warning)return '<p class="rn-issue">'+esc(a.warning)+'</p>';
  const when=x=>x?fmt(x.date)+' · '+esc(x.time):'—';
  const conflicts=a.after.filter(x=>x.conflict);
  const reason=a.confirmed?'Rinnovo già confermato. Nessuna seduta viene spostata.':
    a.held?'Le riserve esistenti restano ferme. Verifica le modifiche con la Direzione.':
    a.manual?'Decorrenza manuale conservata.':a.allow?'La nuova decorrenza parte dal giorno dopo l’ultima seduta, o da oggi se il piano è già terminato.':'Solo confronto. Restano valide le date salvate.';
  return `<section class="rn-shift" aria-label="Confronto date">
    <strong>Ultima seduta ordinaria · ${fmt(a.last)}</strong>
    <div><span>${a.held?'Prima riserva':'Prima data attuale'}<b>${when(a.before[0])}</b></span>
    <span>Prima data proposta<b>${when(a.after[0])}</b></span></div>
    ${a.changedSchedule?'<p class="rn-issue">Il piano salvato non coincide con gli orari attuali. Controlla le riserve prima di cambiare le date.</p>':''}
    ${conflicts.length?`<p class="rn-issue">Da verificare · ${when(conflicts[0])} · ${esc(conflicts[0].conflict)}${conflicts.length>1?' e altri '+(conflicts.length-1):''}</p>`:''}
    <details><summary>Confronta le date · ${a.after.length} sedute</summary>
     <table><thead><tr><th>${a.held?'Riserve esistenti':'Piano attuale'}</th><th>Nuovo piano</th></tr></thead><tbody>
     ${Array.from({length:Math.max(a.before.length,a.after.length)},(_,i)=>`<tr><td>${when(a.before[i])}</td><td>${when(a.after[i])}${a.after[i]?.conflict?' · '+esc(a.after[i].conflict):''}</td></tr>`).join('')}
     </tbody></table></details>
    <p>${reason} La disponibilità si verifica quando prenoti.</p>
    ${a.allow&&id?`<button class="btn" type="button" data-align="${esc(id)}">Applica decorrenza dal ${fmt(a.start)}</button>`:''}
    ${!id?'<b>Le azioni qui sotto usano ancora le date salvate. Torna ai rinnovi per confrontarle.</b>':''}
   </section>`;
 }
 function compareSchedule(p){
  const v=p.schedule;
  if(!v||!v.current&&!v.changes?.length&&!v.reason)return '';
  const slot=s=>{
   const name=Services.operatorFullName(s.operatorId);
   return esc(days[s.day])+' '+esc(s.time)+' · '+esc(s.duration)+' min · '+esc(!name||name==='-'?'Trainer '+(s.operatorId||'da verificare'):name);
  };
  const group=(title,slots)=>'<div><b>'+title+'</b>'+slots.map(x=>'<span>'+slot(x)+'</span>').join('')+'</div>';
  if(v.independent&&v.reason){
    const affected=v.problems?.length?v.problems:p.scheduled.filter(a=>v.reason.includes(a.date.split('-').reverse().join('/'))).map(a=>({date:a.date,appointment:a.id}));
    return `<div class="rn-compare">${affected.map(d=>`<p><b>${esc(d.problem||'Controlla la disponibilità')}</b>
      <button class="btn" type="button" data-check-date="${esc(d.appointment)}">Apri seduta del ${fmt(d.date)}</button></p>`).join('')}
      <p>${affected.length?'Verifica la seduta in agenda e riapri il rinnovo.':'Controlla il ciclo e le presenze prima di riprovare.'} Nessuna data viene spostata.</p>
      ${affected.length?'':'<button type="button" class="btn" data-quadro="'+esc(p.client_ids[0])+'">Apri Quadro pacchetto</button>'}</div>`;
  }
  if(v.independent&&!v.reason){
    const freq=v.frequency,missing=v.missing||0;
    return `<div class="rn-compare rn-hours rn-independent">
      <strong>${v.newStart?'Nuova decorrenza dal '+fmt(v.newStart):'Orari abituali · solo suggerimenti'}</strong>
      ${v.newStart?'<p>La data proposta del '+fmt(p.plan.startDate)+' è superata. Puoi usare la prima prenotazione e mantenere il trainer indicato su tutte le sedute.</p>':''}
      ${v.current.length?'<div class="rn-columns">'+v.current.map(x=>group('Dal '+fmt(x.from),x.slots)).join('')+'</div>':'<p>Nessun orario abituale. Puoi confermare comunque.</p>'}
      ${p.booked?`<details class="rn-dates"><summary>Controlla le ${esc(p.booked)} date già riservate</summary><ol>${p.scheduled.map(a=>'<li>'+fmt(a.date)+' · '+esc(a.time)+'</li>').join('')}</ol></details>`:''}
      ${v.newStart?'':'<p>'+ (missing?'Da prenotare ancora '+esc(missing)+' lezioni. Gli orari scelti valgono solo per queste date.':'Tutte le lezioni sono già riservate. Cambiare gli orari qui non le sposta.')+' Il Quadro rimane invariato.</p>'}
      <div class="rn-options" role="group" aria-label="Orari del rinnovo">
       <button type="button" class="btn" aria-pressed="false" data-hours="keep">${p.booked?'Mantieni le date riservate':'Decidi le date più avanti'}</button>
       ${v.newStart?'':'<button type="button" class="btn" aria-pressed="false" data-hours="other">Scegli altri orari</button>'}
      </div>
      <fieldset data-alternative hidden>
       <legend>Solo per questo rinnovo</legend>
       <label>Lezioni a settimana <select data-frequency>${[1,2,3,4,5,6,7].map(n=>'<option '+(n===freq?'selected':'')+'>'+n+'</option>').join('')}</select></label>
       ${v.current.length?'<button type="button" class="btn" data-copy>Usa gli orari suggeriti</button>':''}
       ${Array.from({length:7},(_,i)=>`<div class="rn-draft" ${i>=freq?'hidden':''}>
        <label>Giorno ${i+1} <select data-day><option value="">Da scegliere</option>${[1,2,3,4,5,6,0].map(d=>'<option value="'+d+'">'+days[d]+'</option>').join('')}</select></label>
        <label>Ora ${i+1} <input type="time" data-hour></label></div>`).join('')}
      </fieldset>
      <p role="status" data-hours-status>Scegli come proseguire. Il rinnovo si conferma separatamente.</p>
    </div>`;
  }
  if(v.current?.length&&!v.reason){
    const periods=v.current.map(x=>group('Dal '+fmt(x.from),x.slots)).join('');
    return `<div class="rn-compare rn-hours">
     <strong>Orari attuali del Quadro</strong>
     <div class="rn-columns">${periods}</div>
     <details class="rn-dates"><summary>Vedi le ${esc(p.booked)} riserve compatibili</summary>
      <ol>${p.scheduled.map(a=>'<li>'+fmt(a.date)+' · '+esc(a.time)+'</li>').join('')}</ol></details>
     ${v.realign?'<p>La proposta salvata è diversa. Solo «Conferma rinnovo» la aggiornerà mantenendo le prenotazioni.</p>':''}
     <div class="rn-options" role="group" aria-label="Scelta degli orari">
      <button type="button" class="btn" aria-pressed="false" data-hours="keep">Conferma questi orari</button>
      <button type="button" class="btn" aria-pressed="false" data-hours="other">Scegli altri orari</button>
     </div>
     <p role="status" data-hours-status>Scegli prima gli orari. Il rinnovo resta in attesa.</p>
     <fieldset data-alternative hidden>
      <legend>Altri orari · solo per le lezioni mancanti</legend>
      <p>Hai già ${esc(p.booked)} riserve su ${esc(p.plan.clients[0].sessions)}. Puoi confrontare altre fasce, ma in questo rinnovo non ci sono date da aggiungere. La prova non viene salvata.</p>
      ${v.current[0].slots.map((_,i)=>`<div class="rn-draft">
        <label>Giorno ${i+1} <select data-day><option value="">Scegli il giorno</option>${[1,2,3,4,5,6,0].map(d=>'<option value="'+d+'">'+days[d]+'</option>').join('')}</select></label>
        <label>Ora ${i+1} <input type="time" data-hour></label>
        <span data-result role="status"></span>
      </div>`).join('')}
      <button type="button" class="btn" data-retain>Mantieni le ${esc(p.booked)} riserve e torna agli orari</button>
     </fieldset>
    </div>`;
  }
  return `<div class="rn-compare">
   ${v.current?v.current.map(x=>'<div class="rn-columns">'+group('Orari attuali dal '+fmt(x.from),x.slots)+'</div>').join(''):(v.changes||[]).map(x=>`<p><b>Dal ${fmt(x.from)}</b> · Orari abituali in vigore dal ${fmt(x.effective)}</p>
     <div class="rn-columns">${group('Proposta salvata',x.before)}${group('Orari del Quadro',x.after)}</div>`).join('')}
   ${(v.problems||[]).map(d=>`<p class="rn-issue"><b>${fmt(d.date)} · ${esc(d.problem)}</b>
    ${d.actual?'<br>In agenda · '+slot(d.actual):''}
    ${d.expected?'<br>Nel Quadro dal '+fmt(d.effective)+' · '+slot(d.expected):''}
    ${d.appointment?'<br><button type="button" class="btn" data-check-date="'+esc(d.appointment)+'">Apri seduta del '+fmt(d.date)+'</button>':''}</p>`).join('')}
   ${v.reason?`<p>${v.problems?.length?'Apri la seduta e confrontala con «Orari abituali». Se non coincidono, verifica con la Direzione quale orario mantenere. Nessuna data viene spostata.':'Verifica i dati indicati nel Quadro, poi riapri i rinnovi.'}</p>
    <button type="button" class="btn" data-quadro="${esc(p.client_ids[0])}">Apri Quadro pacchetto</button>`:
    `<p><b>${esc(p.booked)} riserve compatibili.</b> Aggiorni solo lo schema del rinnovo. Date, trainer delle sedute, prezzo e numero di lezioni restano invariati.</p>
    <details class="rn-dates"><summary>Controlla le ${esc(p.booked)} date che restano in agenda</summary>
     <ol>${p.scheduled.map(a=>'<li>'+fmt(a.date)+' · '+esc(a.time)+'</li>').join('')}</ol></details>
    <p>${v.missing?'Conferma senza aggiungere altre date. L’attivazione resta da verificare.':v.remaining===0?'Ciclo esaurito. La conferma attiva il pacchetto.':'Il pacchetto si attiverà solo a ciclo esaurito.'} Nessun incasso.</p>`}
  </div>`;
 }
 function row(p,i){
   const plan=p.plan, pending=p.state==='pending',waiting=awaitingDates(p),key=section(p);
   const name=esc(p.names.join(' + ')),id=esc(p.id),open=expanded.has(p.id);
   const blocked=p.schedule?.reason,align=p.schedule?.realign&&!blocked;
   const special=plan.individual,canEdit=!plan.future&&editable(p);
   const state=key==='Confermati in attesa'?'In attesa di attivazione':key;
   const tone=key==='Verifica dati'?'error':key==='Da programmare'?'schedule':pending?'pending':key==='Da verificare'?'review':'held';
   const label=plan.serviceId==='pt12'?'PT 1:2':'PT 1:1';
   const prices=plan.future?'<div>'+esc(plan.future.n)+' lezioni · '+(plan.future.price==null?'Prezzo da definire':money.format(plan.future.price/100))+'</div>':plan.clients.map((c,j)=>`<div>${plan.clients.length>1?esc(p.names[j])+' · ':''}<strong>${esc(c.sessions)} lezioni</strong> · ${Number.isFinite(c.amount)&&c.amount>=0?money.format(Number(c.amount)):'Importo da verificare'}</div>`).join('');
   const why=plan.future?'Adesioni in Gestisci cicli':canEdit?'':'Storico di un ciclo separato';
   const slots=[{from:plan.startDate,slots:plan.slots},...(plan.periods||[])].filter(w=>w.slots?.length)
    .map((w,j)=>(j?'Dal '+fmt(w.from)+' · ':'')+w.slots.map(s=>days[s.day]+' '+esc(s.time)+' ('+esc(s.duration)+' min)').join(', ')).join('<br>');
   return `<section class="expected-card rn-row">
     <div class="rn-line">
       <div class="rn-who"><h4>${(p.futureNames||p.names).map((n,j)=>person((plan.future?.people||p.client_ids)[j],n)).join(' + ')}</h4>
        <span>${label} · ${esc(assignedLabel(p))}</span></div>
       <div class="rn-date"><strong>${!p.schedule&&p.alignment?.before?fmt(p.alignment.before[0].date):waiting&&!plan.issue?fmt(plan.startDate):waiting||needsReprogramming(p)?'Date da definire':fmt(p.firstBooking||plan.startDate)}</strong>
        <span>${!p.schedule&&p.alignment?.after?'Proposta · '+fmt(p.alignment.after[0].date):p.alignment?.warning?'Date da verificare':p.firstBooking?'Prima prenotazione':waiting&&!plan.issue?'Decorrenza · nessuna riserva':waiting||needsReprogramming(p)?'Nessuna riserva':'Inizio previsto'}</span></div>
       <div class="rn-pack">${prices}
         ${canEdit?`<button type="button" class="rn-edit" data-action="edit" data-id="${id}" aria-label="Modifica lezioni e prezzo per ${name}">${pen}Modifica lezioni e prezzo</button>`:`<span>${why}</span>`}</div>
       <button type="button" class="rn-toggle" aria-expanded="${open}" aria-controls="rn-body-${i}" aria-label="Dettagli e azioni per ${name}, ${state}"><span class="rn-tag rn-${tone}">${state}</span><span class="rn-action-label">${open?"Chiudi":"Apri"}</span>${caret}</button>
     </div>
     <div class="rn-step">
       ${p.schedule?.missing&&!blocked?'<span>Puoi confermare senza prenotare le '+esc(p.schedule.missing)+' lezioni mancanti.</span>':''}
       <span>Ultima ordinaria <b>${p.schedule?.last?fmt(p.schedule.last):p.alignment?.last?fmt(p.alignment.last):'Da verificare'}</b></span>
       <span>Prima prenotazione <b>${p.firstBooking?fmt(p.firstBooking):p.scheduled?.[0]?.date?fmt(p.scheduled[0].date):'Da definire'}</b></span>
       <span>Riserve <b>${esc(p.booked)} su ${esc(plan.future?.n||plan.clients[0]?.sessions)}</b></span>
       ${Number.isInteger(p.schedule?.remaining)?`<span>Residue <b>${esc(p.schedule.remaining)}</b></span>`:Number.isInteger(p.manualRemaining)?`<span>Residue <b>${esc(p.manualRemaining)}</b></span>`:''}
       <strong>${blocked?'Conferma sospesa · Apri i dettagli':p.schedule?.current?'Verifica gli orari':align?'Orari cambiati · Confronta e conferma':plan.issue?'Controlla i dati indicati':pending?(waiting||special&&p.booked!==plan.clients[0]?.sessions?'Verifica le disponibilità':'Controlla le date prima di confermare'):p.manualRemaining>0?'Completa il ciclo precedente':special&&!activationCandidate(p)?'Controlla ciclo e copertura delle sedute':special?'Rinnovo confermato · Verifica le sedute prima di attivare':'Verifica le sedute prima di attivare'}</strong>
     </div>
     ${blocked?`<p class="rn-issue" role="alert">${esc(blocked)}</p>`:""}
     ${plan.issue?`<p class="rn-issue" role="alert">${esc(plan.issue)}</p>`:''}
     <div id="rn-body-${i}" class="rn-more" ${open?'':'hidden'}>
       ${compareSchedule(p)}
       ${p.schedule?.independent||plan.renewalHours||p.schedule?.changes?.length||blocked?"":dateComparison(p.alignment,p.id)}
       <p><strong>${esc(p.booked)} prenotate</strong> · ${esc(p.performed)} svolte o con assenza registrata</p>
       ${p.schedule?.shared?.length?'<p>Trainer già impegnato · '+p.schedule.shared.map(fmt).join(', ')+'. Conferma lo stesso trainer oppure modifica la seduta in agenda.</p>':''}
       ${slots&&!plan.renewalHours&&!p.schedule?.current&&!blocked&&!p.schedule?.changes?.length?`<p><b>Orario del rinnovo</b> · ${slots}</p>`:''}
       ${plan.notice?`<p role="status">${esc(plan.notice)}</p>`:''}
       ${why?`<p>${why}. Lezioni e prezzo non sono modificabili qui.</p>`:''}
       ${waiting?'<p>Nessun nuovo pacchetto attivo. Verifica le disponibilità prima di approvare le date.</p>':''}
       ${pending&&plan.pendingReplan?`<p><b>Confermando il rinnovo convalidi anche le nuove date.</b></p><details open><summary>Nuove prenotazioni (${esc(p.scheduled.length)})</summary><p>${p.scheduled.map(a=>fmt(a.date)+' · '+esc(a.time)).join(' &nbsp; / &nbsp; ')}</p></details>`:''}
       ${p.schedule?.late?'<p>La decorrenza è passata. Dopo la conferma scegli la nuova data di inizio in Gestisci cicli. Nessuna attivazione immediata.</p>':p.schedule?.independent&&blocked?'':p.schedule?.independent?(plan.individual||p.schedule?.missing||p.schedule?.remaining||plan.deferUntil?'<p>La conferma non registra incassi. L’attivazione viene verificata separatamente.</p>':'<p>Il ciclo precedente è esaurito. Confermando attivi il nuovo pacchetto senza registrare incassi.</p>'):align&&!p.schedule?.current||blocked?'':pending&&plan.individual&&plan.serviceId==='pt11'?'<p>La conferma mantiene le riserve. Attivazione manuale a ciclo esaurito. Nessun incasso automatico.</p>':pending&&!waiting?'<p>La conferma di un PT 1:1 con tutte le date riservate può attivare il nuovo pacchetto a ciclo esaurito. Nessun incasso automatico.</p>':'<p>Incasso da registrare separatamente.</p>'}
       ${plan.renewalHours?`<div class="rn-compare"><strong>Rinnovo confermato · ${esc(plan.renewalHours.frequency)} a settimana</strong>
       <p>${plan.renewalHours.slots.map(x=>esc(days[x.day])+' '+esc(x.time)).join(' · ')||'Nessun nuovo orario impostato.'}</p>
       ${p.booked<plan.clients[0].sessions?'<p>'+esc(plan.clients[0].sessions-p.booked)+' lezioni da prenotare. '+(plan.renewalHours.slots.length<plan.renewalHours.frequency?'Ricerca automatica sospesa.':'Apri Gestisci cicli e scegli «Riserva le date libere» per verificare la disponibilità.')+'</p>':''}${completeHours(p)}</div>`:''}
       ${!pending&&plan.serviceId==='pt11'&&p.scheduled?.length?`<details class="rn-dates" data-saved-list><summary>Date in agenda (${p.scheduled.length})</summary><ol>${p.scheduled.map(a=>'<li data-saved="'+esc(a.date+'T'+a.time)+'">'+fmt(a.date)+' · '+esc(a.time)+'</li>').join('')}</ol></details>`:''}
       ${activationDetails(p)}
       ${pending&&p.seats?`<div class="expected-actions"><button type="button" class="btn-primary" data-adesioni="${id}">Adesioni e rinunce</button></div>`:pending?`<div class="expected-actions">
         ${!waiting?`<button type="button" class="btn-primary" data-action="confirm" data-id="${id}" ${blocked||p.schedule?.current||plan.issue||special&&p.booked!==plan.clients[0].sessions?'disabled':''}>${p.schedule?.newStart?'Conferma e attiva dal '+fmt(p.schedule.newStart):align&&!p.schedule?.current?'Allinea orari e conferma rinnovo':'Conferma rinnovo'}</button>`:''}
         ${special?p.schedule?.current||blocked?'':`<button type="button" class="btn" data-action="review" data-id="${id}">${waiting?'Esamina disponibilità':'Verifica riserve'}</button>`:`<button type="button" class="btn" data-action="decline" data-id="${id}">Non rinnova</button>`}
       </div>`:''}
     </div></section>`;
 }
 function completeHours(p){
   const h=p.plan.renewalHours,n=p.plan.clients[0].sessions-p.booked;
   if(p.state!=='confirmed'||!h||n<=0||h.slots.length>=h.frequency||p.performed||p.plan.serviceId!=='pt11')return '';
   const trainer=assignedIds(p)[0];
   if(!trainer)return '<p role="alert">Verifica il trainer assegnato prima di aggiungere date.</p>';
   return `<details class="rn-independent rn-resume" data-resume data-trainer="${esc(trainer)}">
   <summary>Completa le fasce</summary>
   <p>Trainer · ${esc(assignedLabel(p))}. Completa solo gli orari mancanti. Le date già riservate e il Quadro restano invariati.</p>
   ${Array.from({length:h.frequency-h.slots.length},(_,i)=>`<div class="rn-draft">
     <label>Giorno ${1+i+h.slots.length}<select data-extra-day><option value="">Scegli giorno</option>${[1,2,3,4,5,6,0].filter(d=>!h.slots.some(x=>x.day===d)).map(d=>'<option value="'+d+'">'+days[d]+'</option>').join('')}</select></label>
     <label>Ora ${1+i+h.slots.length}<input type="time" data-extra-hour></label></div>`).join('')}
   <p role="status">Indica giorni diversi e orari per cercare fino a ${n} date libere.</p>
   <button type="button" class="btn-primary" data-complete disabled>Salva fasce e riserva le date mancanti</button></details>`;
 }
 function bindResume(el,p){
   const h=p.plan.renewalHours,btn=el.querySelector('[data-complete]'),msg=el.querySelector('[role=status]');
   const fields=[...el.querySelectorAll('input,select')];
   let busy=false;
   function review(){
     const xs=h.slots.concat([...el.querySelectorAll('.rn-draft')].map(row=>{
       const s=row.querySelector('select').value;
       return {day:s===''?null:Number(s),time:row.querySelector('input').value};
     }));
     const valid=xs.every(x=>Number.isInteger(x.day)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))&&new Set(xs.map(x=>x.day)).size===h.frequency;
     btn.disabled=busy||!valid;
     msg.textContent=valid?'Cerca disponibilità · '+xs.map(x=>days[x.day]+' '+x.time).join(' · '):'Completa tutti gli orari e scegli giorni diversi.';
     return valid?xs:null;
   }
   el.oninput=el.onchange=review;
   btn.onclick=async()=>{
     if(busy||!el.isConnected||!App.guardStudioManagement())return;
     const slots=review();if(!slots)return;
     busy=true;btn.disabled=true;fields.forEach(f=>f.disabled=true);msg.textContent='Verifica delle disponibilità in corso…';
     try{
       const r=await CalendarAudit.call('rinnovi_v2',{op:'completaFasce',id:p.id,rev:p.version,args:{trainer:el.dataset.trainer,booked:p.booked,slots}});
       if(r.error||!Number.isInteger(r.added)||r.booked!==p.booked+r.added)throw Error(r.error||'Esito da verificare.');
       if(!el.isConnected)return;
       await open(false,clientFilter);
       const result=document.getElementById('expected-status');
       if(result){result.textContent=r.booked+' su '+p.plan.clients[0].sessions+' riservate · '+r.added+' nuove. '+(r.booked<p.plan.clients[0].sessions?'Controlla in agenda le date non disponibili e riprova da Gestisci cicli.':'Nessun incasso registrato.');result.tabIndex=-1;result.focus()}
     }catch(e){
       msg.textContent=e.message+' Riapri Rinnovi previsti e controlla le date salvate prima di riprovare.';
     }
   };
 }
 function render(){
   const b=document.getElementById('expected-renewals-body');if(!b)return;
   const keys=['Tutti','Verifica dati','Da programmare','Da verificare','Da confermare','Confermati in attesa'];
   const names=proposals.map(section);
   const counts=keys.map(k=>[k,k==='Tutti'?names.length:names.filter(n=>n===k).length]).filter(([,n])=>n);
   const single=clientFilter?`<div class="rn-client">Solo ${esc(Services.clientFullName(clientFilter))} <button type="button" class="btn" id="rn-reset">Mostra tutti</button></div>`:'';
   b.innerHTML=single+info.top+`
     <div class="rn-tools" ${reviews.length&&!proposals.length?'hidden':''}>
       ${reviews.length&&proposals.length?'<h3>Altre proposte</h3>':''}
       ${proposals.length?`<div class="rn-search">${ico('M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0')}<input type="search" aria-label="Cerca cliente o trainer" placeholder="Cliente o trainer…" value="${esc(query)}"></div>`:''}
       <button type="button" class="btn" id="expected-refresh" aria-label="Aggiorna proposte" title="Aggiorna proposte">${ico('M20 6v5h-5 M4 18v-5h5 M4 9a8.3 8.3 0 0 1 15.6 1 M20 15a8.3 8.3 0 0 1-15.6-1')}Aggiorna proposte</button>
     </div>
     ${counts.length?`<div class="agenda-links" data-categories aria-label="Filtra rinnovi" role="group">${counts.map(([k,n])=>`<button type="button" data-filter="${k}">${k} <b>${n}</b></button>`).join('')}</div>`:''}
     <p role="status" id="expected-status"></p>
     <div class="rn-list">${proposals.map(row).join('')}</div>
     <p class="rn-empty" role="status" hidden></p>
     ${info.bottom}${unresolvedHtml()}`;
   mountReviews(b);
   b.scrollTop=0;
   const cards=[...b.querySelectorAll('.expected-card')],buttons=[...b.querySelectorAll('[data-filter]')];
   const input=b.querySelector('.rn-search input'),empty=b.querySelector('.rn-empty');
   const terms=proposals.map(p=>norm((p.futureNames||p.names).join(' ')+' '+assignedLabel(p)));
   function filter(){
     const q=norm(query);let visible=0;
     cards.forEach((card,i)=>{
       card.hidden=(selected!=='Tutti'&&selected!==names[i])||!terms[i].includes(q);
       if(card.hidden)card.resetHours?.();else visible++;
     });
     buttons.forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.filter===selected)));
     empty.hidden=visible>0||(!proposals.length&&reviews.length>0);
     empty.textContent=visible?'':proposals.length?'Nessun risultato. Cambia filtro o ricerca.':'Nessuna proposta in elenco.';
   }
   if(input)input.oninput=()=>{query=input.value;filter()};
   buttons.forEach(btn=>btn.onclick=()=>{selected=btn.dataset.filter;filter()});
   cards.forEach((card,i)=>{
     const btn=card.querySelector('.rn-toggle'),panel=card.querySelector('.rn-more');
     // Read the suspension before any decision. Do not generate an activation proof on open.
     const p=proposals[i],verify=panel.querySelector('[data-action="verify"]');
     if(verify&&p.plan.individual&&p.booked===77&&activationCandidate(p))verifyRenewal(verify,null,true);
     const resume=panel.querySelector('[data-resume]');if(resume)bindResume(resume,proposals[i]);
     const box=panel.querySelector('.rn-hours');
     if(box){
       const confirm=panel.querySelector('[data-action="confirm"]');
       const area=box.querySelector('[data-alternative]');
       const drafts=[...area.querySelectorAll('.rn-draft')];
       const options=box.querySelectorAll('[data-hours]');
       const status=box.querySelector('[data-hours-status]');
       const initial=status.textContent;
       if(proposals[i].schedule.independent){
        const freq=area.querySelector('[data-frequency]');
        let choice='';
        const update=()=>{
         const h={mode:'custom',frequency:Number(freq.value),slots:[]};
         let error='';
         drafts.forEach((d,k)=>{
          d.hidden=k>=h.frequency;
          const day=d.querySelector('[data-day]'),time=d.querySelector('[data-hour]');
          if(d.hidden||choice!=='other'){day.value=time.value='';return}
          if(day.value===''&&!time.value)return;
          if(day.value===''||!time.value)error='Indica giorno e ora sulla stessa riga oppure lasciala vuota.';
          else if(h.slots.some(x=>x.day===Number(day.value)))error='Scegli giorni diversi per le lezioni.';
          else h.slots.push({day:Number(day.value),time:time.value});
         });
         card.hours=choice==='keep'?{mode:'keep'}:choice==='other'&&!error?h:null;
         confirm.disabled=!card.hours||!!proposals[i].plan.issue;
         status.textContent=error||(!choice?initial:choice==='other'&&h.slots.length<h.frequency?
          'Puoi confermare. La ricerca di nuove date attende gli orari mancanti.':
          'Ora puoi confermare il rinnovo. Nessuna data verrà aggiunta o spostata.');
        };
        const choose=value=>{
          choice=value;area.hidden=choice!=='other';
          if(area.hidden)freq.value=String(proposals[i].schedule.frequency);
          options.forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.hours===choice)));
          update();if(!area.hidden)freq.focus();
        };
        area.oninput=area.onchange=update;
        const copy=area.querySelector('[data-copy]');
        if(copy)copy.onclick=()=>{
          const suggestions=proposals[i].schedule.current[0].slots;
          drafts.forEach((d,k)=>{
            d.querySelector('[data-day]').value=suggestions[k]?.day??'';
            d.querySelector('[data-hour]').value=suggestions[k]?.time||'';
          });update();
        };
        options.forEach(x=>x.onclick=()=>choose(x.dataset.hours));
        card.resetHours=()=>choose('');
       }else{
       const choose=choice=>{
         const keep=choice==='keep';
         options.forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.hours===choice)));
         area.hidden=choice!=='other';
         if(area.hidden)drafts.forEach(draft=>{
           draft.querySelector('[data-day]').value='';draft.querySelector('[data-hour]').value='';
           draft.querySelector('[data-result]').textContent='';
         });
         status.textContent=keep?'Orari scelti solo per questa schermata. Conferma il rinnovo separatamente.':
           choice?'Il rinnovo resta sospeso. Nessuna prenotazione è stata spostata.':initial;
         confirm.disabled=!keep||!!proposals[i].plan.issue;
         if(!area.hidden)area.querySelector('[data-day]')?.focus();
       };
       area.querySelector('[data-retain]').onclick=()=>{choose('');options[0].focus()};
       drafts.forEach(draft=>{
        const day=draft.querySelector('[data-day]'),time=draft.querySelector('[data-hour]'),result=draft.querySelector('[data-result]');
        day.onchange=time.oninput=()=>{
         if(!time.value||day.value===''){result.textContent='';return}
         const count=proposals[i].scheduled.filter(x=>new Date(x.date+'T12:00Z').getUTCDay()===Number(day.value)&&x.time.slice(0,5)===time.value).length;
         result.textContent=count+' riserve in questa fascia. Disponibilità da verificare.';
        };
       });
       options.forEach(x=>x.onclick=()=>choose(x.dataset.hours));
       card.resetHours=()=>{if(!options[0].disabled)choose('')};
       }
     }
     btn.onclick=()=>{
       card.resetHours?.();
       panel.hidden=!panel.hidden;
       btn.querySelector('.rn-action-label').textContent=panel.hidden?'Apri':'Chiudi';
       btn.setAttribute('aria-expanded',String(!panel.hidden));
       if(panel.hidden)expanded.delete(proposals[i].id);else expanded.add(proposals[i].id);
     };
   });
   filter();
   if(clientFilter)b.querySelector('#rn-reset').onclick=()=>open();
   b.querySelectorAll('[data-check-date]').forEach(btn=>btn.onclick=()=>{
    const id=btn.dataset.checkDate;
    const owner=proposals.find(p=>p.schedule?.problems?.some(d=>d.appointment===id));
    const a=State.getAppointments().find(x=>x.id===id);
    if(!owner||!a||!a.clientIds?.includes(owner.client_ids[0])||!a.notes?.includes('[RINNOVO-PREVISTO '+owner.id+']')||
       !owner.schedule.problems.some(d=>d.appointment===id&&a.date===d.date)){
     UI.showToast('Dati cambiati. Riapri il Calendario prima di controllare la seduta.','error');return;
    }
    App.openDetail(id)
   });
   b.querySelectorAll('[data-quadro]').forEach(btn=>btn.onclick=()=>App.openPackageOverview(btn.dataset.quadro));
   b.querySelectorAll('[data-unresolved]').forEach(btn=>btn.onclick=()=>App.openDetail(btn.dataset.unresolved));
   b.querySelector('#expected-refresh').onclick=()=>open(true,clientFilter);
   b.querySelectorAll('[data-align]').forEach(btn=>btn.onclick=()=>{
    const p=proposals.find(x=>x.id===btn.dataset.align);
    if(p?.alignment?.allow)act('edit',p.id,{alignCheck:p.alignment.check,startDate:p.alignment.start});
   });
   b.querySelectorAll('[data-adesioni]').forEach(btn=>btn.onclick=()=>{
     const launch=b.parentElement.querySelector('[data-cycles]')
     if(launch){launch.dataset.adesioni=btn.dataset.adesioni;launch.click()}
   })
   b.querySelectorAll('[data-action]').forEach(btn=>btn.onclick=()=>btn.dataset.action==='verify'?verifyRenewal(btn):btn.dataset.action==='review'?review(proposals.find(p=>p.id===btn.dataset.id).client_ids[0]):btn.dataset.action==='edit'?edit(btn.dataset.id):act(btn.dataset.action,btn.dataset.id,btn.dataset.proof?{proof:btn.dataset.proof}:{}));
 }


 async function verifyRenewal(btn,receipt=null,statusOnly=false){
  const p=proposals.find(x=>x.id===btn.dataset.id);
  if(!p||p.state!=='confirmed'||btn.disabled||busy&&!statusOnly)return;
  const card=btn.closest('.expected-card');
  const output=card.querySelector('[data-review]');
  const activate=card.querySelector('[data-action="activate"]');
  const dates=card.querySelector('.rn-dates');
  if(activate){
    activate.hidden=true;delete activate.dataset.proof;
    const step=btn.closest('.rn-row')?.querySelector('.rn-step strong');
    if(step)step.textContent='Verifica le sedute prima di attivare';
  }
  if(dates){dates.hidden=true;dates.open=false;}
  btn.disabled=true;
  output.textContent='Verifica in corso…';
  try{
   const request={id:p.id,version:p.version};
   const protected77=p.plan.individual&&p.booked===77;
   if(protected77)card.querySelector('[data-decision]')?.remove();
   if(protected77&&!receipt){
    const status=await api({...request,action:'stato77'});
    if(!btn.isConnected)return;
    if(status.stato==='ordinario'&&statusOnly){output.textContent='Verifica le sedute per procedere.';return}
    if(status.stato!=='ordinario'){
     const pending=status.stato==='sospeso_da_convalidare'&&status.richiesta;
     if(!pending&&status.stato!=='sospeso')throw Error('Stato variato. Riapri il rinnovo.');
     const panel=document.createElement('section');
     panel.dataset.decision='';
     panel.innerHTML=pending?'<p>La sospensione resta attiva fino alla verifica del ciclo, della coppia precedente e delle 77 riserve. Dopo 10 minuti dovrai ripetere la decisione.</p><button class="btn-primary" type="button" data-validate>Convalida e revoca la sospensione</button>':'<label><input type="checkbox"> Scelgo di procedere con 77 lezioni. Le sedute restano invariate.</label><button class="btn-primary" type="button" data-decide disabled>Registra decisione</button>';
     output.textContent=pending?'Decisione registrata · attivazione separata':'Rinnovo sospeso · già confermato. La decisione della Direzione non attiva il pacchetto.';
     const label=card.querySelector('.rn-step strong');
     if(label)label.textContent=pending?'Sospensione da convalidare':'Rinnovo sospeso · decidi se mantenere le 77 sedute';
     output.after(panel);
     const submit=panel.querySelector('button'),choice=panel.querySelector('input');
     if(choice)choice.onchange=()=>submit.disabled=!choice.checked;
     submit.onclick=async()=>{
      if(busy||btn.disabled||submit.disabled||!panel.isConnected)return;
      if(pending)return verifyRenewal(btn,status.richiesta);
      if(!choice.checked)return;
      choice.disabled=submit.disabled=btn.disabled=true;
      try{
       await api({...request,action:'decidi77',lezioni:77,scelta:'revoca_per_77'});
       btn.disabled=false;
       if(panel.isConnected)await verifyRenewal(btn);
      }catch(e){output.textContent=e.message;panel.remove();output.focus()}
      finally{btn.disabled=false}
     };
     if(!statusOnly)output.focus();return;
    }
   }
   const result=await api(receipt?{...request,action:'convalida77',richiesta:receipt}:{...request,action:'verify'});
   output.textContent=result.message||'Verifica non disponibile.';
   if(activate&&result.readyForCheck===true){
    if(p.plan.individual){
     if(!dates||!result.proof||!Array.isArray(result.dates)||result.dates.length!==p.booked)
       throw Error('Verifica incompleta. Riapri il rinnovo.');
     dates.querySelector('summary').textContent='Date e orari ('+p.booked+')';
     dates.querySelector('ol').replaceChildren(...result.dates.map(a=>{
      const li=document.createElement('li');li.textContent=fmt(a.date)+' · '+a.time;return li;
     }));
     dates.hidden=false;
     activate.dataset.proof=result.proof;
    }
    activate.hidden=false;
    const step=btn.closest('.rn-row')?.querySelector('.rn-step strong');
    if(step)step.textContent='Verifica completata · attivazione manuale';
    activate.scrollIntoView?.({block:'nearest'});
    output.textContent=output.textContent.replace('Verifica in sola lettura.', 'Date e orari restano invariati.');
    output.focus();
   }
  }catch(e){
   output.textContent=e.message;
   const label=card.querySelector('.rn-step strong');
   if(statusOnly&&label)label.textContent='Stato non disponibile · riprova con Verifica sedute';
  }
  finally{btn.disabled=false;}
 }
 async function act(action,id,extra={}){
  if(busy)return;const p=proposals.find(p=>p.id===id);if(!p)return;
  if(action==='activate'&&(!activationCandidate(p)||p.plan.individual&&!extra.proof))return;
  if(action==='activate'&&p.plan.individual){
   const button=[...document.querySelectorAll('#expected-renewals-body [data-action=activate]')].find(x=>x.dataset.id===id);
   if(!button||button.hidden||button.dataset.proof!==extra.proof)return;
   button.hidden=true;delete button.dataset.proof;
  }
  if(action==='confirm'&&p.state!=='pending')return UI.showToast('Rinnovo già confermato','error');
  if(action==='confirm'&&p.schedule){
   if(p.schedule.reason||!p.schedule.check)return;
   if(p.schedule.current){
    const button=[...document.querySelectorAll('#expected-renewals-body [data-action=confirm]')].find(x=>x.dataset.id===id);
    if(!button||button.disabled||button.closest('[hidden]'))return;
    const card=button.closest('.rn-row');
    if(p.schedule.independent){
     if(!card.hours)return;
     extra.hours=card.hours;
     if(p.schedule.newStart)extra.acceptStart=p.schedule.newStart;
    }else if(!card.querySelector('[data-hours=keep][aria-pressed=true]'))return;
   }
   if(p.schedule.shared?.length&&!confirm('Trainer già impegnato il '+p.schedule.shared.map(fmt).join(', ')+'. Confermare lo stesso trainer? Annulla per modificare la seduta in agenda.'))return
   extra={...extra,reviewedHours:!!p.schedule.current,scheduleCheck:p.schedule.check,acceptSchedule:!!p.schedule.realign,acceptShared:!!p.schedule.shared?.length};
  }
  if(action==='decline'&&!confirm(p.names.join(' + ')+' · Liberare '+p.booked+' prenotazioni? Le lezioni già svolte e i compensi maturati vengono conservati.'))return;
  busy=true;const b=document.getElementById('expected-renewals-body');const enabled=[...b.querySelectorAll('button:not(:disabled)')];enabled.forEach(x=>x.disabled=true);const status=b.querySelector('#expected-status');if(status)status.textContent='Verifica e salvataggio in corso…';
  try{const saved=await api({action,id,version:p.version,...extra});await SupabaseSync.pullAll();Calendar.render();if(typeof Clients!=='undefined')Clients.render();await open(false,clientFilter);
  if(action==='confirm'&&saved.state==='activated'){
   const note=document.getElementById('expected-status');
   if(note)note.textContent='Pacchetto attivo · '+p.booked+' sedute nel ciclo corrente. Nessun incasso registrato.';
  }
  if(action==='activate'&&p.plan.individual){
   const note=document.getElementById('expected-status');
   if(note)note.textContent='Pacchetto attivo · '+p.booked+' sedute trasferite. Nessun incasso registrato.';
  }
  if(action==='edit'){
   const button=[...document.querySelectorAll('#expected-renewals-body .rn-edit')].find(x=>x.dataset.id===id);
   const toggle=button?.closest('.rn-row')?.querySelector('.rn-toggle');
   if(toggle?.getAttribute('aria-expanded')==='false')toggle.click();
  }
  UI.showToast(action==='activate'?'Pacchetto attivo. Sedute trasferite nel ciclo corrente.':saved.activationError?'Rinnovo confermato. '+saved.activationError:action==='confirm'?(saved.state==='activated'?'Nuovo pacchetto attivo. Nessun incasso registrato':'Rinnovo confermato. Verifica le condizioni di attivazione.'):action==='decline'?'Prenotazioni liberate':'Proposta aggiornata',saved.activationError?'error':'success');}
  catch(e){
    enabled.forEach(x=>x.disabled=false);
    const button=enabled.find(x=>x.dataset.id===id&&x.dataset.action==='confirm');
    if(action==='confirm'&&button&&p.schedule?.current){
     const card=button.closest('.rn-row');card.resetHours?.();
     card.querySelectorAll('[data-hours]').forEach(x=>x.disabled=true);
     const status=card.querySelector('[data-hours-status]');
     status.textContent=e.message+' Verifica lo stato prima di riprovare. ';
     const read=document.createElement('button');read.type='button';read.className='btn';read.textContent='Rileggi rinnovo';
     read.onclick=()=>open(false,p.client_ids[0]);status.append(read);read.focus();
     b.querySelector('#expected-status').textContent='';
    }else{
     const status=b.querySelector('#expected-status');if(status){status.textContent=e.message;status.tabIndex=-1;status.focus()}
    }
  }
  finally{busy=false;}
 }
 function edit(id){
  const p=proposals.find(p=>p.id===id),b=document.getElementById('expected-renewals-body');

  if(!editable(p))return UI.showToast('Questa proposta è protetta. Lezioni e prezzo restano invariati.','error');
  const previousScroll=b.scrollTop;
  b.innerHTML=`<div class="rn-editor"><h4 tabindex="-1">Modifica lezioni e prezzo</h4>
   <p>${esc(p.names.join(' + '))} · PT assegnato: ${esc(assignedLabel(p))}</p>
   ${p.state==='confirmed'?'<p><strong>Rinnovo confermato</strong> · La conferma resta valida dopo la modifica.</p>':''}
   <form id="expected-edit">
   <label>Decorrenza <input name="startDate" type="date" value="${esc(p.plan.startDate)}" required ${p.performed?'readonly':''}></label>
   ${p.plan.clients.length===2?'<p>Stesso numero di lezioni per entrambi, prezzo separato per persona.</p>':''}
   ${p.plan.clients.map((c,i)=>`<fieldset><legend>${esc(p.names[i])}</legend><div class="rn-fields">
     <label>Numero lezioni <input name="sessions${i}" type="number" inputmode="numeric" min="${Math.max(1,p.performed)}" max="100" value="${esc(c.sessions)}" required></label>
     <label>Prezzo pacchetto (€) <input name="amount${i}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(c.amount)}" required></label>
     <output class="rn-cost"></output>
   </div></fieldset>`).join('')}
   <fieldset id="rn-release" hidden><legend>Quali date vuoi liberare?</legend>
   ${(p.scheduled||[]).filter(r=>r.status==='prenotato').map(r=>'<label style="display:flex;align-items:center;gap:12px;min-height:44px"><input style="width:22px;height:22px" type="checkbox" name="release" value="'+esc(r.id)+'">'+esc(fmt(r.date))+' · '+esc(r.time)+'</label>').join('')}</fieldset>
   <p id="rn-quote" role="status"></p><p><b>Date previste</b></p><p id="locked-slots" role="status" tabindex="0" aria-label="Date previste"></p>
   <p class="rn-caution" role="status"></p>
   <div class="expected-actions"><button class="btn-primary" type="submit">Salva proposta</button><button class="btn" type="button" id="expected-back">Indietro</button></div>
   <p id="expected-status" role="status"></p></form></div>`;
  b.scrollTop=0;b.querySelector('h4').focus({preventScroll:true});
  b.querySelector('#expected-back').onclick=()=>{
    render();b.scrollTop=previousScroll;
    const trigger=[...b.querySelectorAll('.rn-edit')].find(x=>x.dataset.id===id);
    (trigger||b.querySelector('#expected-refresh')).focus();
  };
  const f=b.querySelector('form'),out=b.querySelector('#locked-slots'),submit=f.querySelector('[type=submit]');
  let serial=0,timer,ready,previewKey
  const values=()=>({startDate:f.elements.startDate.value,clients:p.plan.clients.map((c,i)=>({id:c.id,sessions:Number(f.elements['sessions'+i].value),amount:Number(f.elements['amount'+i].value)}))})
  function review(){
   const token=++serial
   clearTimeout(timer)
   previewKey=undefined
   submit.disabled=true;
   const chooser=f.querySelector('#rn-release')
   chooser.hidden=true
   const note=f.querySelector('.rn-caution');
   note.textContent='Nessun incasso automatico.';
   submit.textContent='Salva proposta';
   f.querySelectorAll('.rn-cost').forEach((el,i)=>{
     const n=f.elements['sessions'+i],v=f.elements['amount'+i];
     el.textContent=n.validity.valid&&v.validity.valid?money.format(v.valueAsNumber/n.valueAsNumber)+' a lezione':'Controlla i valori';
   });
   if(!f.checkValidity()){out.textContent='Verifica data, lezioni e prezzo.';return false}
   try{
    const group=p.client_ids.map(id=>Services.getClient(id))
    const count=Number(f.elements.sessions0.value)
    if(group.some((_,i)=>Number(f.elements['sessions'+i].value)!==count))throw Error('Numero sedute discordante')
    const same=f.elements.startDate.value===p.plan.startDate&&p.plan.clients.every(c=>c.sessions===count);
    const changed=p.plan.clients.some((c,i)=>Number(f.elements['amount'+i].value)!==c.amount);
    const held=p.scheduled||[];
    const special=p.plan.individual&&p.state==='pending';
    const keep=special&&(!held.length||f.elements.startDate.value===p.plan.startDate&&count>=held.length);
    const preserve=keep||same&&(changed||held.length===count);
    let rows;
    if(count<held.length){
     chooser.hidden=false
     const selected=new Set(new FormData(f).getAll('release'))
     rows=held.filter(a=>!selected.has(a.id))
     out.textContent='Restano in agenda · '+rows.map(r=>fmt(r.date)+' '+r.time).join(', ')
     note.textContent='Selezionate '+selected.size+' su '+(held.length-count)+' date da liberare. Le altre restano invariate.'
     if(f.elements.startDate.value!==p.plan.startDate){note.textContent='Mantieni la decorrenza per scegliere le date da liberare.';return false}
     submit.textContent='Libera le date scelte e salva'
     submit.disabled=rows.length!==count
     return !submit.disabled
    }
    if(preserve){
     rows=held;
     note.textContent=changed?'Cambia solo il prezzo. Le prenotazioni restano invariate. Nessun incasso automatico.':'Se cambi solo il prezzo, conservi le date. Per altre modifiche controlla l’anteprima.';
     if(changed&&group.some(c=>!c?.notes?.includes('[NEACEA-PACKAGE-LEDGER-V1]')))note.textContent+=' Registro precedente assente. Alla conferma il sistema controlla ciclo, date e saldo prima di attivare il pacchetto.';
     if(changed)submit.textContent='Salva solo il prezzo';
     if(keep){
      note.textContent=held.length?'Le '+held.length+' riserve restano in agenda. Posti ancora da scegliere: '+(count-held.length)+'.':'Nessuna prenotazione. Salvi le condizioni e scegli le date in «Esamina disponibilità».';
      submit.textContent=same&&changed?'Salva solo il prezzo':'Salva condizioni';
     }
    }else{
     if(special&&count>held.length)throw Error('Per aggiungere lezioni mantieni la decorrenza e usa «Esamina disponibilità» per le nuove date.');
     if(p.state==='confirmed'&&p.plan.serviceId==='pt11'&&!p.plan.individual){
      const params=values(), key=JSON.stringify(params)
      if(ready?.key===key){
       showDates(out,note,ready.plan)
       previewKey=ready.plan.previewKey
       submit.disabled=false
       return true
      }
      out.textContent='Verifico le date…'
      timer=setTimeout(async()=>{
       try{
        const plan=await api({action:'previewEdit',id,version:p.version,...params})
        if(token!==serial||!f.isConnected)return
        showDates(out,note,plan)
        ready={key,plan}
        previewKey=plan.previewKey
        submit.disabled=false
       }catch(e){if(token===serial)out.textContent=e.message}
      },100)
      return false
     }
     rows=RenewalPolicy.plan(group,f.elements.startDate.value,count,p.plan.choice).rows;
     note.textContent='Verifica le date e le eventuali eccezioni prima di salvare. Nessun incasso automatico.';
    }
    out.replaceChildren(...rows.map((r,i)=>{
     const line=document.createElement('span');
     line.textContent=(i+1)+'.  '+fmt(r.date)+' · '+r.time+' · '+r.duration+' min';
     return line;
    }))
;
    if(!rows.length)out.textContent='Nessuna data riservata';
    submit.disabled=preserve&&same&&!changed;return !submit.disabled
   }catch(e){out.textContent=e.message;return false}
  }
  f.oninput=()=>{ready=null;review()};review()
  if(p.plan.serviceId==='pt11'&&p.state==='pending')f.elements.sessions0.addEventListener('change',async()=>{
   const n=f.elements.sessions0.valueAsNumber, q=f.querySelector('#rn-quote')
   q.textContent=''
   if(!Number.isInteger(n)||n<1||n>100)return
   try{
    const j=await window.CalendarAudit.call('rinnovi_v2',{op:'preventivo',id:p.id,rev:p.version,args:{n}})
    if(n===f.elements.sessions0.valueAsNumber)q.textContent=j.quote==null?'Listino non disponibile. Verifica il prezzo.':'Prezzo suggerito: '+money.format(j.quote/100)+'. Conferma o modifica il prezzo sopra.'
   }catch{q.textContent='Verifica il prezzo prima di salvare.'}
  })
  f.onsubmit=e=>{
   e.preventDefault()
   if(!busy&&review())act('edit',id,{...values(),previewKey,release:f.querySelector('#rn-release').hidden?[]:new FormData(f).getAll('release')})
  }
 }
 async function forClient(id){try{const r=await api({action:'list'});if(r.reviews?.some(x=>x.people.includes(id)&&x.state!=='activated')||r.issues?.[id]||r.proposals.some(p=>!p.retired?.includes(id)&&p.client_ids.includes(id))){await open(false,id);return true;}return false;}catch(e){UI.showToast('Rinnovo non avviato: '+e.message,'error');return true;}}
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
 else if(!date.dataset.edited){
  const first=Services.getClient(clientId);
  const group=first?.ptPartnerId?[first,Services.getClient(first.ptPartnerId)]:[first];
  const last=State.getAppointments().filter(a=>['pt11','pt12'].includes(a.serviceId)&&a.status!=='annullato'&&
   !a.notes?.includes('[RINNOVO-PREVISTO ')&&!a.notes?.includes('[RECUPERO-DA ')&&!a.id?.startsWith('recovery_')&&
   group.some(c=>c&&a.clientIds?.includes(c.id)&&Services.appointmentInCurrentPackageCycle(a,c))).map(a=>a.date).sort().at(-1);
  if(last&&last>=date.value)date.value=new Date(Date.parse(last+'T12:00Z')+86400000).toISOString().slice(0,10);
  date.addEventListener('input',()=>{date.dataset.edited='1'},{once:true});
 }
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
   function addEdit(){
    if(!editable(p))return;
    const change=document.createElement('button');change.type='button';change.className='btn';change.textContent='Modifica lezioni e prezzo';
    change.onclick=async()=>{await open(false,clientId);if(proposals.some(x=>x.id===p.id&&editable(x))&&document.querySelector('#expected-renewals-body .rn-edit'))edit(p.id)};
    host.append(change);
   }
   if(awaitingDates(p)){
    host.innerHTML=`<strong>In attesa delle date</strong><p>Nessuna delle ${Number(p.plan.clients[0].sessions)} sedute è riservata.</p><button type="button" class="btn">Esamina disponibilità</button>`;
    host.querySelector('button').onclick=()=>review(clientId);addEdit();return
   }
   host.innerHTML=`<p>PT assegnato: ${esc(assignedLabel(p))}</p><strong>${needsReprogramming(p)?'Rinnovo da riprogrammare':p.plan.issue?'Rinnovo da completare':activationCandidate(p)?'Confermato · verifica per attivare':p.state==='confirmed'?'Rinnovo confermato':'Rinnovo previsto — da confermare'}</strong><p>${p.plan.issue?esc(p.plan.issue):`${Number(p.booked)||0} lezioni prenotate per il prossimo pacchetto.`}</p><button class="btn-primary" type="button">${needsReprogramming(p)?'Riprogramma rinnovo':p.plan.issue?'Completa rinnovo':'Apri rinnovo previsto'}</button>`;
   const action=host.querySelector('button');
   if(p.state==='pending'&&p.plan.individual&&!p.plan.issue){
    action.textContent='Verifica riserve';
    action.onclick=()=>review(clientId);
   }else action.onclick=()=>open(false,clientId,true);
   addEdit();
  }catch(e){
   if(!current())return;
   host.hidden=false;host.innerHTML=`<p role="alert">Verifica rinnovo non riuscita: ${esc(e.message)}</p><button class="btn" type="button">Riprova verifica rinnovo</button>`;
   host.querySelector('button').onclick=()=>attachPackage(clientId);
  }
 }
 function validReview(r,client){
  return !!r.id&&Array.isArray(r.group)&&r.group.includes(client)&&Number.isInteger(r.count)&&r.count>0&&r.count<=100&&
   r.items.length===r.count&&r.items.every(x=>x.code&&typeof x.held==='boolean')&&
   new Set(r.items.map(x=>x.code)).size===r.count&&new Set(r.items.map(x=>x.date+' '+x.time)).size===r.count
 }
 function samePlan(a,b){
  const signature=p=>JSON.stringify([p.id,p.start,p.count,p.group,p.choice,p.items.map(x=>[x.code,x.date,x.time,x.minutes,x.pt,x.service])])
  return signature(a)===signature(b)&&a.items.every((x,i)=>!x.held||b.items[i].held)
 }
 function conflictReason(error){
  switch(error.message){
   case 'Calendar conflict: client occupied':return 'Il cliente ha già un appuntamento.'
   case 'Calendar conflict: operator occupied':return 'Il trainer è già occupato.'
   case 'Calendar conflict: room capacity exceeded':return 'La sala ha raggiunto la capienza massima.'
   case clashText:return 'Sovrapposizione con un’altra prenotazione.'
   default:return ''
  }
 }
 async function review(client,start,count,choice){
  if(!App.guardStudioManagement()||busy)return
  busy=true
  try{renderReview(client,await api({action:'review',client,start,count,choice}))}
  catch(e){UI.showToast(e.message,'error')}
  finally{busy=false}
 }
 function renderReview(client,r,report){
   const names=r.group.map(id=>{const c=Services.getClient(id);return [c.nome,c.cognome].join(' ').trim()}).join(' + ')
   const details=x=>[names,x.service==='pt12'?'PT 1:2':'PT 1:1',Services.operatorFullName(x.pt),x.date,x.time,x.minutes+' min'].join(' · ')
   const n=r.items.length,held=r.items.filter(x=>x.held).length
   const valid=validReview(r,client)&&!r.blocked&&!report?.changed
   const ready=valid&&held===n&&Number.isInteger(r.version)
   const checkHours=r.items[0]?.service==='pt11'
   const canReserve=valid&&held<n
   const reason=report?.changed?'Il piano è cambiato. Torna ai rinnovi e controlla le date.':
    r.blocked?'Verifica il legame di coppia del ciclo corrente in Quadro pacchetto.':
    !valid?'Elenco incompleto o duplicato. Controlla fasce e decorrenza.':
    ready?checkHours?'Tutte le sedute sono riservate. Verifica gli orari prima di confermare.':'Tutte le sedute sono riservate. Ora puoi confermare il rinnovo.':
    held===n?'Versione mancante. Riapri il riepilogo.':
    report?.stop|| (report?'Verifica le sedute mancanti in agenda o riprova dopo la correzione.':'I posti già riservati restano invariati. Eventuali conflitti restano da gestire.')
   const rows=r.items.map((x,i)=>({x,i,issue:!x.held&&report?.issues?.get(x.code)}))
   if(report)rows.sort((a,b)=>Number(a.x.held)-Number(b.x.held)||Number(!!b.issue)-Number(!!a.issue))
   const label=(count,one,many)=>count+' '+(count===1?one:many)
   const summary=report&&valid?['Rilettura',label(report.before,'già riservata','già riservate'),
    label(held-report.before,'nuova','nuove'),label(n-held,'mancante','mancanti')].join(' · '):''
   UI.openModal(`<div class="modal-body" id="renew-review">
    <div class="rr-head"><div><h3>Preparazione rinnovo</h3>${esc(names)} · ${r.items[0]?.service==='pt12'?'PT 1:2':'PT 1:1'}</div>
    <button class="btn" type="button" id="review-close">Torna ai rinnovi</button></div>
    <div class="rr-panel">
     <div class="rr-head"><strong id="renew-total">${valid?held+' su '+n+(held===1?' riservata':' riservate'):'Riserve da verificare'}</strong>
      ${valid?`<progress id="renew-coverage" value="${held}" max="${n}" aria-label="Sedute riservate"></progress>`:''}</div>
     <div id="renew-msg" role="status" tabindex="-1">${summary?'<b>'+esc(summary)+'</b><br>':''}${esc(reason)}</div>
     <div class="rr-actions">
      <button class="btn-primary" type="button" id="renew-all" ${canReserve?'':'disabled'}>Riserva tutte le sedute disponibili</button>
      <button class="btn-primary" type="button" id="renew-confirm" ${ready?'':'disabled'}>${checkHours?'Verifica orari':'Conferma rinnovo'}</button>
      <button type="button" class="btn" hidden id="renew-reload">Rileggi riserve</button>
      <button type="button" class="btn" hidden id="renew-stop">Interrompi dopo questa seduta</button>
     </div>
     <small>La conferma richiede tutte le riserve. Nessun incasso automatico. Il passaggio da coppia a individuale richiede una verifica separata.</small>
    </div>
    ${dateComparison(r.alignment)}
    <div class="rr-list" tabindex="0" role="region" aria-label="Elenco sedute">
    ${rows.map(({x,i,issue})=>`<div class="rr-row${issue?' rr-warn':''}">
      <span><b>${esc(x.date.split('-').reverse().join('/'))} · ${esc(x.time)}</b> · ${esc(x.minutes)} min · ${esc(Services.operatorFullName(x.pt))}
      ${issue?'<strong>'+esc(issue)+'</strong>':''}</span>
      ${x.held?'<strong>Riservato</strong>':canReserve?'<button type="button" class="btn" data-reserve="'+i+'">Riserva questo posto</button>':''}</div>`).join('')}
    </div></div>`)
   const send=document.getElementById('renew-confirm'),msg=document.getElementById('renew-msg')
   const visible=()=>msg.isConnected&&document.getElementById('modal-overlay').classList.contains('open')
   const all=document.getElementById('renew-all'),reload=document.getElementById('renew-reload')
   const back=document.getElementById('review-close'),stop=document.getElementById('renew-stop')
   const singles=document.querySelectorAll('[data-reserve]')
   back.onclick=()=>{if(!busy)open(false,client)}
   if(report)msg.focus({preventScroll:true})
   if(canReserve){
    all.onclick=()=>reserve()
    singles.forEach(btn=>btn.onclick=()=>reserve(r.items[Number(btn.dataset.reserve)]))
   }
   async function reserve(one){
    if(busy||all.disabled||!visible()||!App.guardStudioManagement())return
    if(one&&!confirm('Riservare solo questa seduta? '+details(one)))return
    busy=true
    all.disabled=back.disabled=true
    singles.forEach(b=>b.disabled=true)
    const result={before:held,issues:new Map(report?.issues)}
    const base={choice:r.choice,id:r.id,start:r.start,count:r.count,client}
    const read=()=>api({...base,action:'review'})
    let interrupted=false,baseline=r
    stop.onclick=()=>{interrupted=true;stop.disabled=true}
    function show(latest){
     if(!visible())return
     result.changed=!validReview(latest,client)||!samePlan(baseline,latest)
     renderReview(client,latest,result)
    }
    function uncertain(){
     if(!visible())return
     msg.textContent='Rilettura non riuscita. I dati mostrati sono precedenti alla verifica. Rileggi prima di riprovare.'
     document.getElementById('renew-total').textContent='Esito da verificare'
     const coverage=document.getElementById('renew-coverage')
     if(coverage)coverage.hidden=true
     reload.hidden=false
     all.hidden=send.hidden=true
     reload.onclick=async()=>{
      if(busy||!visible()||!App.guardStudioManagement())return
      busy=reload.disabled=true
      try{show(await read())}catch{uncertain()}
      finally{busy=reload.disabled=false}
     }
    }
    try{
     msg.textContent='Controllo delle riserve esistenti…'
     const fresh=await read()
     if(!visible())return
     if(!validReview(fresh,client)||fresh.blocked||!samePlan(r,fresh))return show(fresh)
     baseline=fresh
     result.before=fresh.items.filter(x=>x.held).length
     const todo=fresh.items.filter(x=>!x.held&&(!one||one.code===x.code))
     if(!todo.length)return show(fresh)
     stop.hidden=todo.length<2
     for(const [i,item] of todo.entries()){
      if(!visible())return
      if(interrupted||!App.guardStudioManagement()){result.stop='Operazione interrotta. Controlla le riserve rimaste.';break}
      msg.textContent='Controllo e riserva '+(i+1)+' di '+todo.length+' · '+item.date.split('-').reverse().join('/')+' alle '+item.time
      result.issues.delete(item.code)
      try{await api({...base,action:'reserve',code:item.code,approved:item.code})}
      catch(e){
       const conflict=conflictReason(e)
       if(conflict){result.issues.set(item.code,'Conflitto · '+conflict);continue}
       const why=/approvazione|direzione|autorizza/i.test(e.message)?'Controlla i permessi della Direzione.':
        /connessione/i.test(e.message)?'Connessione interrotta.':'Verifica piano e disponibilità in agenda.'
       result.issues.set(item.code,'Riserva non verificata · '+why)
       result.stop=why+' Controlla le riserve prima di riprovare.'
       break
      }
     }
     if(!visible())return
     stop.hidden=true
     msg.textContent='Rilettura delle riserve in agenda…'
     const latest=await read()
     for(const x of latest.items)if(!result.stop&&!x.held&&!result.issues.has(x.code)&&todo.some(t=>t.code===x.code))
      result.issues.set(x.code,'Riserva assente alla rilettura. Verifica in agenda.')
     show(latest)
    }catch{uncertain()}
    finally{busy=false;back.disabled=false;stop.hidden=true}
   }
   if(ready)send.onclick=async()=>{
    if(busy||send.disabled||!visible()||!App.guardStudioManagement())return
    if(checkHours)return open(false,client)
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
      if(current.plan?.individual&&current.plan.serviceId==='pt11')msg.textContent+=' Torna ai rinnovi per attivare il pacchetto a ciclo esaurito.'
      try{await SupabaseSync.pullAll();Calendar.render()}catch{msg.textContent+=' Aggiorna il calendario.'}
     }else{
      send.textContent='Conferma non verificata'
      msg.textContent=failed&&current?.state==='pending'?'Proposta ancora in attesa. Torna ai rinnovi e controlla riserve e autorizzazione Direzione.':'Stato cambiato. Torna ai rinnovi e verifica la proposta.'
     }
    }catch{send.textContent='Esito da verificare';msg.textContent='Rilettura non riuscita. Controlla Rinnovi previsti prima di riprovare.'}
    finally{busy=false}
   }
 }
 function showDates(out,summary,plan){
   if(!plan.previewKey||!Array.isArray(plan.rows))throw Error('Anteprima non disponibile. Riapri il rinnovo.')
   const labels={kept:'Conservata',added:'Aggiunta',moved:'Variata'}
   const totals={kept:0,added:0,moved:0}
   const when=r=>fmt(r.date)+' · '+r.time
   out.replaceChildren(...plan.rows.map((r,i)=>{
     const line=out.ownerDocument.createElement('span')
     line.style.display='block'
     line.dataset.planned=r.date+'T'+r.time
     line.dataset.difference=r.kind
     const change=r.from?' (prima '+when(r.from)+')':''
     line.textContent=(i+1)+'. '+when(r)+' · '+labels[r.kind]+change
     if(r.kind!=='kept'){line.style.fontWeight='700';line.style.color='#006052'}
     totals[r.kind]++
     return line
   }))
   summary.textContent='Conservate '+totals.kept+' · Aggiunte '+totals.added+' · Variate '+totals.moved+'. Nessun incasso automatico.'
 }
 window.ExpectedRenewals={showDates,review,open,forClient,attachPackage};
})();
