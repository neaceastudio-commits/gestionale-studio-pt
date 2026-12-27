'use strict';
const CalendarChecks=(()=>{
 const day=d=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(d);
 const time=d=>new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d);
 const next=d=>new Date(Date.parse(d+'T12:00Z')+86400000).toISOString().slice(0,10);
 const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
 const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
 function agenda(rows,date,now){
   const slots=[],ids=new Set(),items=[],seen=new Set();
   let incomplete=0;
   for(const a of rows){
     if(a.date!==date||a.status!=='prenotato'||!['pt11','pt12'].includes(a.service_id))continue;
     if(!a.id||!/^([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0+)?)?$/.test(a.start_time)||!Number.isInteger(a.duration_min)||a.duration_min<=0||!Array.isArray(a.client_ids)){incomplete++;continue}
     const start=minutes(a.start_time),end=start+a.duration_min;
     if(end<=now)continue;
     if(ids.has(a.id))throw Error('Pagina ripetuta');
     ids.add(a.id);
     slots.push({start,end,id:a.id,trainer:a.operator_id,clients:[...new Set(a.client_ids.filter(Boolean))],single:a.service_id==='pt11'});
   }
   function flag(type,group,t,reason,action,client=null){
     const key=JSON.stringify([type,client,group.map(x=>x.id).sort()]);
     if(seen.has(key))return;
     seen.add(key);
     items.push({type,title:clock(t)+' · '+reason,detail:action,target:'day',date,client});
   }
   const ticks=[...new Set(slots.map(a=>a.start))].sort((a,b)=>a-b);
   for(const t of ticks){
     const active=slots.filter(a=>a.start<=t&&t<a.end);
     if(!active.some(a=>a.end>now&&a.start===t))continue;
     const byTrainer=new Map(),byClient=new Map();
     function put(map,key,a){if(!map.has(key))map.set(key,[]);map.get(key).push(a)}
     for(const a of active){
       if(!a.trainer||a.clients.length!==(a.single?1:2))flag('missing',[a],a.start,'Dati PT da verificare','Verifica operatore e partecipanti prima di modificare la prenotazione.');
       if(a.trainer)put(byTrainer,a.trainer,a);
       for(const id of a.clients)put(byClient,id,a);
     }
     for(const [id,group] of byClient)if(group.length>1)flag('person',group,t,'Stesso cliente in più sedute','Confronta le prenotazioni sovrapposte prima di correggere l’orario.',id);
     for(const group of byTrainer.values())if(group.length>2)flag('trainer',group,t,'Trainer con '+group.length+' sedute simultanee','Controlla la copertura. Due sedute con persone diverse sono ammesse.');
   }
   return {items,incomplete,total:slots.length};
 }
 function renewals(data){
   if(data?.error||!Array.isArray(data?.proposals))throw Error('Rinnovi non disponibili');
   const items=[],problems=new Set(Object.keys(data.issues||{}));
   for(const id of problems)items.push({type:'issue',title:'Ciclo da controllare',detail:'Verifica lo storico e le date del pacchetto prima di confermare.',target:'renew',client:id});
   for(const p of data.proposals){
     if(!['confirmed','pending'].includes(p.state)||p.client_ids.some(id=>problems.has(id)))continue;
     const c=p.plan.clients[0],name=p.names.join(' + '),client=p.client_ids.find(id=>!p.retired?.includes(id))||null;
     const n=p.booked,k=c.sessions;
     if(!Number.isInteger(n)||!Number.isInteger(p.performed)||!Number.isInteger(k))throw Error('Conteggi incompleti');
     const first=p.firstBooking;
     const slots=first&&((p.plan.periods||[]).filter(v=>v.from<=first).at(-1)?.slots||p.plan.slots);
     const outside=first&&slots?.length&&!slots.some(v=>v.day===new Date(first+'T12:00Z').getUTCDay()&&(!p.plan.choice||p.plan.choice.includes(v.day)));
     const counts=n+' su '+k+' prenotate. '+(outside?'Il '+first.split('-').reverse().join('/')+' è fuori dai giorni previsti. Verifica la variazione. ':'');
     const add=(type,label,detail)=>items.push({type,confirmed:p.state==='confirmed',title:name+' · '+label,detail,target:'renew',client});
     if(p.excludedIds?.length||p.retired?.length||p.plan.issue||n>k||p.performed>0)add('issue','Verifica dati','Controlla lo storico e le sedute collegate prima di intervenire.');
     else if(!n)add('dates',p.state==='confirmed'?'Da riprogrammare':'Senza date',counts+'Controlla le disponibilità e le date prima di procedere.');
     else if(p.state==='pending')add('pending','Da confermare',counts+'Esamina la proposta e gli orari con il cliente.');
     else if(p.canActivate&&n===k&&!p.plan.individual)add('check','Da verificare',counts+'Ciclo precedente esaurito. Verifica le date prima di attivare il pacchetto.');
     else add('wait','Confermato in attesa',counts+(n<k?'Verifica le date mancanti.':'Controlla il ciclo precedente e i requisiti di attivazione.'));
   }
   return {items,total:items.length};
 }
 const deliveryLabel=value=>new Map([['accettato','Accettato da OpenBot'],['attesa','Consegna in attesa'],['configurazione','Configurazione da verificare'],['precedente','Precedente al collegamento']]).get(value)||'Consegna non verificata';
 function feedback(page){
   if(page?.error||!Array.isArray(page?.items)||typeof page.more!=='boolean')throw Error('Casella incompleta');
   const items=[];let incomplete=0;
   for(const x of page.items){
     const state=x.storia?.at(-1)?.stato;
     if(['Chiuso','Risolto','Funzionamento previsto','Istruzioni d’uso'].includes(state))continue;
     if(!['Ricevuta','In verifica','Correzione prevista','Suggerimento accolto'].includes(state)||!/^[a-f0-9]{12}$/i.test(x.id)){incomplete++;continue}
     const kind={Malfunzionamento:'Anomalia',Suggerimento:'Miglioria',Nota:'Nota',Altro:'Altro'}[x.tipo]||'Segnalazione';
     if(!['PT','Coaching','Calendario','Suite','Atleta','Gestionale','Dashboard','Cruscotto','Preventivi','Acquisizione'].includes(x.app)){incomplete++;continue}
     const app=x.app==='Suite'?'Nutrizione':x.app;
     items.push({type:state==='Ricevuta'?'new':'open',ref:x.id,delivery:deliveryLabel(x.inoltro),target:'inbox',title:app+' · '+kind,
       detail:state+'. '+(state!=='Ricevuta'?'Verifica l’ultimo aggiornamento e lo storico.':kind==='Anomalia'?'Verifica i passaggi nella casella originale.':'Valuta la richiesta e prepara una risposta privata.')});
   }
   items.sort((a,b)=>Number(b.title.endsWith('· Anomalia'))-Number(a.title.endsWith('· Anomalia')));
   return {items,incomplete,more:page.more,total:page.items.length};
 }
 function ask(value){
   const q=value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
   if(!q||/\b(attiv\w*|pag\w*|incass\w*|annull\w*|spost\w*|invi\w*|cancell\w*|elimin\w*|salv\w*|modific\w*|pubblic\w*|registra\w*|ieri|dopodomani|lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domenica|settimana)\b|\d/.test(q))return null;
   const sources=[];
   if(/agenda|prenotazion|appuntament|sovrappos|conflitt|trainer|doppie|sedut|lezion|\bpt\b/.test(q))sources.push('agenda');
   if(/rinnov|pacchett/.test(q))sources.push('renewals');
   if(/segnalaz|feedback|malfunzionament/.test(q))sources.push('feedback');
   if(!sources.length){
     if(/cosa (devo fare|fare|c.e da fare)|controll|riepilog|priorit|situazione|anomal|tutto/.test(q))sources.push('agenda','renewals','feedback');
     else if(/\b(oggi|domani)\b/.test(q))sources.push('agenda');
     else return null;
   }
   const filter=sources.length!==1?null:sources[0]==='renewals'?(/senza dat|da programm|riprogramm/.test(q)?['dates']:/da confermare/.test(q)?['pending']:/confermat/.test(q)?['confirmed']:/da verificar/.test(q)?['check','issue']:null):sources[0]==='feedback'&&/nuov|ricevut|da legger/.test(q)?['new']:null;
   return {sources,filter,tomorrow:/\bdomani\b/.test(q),today:/\boggi\b/.test(q)};
 }
 return {agenda,feedback,ask,renewals,day,time,next,minutes};
})();

'use strict';

window.CalendarAgent=(()=>{
  const path='/.netlify/functions/calendar-agent-readonly';
  const historyKey='neacea-calendar-agent-v1';
  const reviewKey='neacea-calendar-agent-review-v1';
  const button=document.getElementById('calendar-agent-button');
  const dialog=document.getElementById('calendar-agent-dialog');
  const close=document.getElementById('calendar-agent-close');
  const messages=document.getElementById('calendar-agent-messages');
  const environment=document.getElementById('calendar-agent-environment');
  const form=document.getElementById('calendar-agent-form');
  const input=document.getElementById('calendar-agent-message');
  const status=document.getElementById('calendar-agent-status');
  const send=form.querySelector('button[type="submit"]');
  const fresh=document.getElementById('calendar-agent-new');
  const reviewPanel=document.getElementById('calendar-agent-review');
  const title=document.getElementById('calendar-agent-review-title');
  const fields=document.getElementById('calendar-agent-review-fields');
  const confirm=document.getElementById('calendar-agent-confirm');
  const discard=document.getElementById('calendar-agent-discard');
  const previewStyle=document.getElementById('calendar-agent-preview');
  const styleSample=document.getElementById('calendar-agent-style-sample');
  const styleNumber=styleSample.querySelector('span');
  const euros=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'});
  const dateLabel=value=>value.split('-').reverse().join('/');
  const formats={
    payment:{title:'Riepilogo incasso',confirm:()=> 'Conferma incasso',fields:r=>[['Cliente',r.client],['Importo',euros.format(r.amount)],
      ['Data',dateLabel(r.date)],['Metodo',r.method],['Registro',r.register],['Nota',r.note]],
    receipt:r=>`Incasso registrato e verificato: ${euros.format(r.amount)} del ${dateLabel(r.date)}. Saldo ${euros.format(r.balance)}.`},
    move:{title:'Riepilogo spostamento',confirm:()=> 'Conferma spostamento',fields:r=>[['Cliente',r.client],['PT',r.operator],
      ['Da',`${dateLabel(r.fromDate)} alle ${r.fromTime}`],['A',`${dateLabel(r.toDate)} alle ${r.toTime}`],['Partecipanti',String(r.participants)]],
    receipt:(r,old)=>`${r.already?'Seduta già spostata':'Seduta spostata'} · ${testoSpostamento(old,r)}.${r.warning?' Il Calendario segnala una sovrapposizione.':''}`},
    lifecycle:{title:'Riepilogo stato cliente',confirm:r=>r.target==='Ibernato'?'Conferma ibernazione':'Conferma eliminazione dal Calendario',
      fields:r=>[['Cliente',r.client],['Nuovo stato nello Storico',r.target],['Prenotazioni future da aggiornare',String(r.appointments)],
        ['Dati conservati','Scheda, pacchetto, pagamenti e sedute già chiuse.']],
      receipt:r=>r.already?`Il cliente risulta già nello Storico con stato ${r.target}.`:`Cliente spostato nello Storico · ${r.target}. Prenotazioni aggiornate: ${r.appointments}.`},
    theme:{title:'Riepilogo stile',confirm:()=> 'Pubblica stile',fields:r=>[['Elemento',r.label],['Colore',r.color||'Predefinito']],
      receipt:()=> 'Stile pubblicato nel Calendario.'},
    'pt-program':{title:'Scheda attiva · Portale PT',confirm:()=> 'Conferma scheda attiva',
      fields:r=>[['Cliente',r.client],['Scheda attuale',r.previous],['Scheda da attivare',r.program]],
      receipt:r=>`Portale PT · ${r.program} è ${r.already?'già la':'ora la'} scheda attiva.`},
    'acquisition-followup':{title:'Follow-up · Acquisizione PT',confirm:()=> 'Conferma follow-up',
      fields:r=>[['Contatto',r.client],['Data attuale',r.fromDate?dateLabel(r.fromDate):'Da programmare'],['Prossimo contatto',dateLabel(r.toDate)]],
      receipt:r=>`Acquisizione PT · Follow-up ${r.already?'già programmato':'salvato e verificato'} per il ${dateLabel(r.date)}.`},
  };
  let token='';
  let busy=false;
  let review=null;
  let theme={};
  let previewActive=false;

  function showEnvironment(value) {
    if(environment&&value==='synthetic')environment.hidden=false;
  }

  function applyTheme(colors) {
    const documentStyle=document.documentElement;
    for(const target of ['dates','times','counts']) {
      const color=colors[target];
      const valid=typeof color==='string'&&/^#[\da-f]{6}$/i.test(color);
      documentStyle.toggleAttribute('data-calendar-theme-'+target,valid);
      if(valid)documentStyle.style.setProperty('--calendar-theme-'+target,color);
      else documentStyle.style.removeProperty('--calendar-theme-'+target);
    }
  }

  fetch(path+'?view=appearance',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(result=>{
    if(result?.theme){theme=result.theme;if(!previewActive)applyTheme(theme);}
  }).catch(()=>{});

  function render(rows=[]) {
    messages.replaceChildren(...rows.map(row=>{
      const item=document.createElement('article');
      item.dataset.role=row.role;
      const speaker=document.createElement('strong');
      speaker.textContent=row.role==='user' ? 'Tu' : 'Agente AI';
      const paragraph=document.createElement('p');
      paragraph.textContent=row.content;
      item.append(speaker,paragraph);
      if(row.sources?.length) {
        const source=document.createElement('small');
        source.textContent=row.sources.join(' · ');
        item.append(source);
      }
      return item;
    }));
    messages.scrollTop=messages.scrollHeight;
  }

  async function request(action,data={}) {
    const response=await fetch(path,{
      method:'POST',cache:'no-store',signal:AbortSignal.timeout(35000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({action,...data}),
    });
    const result=await response.json().catch(()=>({}));
    showEnvironment(result.dataEnvironment);
    if(!response.ok) throw Object.assign(Error(result.error || 'Agente AI momentaneamente indisponibile.'),{status:response.status});
    return result;
  }

  function setBusy(value) {
    ca('work').disabled=value;
    busy=send.disabled=fresh.disabled=discard.disabled=previewStyle.disabled=value;
    confirm.disabled=value||review?.kind==='theme'&&!previewActive;
  }

  function resetStylePreview() {
    if(previewActive)applyTheme(theme);
    previewActive=false;
    styleSample.hidden=true;
  }

  function setReview(value) {
    resetStylePreview();
    review=value&&Object.hasOwn(formats,value.kind)?value:null;
    reviewPanel.hidden=!review;
    previewStyle.hidden=review?.kind!=='theme';
    fields.replaceChildren();
    if(!review){sessionStorage.removeItem(reviewKey);return;}
    sessionStorage.setItem(reviewKey,JSON.stringify(review));
    const format=formats[review.kind];
    title.textContent=format.title;
    confirm.textContent=format.confirm(review);
    for(const [label,value] of format.fields(review)) {
      if(!value)continue;
      const term=document.createElement('dt');term.textContent=label;
      const detail=document.createElement('dd');detail.textContent=value;
      fields.append(term,detail);
    }
  }

  const ca=id=>document.getElementById('ca-'+id);
  const checks=CalendarChecks, output=ca('results'), note=ca('status'), field=ca('query'), date=ca('day');
  const label={agenda:'Agenda PT',renewals:'Rinnovi',feedback:'Feedback'};
  let epoch=0;
  const eligible=()=>!!token&&!button.hidden&&typeof App!=='undefined'&&!App.isPortalPtMode()&&window.CalendarAudit?.verifiedOperatorId()==='staff_1';
  const live=n=>n===epoch&&eligible()&&dialog.open&&!ca('panel').hidden;
  function clear(){
    epoch++;output.replaceChildren();output.removeAttribute('aria-busy');
    note.textContent='Prova “sovrapposizioni domani” o “rinnovi senza date”. Il giorno vale solo per le sedute PT. Questa ricerca è in sola lettura.';
    ca('short').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed','false'));
  }
  function mode(chat){
    if(busy||!eligible())return;
    if(!chat&&previewActive)resetStylePreview();
    ca('work').setAttribute('aria-pressed',String(!chat));
    ca('talk').setAttribute('aria-pressed',String(chat));
    ca('chat').hidden=!chat;ca('panel').hidden=chat;
    clear();dialog.scrollTop=0;
    if(chat)openChat();
  }
  ca('talk').onclick=()=>{if(ca('chat').hidden)mode(true)};
  ca('work').onclick=()=>{if(ca('panel').hidden)mode(false)};
  button.addEventListener('click',()=>{
    if(!eligible()||busy||dialog.open)return;
    const today=checks.day(new Date()),d=Calendar.getCurrentDateStr();
    date.min=today;date.value=d>=today?d:today;
    field.value='';
    dialog.showModal();
    mode(!!review||!!sessionStorage.getItem(reviewKey));
  });
  dialog.addEventListener('close',()=>{clear();field.value=''});
  date.onchange=()=>{clear();field.value=''};
  function add(host,tag,text){
    const e=document.createElement(tag);e.textContent=text;host.append(e);return e;
  }
  function action(host,name,n,fn){
    const b=add(host,'button',name);b.type='button';
    b.onclick=()=>{if(live(n))fn(b);else clear()};return b;
  }
  function draft(box,item,n,b){
    const old=box.querySelector('section');
    if(old){old.remove();b.setAttribute('aria-expanded','false');return}
    const part=add(box,'section','');
    b.setAttribute('aria-expanded','true');
    const txt=add(part,'textarea','');
    txt.rows=5;txt.setAttribute('aria-label','Bozza per NEACEA');
    txt.value='NEACEA · '+item.title+' · Rif. '+item.ref+'\n'+item.detail.split('.')[0]+'\nPassaggi per riprodurre il problema: \nRisultato atteso: \nCosa succede invece: ';
    const help=add(part,'p','Puoi aggiungere dettagli senza dati personali. Questa bozza resta qui finché non la copi in chat.');help.setAttribute('role','status');
    action(part,'Copia bozza',n,async()=>{
      try{await navigator.clipboard.writeText(txt.value);help.textContent='Copiata. Incollala in NEACEA per discuterne.'}
      catch{txt.focus();txt.select();help.textContent='Testo selezionato. Usa Copia sul dispositivo.'}
    });
    txt.focus();
  }
  function show(group,x,n){
    const box=add(group,'article','');
    add(box,'strong',x.title);
    add(box,'p',x.detail);
    const actions=add(box,'div','');
    if(x.target==='day'&&x.client&&Services.getClient(x.client)&&App.canManagePackage(x.client))action(actions,Services.clientFullName(x.client)||'Scheda cliente',n,()=>{dialog.close();App._agendaOpen(x.client)});
    if(x.target==='day')action(actions,'Apri giornata',n,()=>{dialog.close();Calendar.switchView('day',x.date)});
    if(x.target==='renew'){
      action(actions,'Vedi rinnovo',n,()=>{dialog.close();ExpectedRenewals.open(false,x.client)});
      if(x.client&&Services.getClient(x.client)&&App.canManagePackage(x.client))action(actions,x.type==='issue'?'Scheda · '+Services.clientFullName(x.client):'Scheda cliente',n,()=>{dialog.close();App._agendaOpen(x.client)});
    }
    if(x.target==='inbox'){
      add(box,'small',x.delivery+' · Rif. '+x.ref);
      action(actions,'Prepara dettagli per NEACEA',n,b=>draft(box,x,n,b)).setAttribute('aria-expanded','false');
    }
  }
  function display(source,r,n,query,d){
    const group=add(output,'section',''),h=add(group,'h4',label[source]);
    if(!r){add(group,'p','Lettura non riuscita. Riprova il singolo controllo.');return}
    const items=r.items.filter(x=>!query.filter||query.filter.includes(x.type)||query.filter.includes('confirmed')&&x.confirmed);
    const scope=source==='agenda'?dateLabel(d)+' · '+r.total+' sedute prenotate in corso o future':source==='feedback'?'Segnalazioni aperte su '+r.total+' ricevute'+(r.more?' · solo prima pagina':''):'Proposte attuali e cicli da verificare';
    add(h,'span',String(items.length));
    add(group,'small',scope);
    if(r.incomplete)add(group,'p','Lettura parziale. Elementi da verificare alla fonte: '+r.incomplete+'.');
    if(!items.length)add(group,'p',query.filter?'Nessuna corrispondenza tra i dati letti.':'Nessun caso emerso dai dati letti.');
    let start=0;
    function page(){
      items.slice(start,start+4).forEach(item=>show(group,item,n));start+=4;
      if(items.length>start)action(group,'Mostra altri ('+(items.length-start)+')',n,b=>{b.remove();page()});
    }
    page();
    if(source==='feedback'){
      add(group,'p','NEACEA riceve solo i riferimenti tecnici. L’accettazione conferma la consegna a OpenBot, non la risoluzione.');
      const inbox=document.getElementById('calendar-inbox');
      if(inbox&&!inbox.hidden)action(group,'Apri tutti i feedback',n,()=>{if(!inbox.hidden){dialog.close();inbox.click()}});
      else add(group,'p','Casella completa non disponibile in questa vista.');
    }
  }
  async function read(source,d,now){
    if(source==='agenda'){
      const rows=await window.NeaceaPrivateData.read('appointments','?select=*&order=date.asc,start_time.asc,id.asc&date=eq.'+d+'&limit=500&offset=0');
      if(!Array.isArray(rows)||rows.length>=500||rows.some(a=>a.date!==d))throw Error();
      return checks.agenda(rows,d,d===checks.day(now)?checks.minutes(checks.time(now)):0);
    }
    if(source==='renewals')return checks.renewals(await CalendarAudit.call('expected_renewals',{action:'list'}));
    const res=await fetch('/.netlify/functions/segnalazioni',{method:'POST',referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({op:'lista',start:0,direzione:true}),signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error();
    return checks.feedback(await res.json());
  }
  async function run(value,chip){
    clear();
    const n=epoch,query=checks.ask(value||'riepilogo');
    if(!live(n))return;
    if(!query){note.textContent='Posso controllare agenda PT, rinnovi e feedback. Per altre richieste usa Conversazione. Nessuna azione eseguita.';return}
    const now=new Date(),today=checks.day(now);
    date.min=today;
    if(query.tomorrow||query.today)date.value=query.tomorrow?checks.next(today):today;
    const d=date.value;
    if(query.sources.includes('agenda')&&(!date.validity.valid||!/^\d{4}-\d\d-\d\d$/.test(d))){date.reportValidity();return}
    if(chip)chip.setAttribute('aria-pressed','true');
    note.textContent='Controllo le fonti selezionate…';
    output.setAttribute('aria-busy','true');
    let timer;
    const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),20000)});
    try{
      const s=await Promise.race([CalendarAudit.call('session'),limit]);
      if(!live(n))return;
      if(s?.actor?.role!=='owner'||s.actor.id!=='staff_1'||s.error)throw Error();
      const results=await Promise.all(query.sources.map(k=>Promise.race([read(k,d,now),limit]).catch(()=>null)));
      if(!live(n))return;
      const ok=results.filter(Boolean).length;
      note.textContent=checks.time(now)+' · Roma · '+ok+' su '+results.length+' fonti lette'+(ok!==results.length?' · Verifica incompleta':'')+(query.filter?' · '+({dates:'Senza date',pending:'Da confermare',confirmed:'Confermati',check:'Da verificare',new:'Ricevuti da esaminare'})[query.filter[0]]:'')+'. Nessuna modifica.';
      query.sources.forEach((k,i)=>display(k,results[i],n,query,d));
    }catch{
      if(live(n)){output.replaceChildren();note.textContent='Verifica non disponibile. Controlla l’accesso della Direzione e riprova.'}
    }finally{clearTimeout(timer);if(n===epoch)output.removeAttribute('aria-busy')}
  }
  ca('short').querySelectorAll('button').forEach(b=>b.onclick=()=>{field.value='';run(b.textContent,b)});
  ca('search').onsubmit=e=>{e.preventDefault();run(field.value.trim())};
  async function openChat(){

    if(!token || busy) return;
    if(!dialog.open) dialog.showModal();
    const conversation=sessionStorage.getItem(historyKey);
    setBusy(true);
    status.textContent='Apro la chat…';
    try {
      render((await request('resume',{conversation})).messages);
      setReview(JSON.parse(sessionStorage.getItem(reviewKey)||'null'));
      status.textContent='';
    }catch(error) {
      if(conversation && [400,403,410].includes(error.status)) {
        sessionStorage.removeItem(historyKey);
        setReview(null);
        render();
      }
      status.textContent=error.message;
    }finally {
      setBusy(false);
      if(dialog.open) input.focus();
    }
  }
  close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',resetStylePreview);

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const message=input.value.trim();
    if(!message || !token || busy) return;
    setReview(null);
    setBusy(true);
    status.textContent='Consulto il Calendario…';
    try {
      const result=await request('message',{message,conversation:sessionStorage.getItem(historyKey)});
      sessionStorage.setItem(historyKey,result.conversation);
      render(result.messages);
      setReview(result.review);
      form.reset();
      status.textContent='';
    }catch(error) {
      if([400,403,410].includes(error.status)) sessionStorage.removeItem(historyKey);
      status.textContent=error.message;
    }finally {
      setBusy(false);
      if(dialog.open) input.focus();
    }
  });

  confirm.addEventListener('click',async()=>{
    if(!review||!token||busy)return;
    if(review.kind==='theme'&&!previewActive)return;
    setBusy(true);
    status.textContent='Verifico e applico la modifica…';
    try {
      const origine=review.kind==='move'?{date:review.fromDate,time:review.fromTime}:null;
      const {receipt}=await request('confirm_action',{ticket:review.ticket});
      if(receipt.kind==='theme')theme={...theme,[receipt.target]:receipt.color};
      setReview(null);
      status.textContent=formats[receipt.kind].receipt(receipt,origine);
      if(receipt.kind!=='theme'&&typeof SupabaseSync!=='undefined')void SupabaseSync.pullAll().catch(()=>{});
    }catch(error) {
      if([400,401,403,410].includes(error.status))setReview(null);
      status.textContent=error.status?error.message:'Risposta interrotta. Riprova dallo stesso riepilogo prima di creare una nuova proposta.';
    }finally {setBusy(false);}
  });

  previewStyle.addEventListener('click',()=>{
    if(review?.kind!=='theme'||busy)return;
    previewActive=true;
    applyTheme({...theme,[review.target]:review.color});
    styleNumber.textContent={dates:'30',times:'16:00',counts:'12'}[review.target];
    styleNumber.style.color=review.color||'';
    styleSample.hidden=false;
    status.textContent='Anteprima attiva in questa pagina.';
    setBusy(false);
  });

  discard.addEventListener('click',()=>{
    setReview(null);
    status.textContent='Proposta scartata.';
    input.focus();
  });

  fresh.addEventListener('click',()=>{
    sessionStorage.removeItem(historyKey);
    setReview(null);
    render();
    status.textContent='';
    form.reset();
    input.focus();
  });
  return {enable:(accessToken,dataEnvironment)=>{
    if (typeof accessToken!=='string' || !accessToken) return;
    if(token!==accessToken)clear();
    token=accessToken;
    showEnvironment(dataEnvironment);
    button.hidden=false;
  }};
})();
