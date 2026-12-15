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

  button.addEventListener('click',async()=>{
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
  });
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
    token=accessToken;
    showEnvironment(dataEnvironment);
    button.hidden=false;
  }};
})();
