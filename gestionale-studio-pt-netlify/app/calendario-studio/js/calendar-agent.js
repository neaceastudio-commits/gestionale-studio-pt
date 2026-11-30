'use strict';

window.CalendarAgent=(()=>{
  const path='/.netlify/functions/calendar-agent-readonly';
  const historyKey='neacea-calendar-agent-v1';
  const reviewKey='neacea-calendar-agent-review-v1';
  const button=document.getElementById('calendar-agent-button');
  const dialog=document.getElementById('calendar-agent-dialog');
  const close=document.getElementById('calendar-agent-close');
  const messages=document.getElementById('calendar-agent-messages');
  const form=document.getElementById('calendar-agent-form');
  const input=document.getElementById('calendar-agent-message');
  const status=document.getElementById('calendar-agent-status');
  const send=form.querySelector('button[type="submit"]');
  const fresh=document.getElementById('calendar-agent-new');
  const reviewPanel=document.getElementById('calendar-agent-review');
  const fields=document.getElementById('calendar-agent-review-fields');
  const confirm=document.getElementById('calendar-agent-confirm');
  const discard=document.getElementById('calendar-agent-discard');
  const euros=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'});
  const dateLabel=value=>value.split('-').reverse().join('/');
  let token='';
  let busy=false;
  let review=null;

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
    if(!response.ok) throw Object.assign(Error(result.error || 'Agente AI momentaneamente indisponibile.'),{status:response.status});
    return result;
  }

  function setBusy(value) {
    busy=send.disabled=fresh.disabled=confirm.disabled=discard.disabled=value;
  }

  function setReview(value) {
    review=value?.kind==='payment'?value:null;
    reviewPanel.hidden=!review;
    fields.replaceChildren();
    if(!review){sessionStorage.removeItem(reviewKey);return;}
    sessionStorage.setItem(reviewKey,JSON.stringify(review));
    for(const [label,value] of [['Cliente',review.client],['Importo',euros.format(review.amount)],
      ['Data',dateLabel(review.date)],['Metodo',review.method],['Registro',review.register],['Nota',review.note]]) {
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
    setBusy(true);
    status.textContent='Verifico e registro l’incasso…';
    try {
      const {receipt}=await request('confirm_action',{ticket:review.ticket});
      setReview(null);
      status.textContent=`Incasso registrato e verificato: ${euros.format(receipt.amount)} del ${dateLabel(receipt.date)}. Saldo ${euros.format(receipt.balance)}.`;
      if(typeof SupabaseSync!=='undefined')void SupabaseSync.pullAll().catch(()=>{});
    }catch(error) {
      if([400,401,403,410].includes(error.status))setReview(null);
      status.textContent=error.status?error.message:'Risposta interrotta. Riprova dallo stesso riepilogo prima di creare un nuovo incasso.';
    }finally {setBusy(false);}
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
  return {enable:accessToken=>{
    if (typeof accessToken!=='string' || !accessToken) return;
    token=accessToken;
    button.hidden=false;
  }};
})();
