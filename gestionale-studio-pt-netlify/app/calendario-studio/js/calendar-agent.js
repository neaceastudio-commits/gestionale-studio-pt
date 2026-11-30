'use strict';

window.CalendarAgent=(()=>{
  const path='/.netlify/functions/calendar-agent-readonly';
  const historyKey='neacea-calendar-agent-v1';
  const button=document.getElementById('calendar-agent-button');
  const dialog=document.getElementById('calendar-agent-dialog');
  const close=document.getElementById('calendar-agent-close');
  const messages=document.getElementById('calendar-agent-messages');
  const form=document.getElementById('calendar-agent-form');
  const input=document.getElementById('calendar-agent-message');
  const status=document.getElementById('calendar-agent-status');
  const send=form.querySelector('button[type="submit"]');
  const fresh=document.getElementById('calendar-agent-new');
  let token='';
  let busy=false;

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
    busy=send.disabled=fresh.disabled=value;
  }

  button.addEventListener('click',async()=>{
    if(!token || busy) return;
    if(!dialog.open) dialog.showModal();
    const conversation=sessionStorage.getItem(historyKey);
    setBusy(true);
    status.textContent='Apro la chat…';
    try {
      render((await request('resume',{conversation})).messages);
      status.textContent='';
    }catch(error) {
      if(conversation && [400,403,410].includes(error.status)) {
        sessionStorage.removeItem(historyKey);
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
    setBusy(true);
    status.textContent='Consulto il Calendario…';
    try {
      const result=await request('message',{message,conversation:sessionStorage.getItem(historyKey)});
      sessionStorage.setItem(historyKey,result.conversation);
      render(result.messages);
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

  fresh.addEventListener('click',()=>{
    sessionStorage.removeItem(historyKey);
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
