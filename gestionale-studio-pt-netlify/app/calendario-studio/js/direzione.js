/* Interazioni di presentazione. Lascia autorizzazioni e operazioni ai moduli proprietari. */
window.CalendarSurface=(()=>{
  let origin, last, serial=0;
  const overlay=()=>document.getElementById('modal-overlay');
  const box=()=>document.getElementById('modal-content');
  const controls='a[href],button,input:not([type=hidden]),textarea,select,summary,[tabindex="0"]';
  const visible=e=>e && e.isConnected && !e.disabled && e.getClientRects().length && !e.closest('[inert]');
  const active=()=>overlay()?.classList.contains('open');
  document.addEventListener('click',e=>{
    if(!active())last=e.target.closest(controls);
    queueMicrotask(()=>{last=null});
  },true);
  function remember(){
    if(!active()) origin=visible(last)?last:document.activeElement;
  }
  function enter(){
    const panel=box();
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-modal','true');
    panel.setAttribute('aria-label',panel.querySelector('h2,h3')?.textContent.trim()||'Dettaglio');
    panel.tabIndex=-1;
    for(const node of document.querySelectorAll('body>.topbar,body>.main-content')){
      if(!node.inert){node.inert=true;node.dataset.calendarInert='1'}
    }
    for(const close of panel.querySelectorAll('.modal-close:not([aria-label])')) close.setAttribute('aria-label','Chiudi');
    for(const label of panel.querySelectorAll('.form-group>label:not([for])')){
      const field=label.nextElementSibling;
      if(field?.matches('input:not([type=hidden]),textarea,select')){
        if(!field.id)field.id='campo-cal-'+(++serial);
        label.htmlFor=field.id;
      }
    }
    panel.querySelector('#apple-calendar-token')?.setAttribute('aria-label','Codice calendario privato');
    panel.parentElement.scrollTop=0;
    (panel.querySelector('.modal-close:not(:disabled)')||panel).focus({preventScroll:true});
  }
  function leave(){
    document.querySelectorAll('[data-calendar-inert]').forEach(node=>{node.inert=false;delete node.dataset.calendarInert});
    if(visible(origin))origin.focus({preventScroll:true});
    else if(origin)document.querySelector('.topbar-tab.active')?.focus({preventScroll:true});
    last=origin=null;
  }
  document.addEventListener('keydown',e=>{
    if((e.key==='Enter'||e.key===' ') && !e.defaultPrevented && e.target.matches?.('.cal-event[onclick],.appt-row[onclick],.week-event[onclick],.room-svc-tag[onclick],[data-day-appointment]')){
      e.preventDefault();if(!e.repeat)e.target.click();return;
    }
    if(e.defaultPrevented || document.querySelector('dialog[open]'))return;
    const d=active()?box():document.querySelector('.pt-hours-drawer');
    if(!d)return;
    if(e.key==='Escape'){
      const close=d.querySelector('.modal-close,.pt-hours-close,#review-close,#expected-back');
      if(visible(close)){e.preventDefault();close.click()}
      return;
    }
    if(e.key!=='Tab')return;
    const all=[...d.querySelectorAll(controls)].filter(visible);
    if(!all.length || !d.contains(e.target) || e.target===d || e.target===(e.shiftKey?all[0]:all.at(-1))){
      e.preventDefault();(all[e.shiftKey?all.length-1:0]||d).focus();
    }
  });
  return {remember,enter,leave};
})();
