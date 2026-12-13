/* Verified server identity and read-only activity viewer. No free actor fields. */
window.CalendarAudit = (() => {
  const endpoint='/.netlify/functions/calendar-activity';
  const key='neacea-calendar-audit-session';let actor=null;
  let accessToken=new URLSearchParams(location.search).get('access') || sessionStorage.getItem(key) || '';
  const token=()=>accessToken;
  const revision='20261128-atomic-pt-transfer-v1';
  const readOperations=new Set(['session','list','client_shares','studio_agenda','fixed_schedule_variations']);
  let reloadRequired=false,updateCheck=null;
  const reloadError=()=>({error:'Il Calendario è stato aggiornato. Ricarica la pagina prima di salvare: nessuna modifica è stata applicata.',status:409,code:'CALENDAR_RELOAD_REQUIRED'});
  function requireReload(){
    reloadRequired=true;
    if(document.getElementById('calendar-update-notice'))return;
    const notice=document.createElement('div');notice.id='calendar-update-notice';notice.setAttribute('role','alert');
    notice.style.cssText='position:fixed;bottom:16px;left:16px;right:16px;z-index:10050;padding:16px;background:#fff8dc;color:#182b40;border:2px solid #af7d00;border-radius:12px;box-shadow:0 4px 20px #0003';
    const text=document.createElement('p');text.textContent='È disponibile un aggiornamento del Calendario. I salvataggi sono sospesi per evitare errori. Ciò che stai compilando resta qui: copia le modifiche prima di ricaricare.';
    const button=document.createElement('button');button.type='button';button.className='btn-primary';button.textContent='Ricarica il Calendario';button.onclick=()=>location.reload();
    notice.append(text,button);document.body.append(notice);
  }
  async function call(operation,payload={},filters={}) {
    if(!readOperations.has(operation) && (reloadRequired || typeof SupabaseSync==='undefined' || SupabaseSync.clientWriteRevision!==revision)){
      requireReload();return reloadError();
    }
    try {
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accessToken:token(),calendarRevision:revision,operation,payload,filters})});
      const data=await r.json();
      if(data.code==='CALENDAR_RELOAD_REQUIRED' || (operation==='session' && data.calendarRevision && data.calendarRevision!==revision))requireReload();
      return r.ok?data:{error:data.error||'Operazione rifiutata',status:r.status,code:data.code};
    } catch {return {error:'Connessione non disponibile: salvataggio non confermato'}}
  }
  async function checkUpdate(){
    if(!token() || reloadRequired || document.hidden)return;
    if(!updateCheck)updateCheck=call('session').finally(()=>{updateCheck=null});
    return updateCheck;
  }
  window.addEventListener('focus',checkUpdate);
  document.addEventListener('visibilitychange',checkUpdate);
  async function dispatchWrite(table,{method,query,body}) {
    const id=new URLSearchParams(query).get('id')?.replace(/^eq\./,'');
    if(table==='rpc/calendar_save_appointment')return call('save',{appointment:body.p_appointment,expected:body.p_expected});
    if(table==='appointments') {
      if(method==='DELETE')return call('delete',{id});
      // Each existing caller sends a single appointment; never silently split a batch.
      if(Array.isArray(body))return {error:'Usa la pianificazione pacchetto per i salvataggi multipli'};
      return call('save',{appointment:body});
    }
    if(table==='operator_availability')return call('availability',{rows:body});
    if(['clients','operators'].includes(table))return call(table==='clients'?'client':'operator',{rows:(Array.isArray(body)?body:[body]).map(r=>({...r,id:r?.id||id})),method});
    return {error:'Scrittura non supportata dal registro'};
  }
  async function write(table,options) {
    if(!token()){login();return {error:'Accedi con il codice del Portale PT prima di salvare'};}
    const result=await dispatchWrite(table,options);
    if(result?.status===401){actor=null;accessToken='';sessionStorage.removeItem(key);login();}
    if(result?.error){
      try { if(result.code!=='CALENDAR_RELOAD_REQUIRED'){await SupabaseSync.pullAll(); Calendar.render();} } catch (_) { /* Never claim a failed write succeeded. */ }
      UI.showToast(result.error, 'error');
    }
    return result;
  }
  const labels={expected_renewal_create:"Preparato rinnovo previsto",expected_renewal_edit:"Modificata proposta rinnovo",expected_renewal_confirm:"Confermato rinnovo",expected_renewal_decline:"Rinnovo non confermato",expected_renewal_activate:"Attivato pacchetto rinnovato",pt_sessions_corrected:'Corretta seduta PT e conteggio ore',client_sharing_changed:'Modificata condivisione cliente',training_session_saved:'Registrati carichi e ripetizioni',appointment_created:'Creata seduta',package_appointment_created:'Creata seduta da pacchetto',appointment_moved:'Spostata seduta',operator_changed:'Cambiato PT',service_changed:'Cambiato servizio',marked_done:'Segnata Fatto',done_reverted:'Ripristinata seduta Fatto',appointment_cancelled:'Annullata seduta',marked_noshow:'No-show',appointment_deleted:'Eliminata seduta',appointment_updated:'Aggiornata seduta',status_changed:'Cambiato stato',appointment_noop:'Nessuna modifica',availability_changed:'Disponibilità PT',availability_noop:'Disponibilità invariata',client_details_changed:'Aggiornati dati cliente',trainer_assignment_changed:'Assegnazione PT',client_package_changed:'Aggiornato pacchetto cliente',operator_profile_changed:'Aggiornato operatore'};
  function element(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e}
  function dateInput(value){const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
  function open(){
    if(actor?.role!=='owner')return;
    CalendarAuditView.open({call,labels,state:State,ui:UI});
  }
  function login(){
    UI.openModal('<div class="modal-header"><h3>Accedi al Calendario</h3><button class="modal-close" onclick="UI.closeModal()">×</button></div><form id="calendar-audit-login" class="modal-body"><p>Usa email e codice del Portale PT. La sessione viene verificata prima di abilitare i salvataggi.</p><label>Email <input name="email" type="email" autocomplete="username" required></label><label>Codice Portale PT <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><button type="submit" class="btn-primary">Accedi</button><p role="status" id="calendar-audit-login-status"></p></form>');
    const form=document.getElementById('calendar-audit-login');
    form.onsubmit=async e=>{
      e.preventDefault();const status=document.getElementById('calendar-audit-login-status'),button=form.querySelector('button[type="submit"]');button.disabled=true;status.textContent='Verifica in corso…';
      try{
        const r=await fetch('https://neacea-portale-personal-trainer.netlify.app/.netlify/functions/pt-access-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify',email:form.elements.email.value.trim(),code:form.elements.code.value.trim()})});
        const data=await r.json();if(!r.ok||!data.success||!data.token)throw Error(data.error||'Codice non valido');
        accessToken=data.token;const verified=await call('session');if(verified.error)throw Error(verified.error);
        if(!verified.success || !verified.actor?.id || !['owner','pt'].includes(verified.actor.role) || verified.actor.id!==data.operatorId || verified.actor.role!==data.accessLevel)throw Error('Profilo non confermato dal Calendario.');
        actor=verified.actor;sessionStorage.setItem(key,accessToken);sessionStorage.setItem('neacea-private-read-session',accessToken);
        const url=new URL(location.href);url.searchParams.delete('access');
        for(const name of ['pt','mode','op','operator','operator_id','email','ptEmail'])url.searchParams.delete(name);
        if(actor.role==='pt'){url.searchParams.set('pt','1');url.searchParams.set('mode','pt');}else url.searchParams.set('mode','admin');
        location.assign(url.toString());
      }catch(error){accessToken='';actor=null;sessionStorage.removeItem(key);sessionStorage.removeItem('neacea-private-read-session');status.textContent=error.message||'Accesso non disponibile';button.disabled=false;}
    };
  }
  async function init(){
    if(window.NeaceaStudioSession?.requested){
      const session=await window.NeaceaStudioSession.ready;
      if(session)accessToken=session.token;
    }
    const result=await call('session');if(result.error){
      const button=element('button','Accedi al Calendario');button.className='topbar-btn';button.id='calendar-audit-login-button';button.onclick=login;(document.querySelector('.topbar-right')||document.body).append(button);return;
    }actor=result.actor;sessionStorage.setItem(key,token());
    if (typeof Calendar !== 'undefined') {
      Calendar.refreshDashboardGreeting?.();
      Calendar.refreshFixedSchedule?.();
    }
    if (actor.role==='owner' && actor.id==='staff_1') window.CalendarAgent?.enable(token());
    setInterval(checkUpdate,60000);
    if(actor.role==='owner'){document.getElementById('expected-renewals-button')?.removeAttribute('hidden');const b=element('button','Registro attività');b.className='btn';b.id='calendar-audit-button';b.onclick=open;(document.querySelector('.topbar-right')||document.body).append(b)}
  }
  document.addEventListener('DOMContentLoaded',init);
  async function appleLink(operation,id){
    if(actor?.role!=='owner'||actor.id!=='staff_1')throw Error('Collegamento riservato alla Direzione');
    const r=await fetch('/.netlify/functions/apple-caldav-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accessToken:token(),operation,id})});
    const data=await r.json();if(!r.ok)throw Error(data.error||'Collegamento non confermato');return data;
  }
  async function openClientSharing(clientId) {
    if(actor?.role!=='owner'||actor.id!=='staff_1')return;
    UI.openModal('<div class="modal-header"><h3>Condividi cliente con PT</h3><button class="modal-close" onclick="UI.closeModal()">×</button></div><div class="modal-body"><p>Abilita i PT che possono seguire questo cliente. Ogni PT compila carichi, ripetizioni e note soltanto delle sedute assegnate a lui. Il programma resta gestito dal PT referente; lo storico riepilogativo è riservato a te.</p><div id="client-share-list" aria-live="polite">Caricamento…</div></div>');
    const host=document.getElementById('client-share-list');
    const result=await call('client_shares',{clientId});
    if(!host.isConnected)return;
    host.replaceChildren();
    if(result.error){host.textContent='Condivisione non disponibile: '+result.error;return;}
    for(const operator of result.operators){
      const row=element('div');row.className='form-group';
      const name=element('strong',operator.name);row.append(name,document.createTextNode(' '));
      if(operator.id===result.referent){row.append(element('span','PT referente · già abilitato'));host.append(row);continue;}
      let active=result.shares.some(s=>s.operator_id===operator.id&&s.active);
      const button=element('button');button.className='btn';button.type='button';
      const label=()=>{button.textContent=active?'Revoca condivisione':'Abilita condivisione';button.setAttribute('aria-label',button.textContent+' con '+operator.name)};label();
      const status=element('span');status.setAttribute('role','status');
      button.onclick=async()=>{
        button.disabled=true;status.textContent=' Salvataggio…';
        const saved=await call('set_client_share',{clientId,operatorId:operator.id,active:!active});
        if(saved.error)status.textContent=' '+saved.error;
        else {active=!active;label();status.textContent=active?' Condivisione attiva.':' Condivisione revocata.';}
        button.disabled=false;
      };
      row.append(button,status);host.append(row);
    }
  }
  async function clientFinance(payload) {
    if(actor?.role!=='owner')return {error:'Pagamenti riservati alla Direzione'};
    try {
      const r=await fetch('/.netlify/functions/calendar-client-finance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,calendarRevision:revision,accessToken:token()})});
      const data=await r.json();if(data.code==='CALENDAR_RELOAD_REQUIRED')requireReload();return r.ok?data:{error:data.error||'Operazione economica non confermata'};
    }catch{return {error:'Connessione interrotta: aggiorna il riscontro prima di riprovare l’incasso'}}
  }
  return {write,open,login,call,clientFinance,appleLink,openClientSharing,verifiedOperatorId:()=>actor?.id,
    fixedScheduleOperatorId:()=>['owner','pt'].includes(actor?.role)?actor.id:null,
    canShareClients:()=>actor?.role==='owner'&&actor.id==='staff_1',canLinkApple:()=>actor?.role==='owner'&&actor.id==='staff_1'};
})();
