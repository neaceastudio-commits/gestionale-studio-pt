// =============================================
// NEACEA — app.js  v3.0
// Controller principale: modali, UI, sync Sheets
// =============================================

// ── UI HELPERS ────────────────────────────────────────────

const UI = {
  openModal(html) {
    window.CalendarSurface?.remember();
    document.getElementById('modal-content').innerHTML = html;
    document.getElementById('modal-overlay').classList.add('open');
    document.body.style.overflow = 'hidden';
    window.CalendarSurface?.enter();
  },
  closeModal() {
    document.getElementById('modal-overlay').classList.remove('open');
    document.body.style.overflow = '';
    window.CalendarSurface?.leave();
  },
  showToast(msg, type = 'info') {
    const t = document.createElement('div');
    t.className = `toast toast-${type}`;
    t.setAttribute('role',type==='error'?'alert':'status');
    t.textContent = msg;
    document.getElementById('toast-area').appendChild(t);
    setTimeout(() => t.classList.add('visible'), 10);
    setTimeout(() => { t.classList.remove('visible'); setTimeout(() => t.remove(), 300); }, 3200);
  },
};

// ── APP CONTROLLER ────────────────────────────────────────

const App = {
  portalPt: {
    enabled: false,
    authorized: false,
    operator: null,
    opParam: '',
    emailParam: '',
    accessParam: ''
  },

  _normKey(value) {
    return String(value || '').trim().toLowerCase();
  },

  _operatorLabel(operator) {
    return [operator?.nome, operator?.cognome].filter(Boolean).join(' ').trim() || operator?.email || operator?.id || '';
  },

  _operatorKeys(operator) {
    return [
      operator?.id,
      operator?.operator_id,
      operator?.email,
      App._operatorLabel(operator)
    ].map(App._normKey).filter(Boolean);
  },

  _clientTrainerKeys(client) {
    return [
      client?.ptAssegnato,
      client?.pt_assegnato,
      client?.trainer_id,
      client?.operatorId,
      client?.operator_id
    ].map(App._normKey).filter(Boolean);
  },

  _resolvePortalOperator(params = new URLSearchParams(window.location.search)) {
    const opParam = params.get('op') || params.get('operator') || params.get('operator_id') || '';
    const emailParam = params.get('email') || params.get('ptEmail') || '';
    const wanted = [opParam, emailParam].map(App._normKey).filter(Boolean);
    const operator = State.getOperators().find(op => {
      const keys = App._operatorKeys(op);
      return wanted.some(value => keys.includes(value));
    }) || null;
    return { operator, opParam, emailParam, accessParam: params.get('access') || window.sessionStorage?.getItem('neacea-calendar-audit-session') || '' };
  },

  async _initPortalPtMode() {
    const params = new URLSearchParams(window.location.search);
    const shouldEnable = params.get('pt') === '1' || params.get('mode') === 'pt';
    if (!shouldEnable) return true;

    const resolved = App._resolvePortalOperator(params);
    App.portalPt = { enabled: true, authorized: false, ...resolved };
    try {
      const response = await fetch('https://neacea-portale-personal-trainer.netlify.app/.netlify/functions/pt-access-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_token', token: resolved.accessParam }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Sessione PT non valida');
      const authorizedOperator = State.getOperators().find(op =>
        App._operatorKeys(op).includes(App._normKey(result.operatorId)) &&
        (!result.email || App._operatorKeys(op).includes(App._normKey(result.email)))
      ) || null;
      if (!authorizedOperator) throw new Error('Profilo PT non trovato');

      App.portalPt = {
        enabled: true,
        authorized: true,
        operator: authorizedOperator,
        opParam: result.operatorId,
        emailParam: result.email,
        accessParam: resolved.accessParam,
      };
    } catch (error) {
      console.warn('[PT access]', error);
      UI.showToast('Accesso calendario PT non valido o scaduto: rientra dal Portale PT', 'error');
    }
    App._applyPortalPtNavigation();
    App._renderPortalPtBadge();
    return App.portalPt.authorized;
  },

  _applyPortalPtNavigation() {
    if (!App.isPortalPtMode()) return;
    document.querySelectorAll('[data-view="availability"], [data-view="operators"]').forEach(button => {
      button.hidden = true;
    });
  },

  _renderPortalPtBadge() {
    const topbarRight = document.querySelector('.topbar-right');
    if (!topbarRight || document.getElementById('portal-pt-badge')) return;
    const label = App.portalPt.authorized
      ? (App._operatorLabel(App.portalPt.operator) || App.portalPt.emailParam || 'PT')
      : 'Accesso PT scaduto';
    const badge = document.createElement('span');
    badge.id = 'portal-pt-badge';
    badge.className = 'topbar-btn';
    badge.style.cursor = 'default';
    badge.style.background = 'rgba(255,255,255,.12)';
    badge.style.borderColor = 'rgba(255,255,255,.18)';
    badge.textContent = `PT: ${label}`;
    topbarRight.prepend(badge);
  },

  isPortalPtMode() {
    return !!App.portalPt.enabled;
  },

  currentPortalOperator() {
    return App.portalPt.operator || null;
  },

  portalOperatorId() {
    if (!App.portalPt.authorized) return '';
    return App.currentPortalOperator()?.id || '';
  },

  canEditClient(clientOrId) {
    if (!App.isPortalPtMode()) return true;
    if (!App.portalPt.authorized) return false;
    const client = typeof clientOrId === 'string'
      ? State.getClients().find(c => c.id === clientOrId)
      : clientOrId;
    if (!client) return false;
    const operatorKeys = App._operatorKeys(App.portalPt.operator);
    const trainerKeys = App._clientTrainerKeys(client);
    return operatorKeys.some(key => trainerKeys.includes(key));
  },

  canEditAppointment(appt) {
    if (!App.isPortalPtMode()) return true;
    if (!App.portalPt.authorized || !appt) return false;
    const clientIds = Array.isArray(appt.clientIds) ? appt.clientIds : [];
    const isOwnAppointment = App._operatorKeys(App.portalPt.operator).includes(App._normKey(appt.operatorId));
    if (!isOwnAppointment || !clientIds.length) return false;
    // Existing sessions belong to their session PT, independently of the client's referent.
    // A PT cannot take over another PT's session or add an unrelated participant.
    const before = appt.id ? State.getAppointments().find(a => a.id === appt.id) : null;
    if (appt.id && (!before || !App._operatorKeys(App.portalPt.operator).includes(App._normKey(before.operatorId)))) return false;
    return clientIds.every(id => before?.clientIds?.includes(id) || App.canEditClient(id));
  },

  canViewAppointment(appt) {
    if (!App.isPortalPtMode()) return true;
    if (!App.portalPt.authorized || !appt) return false;
    // The personal agenda follows the session's assigned PT. A client's referent
    // must not see a colleague's session as work they are expected to perform.
    return App._operatorKeys(App.portalPt.operator).includes(App._normKey(appt.operatorId));
  },

  visibleClients(clients = State.getClients()) {
    return App.isPortalPtMode() ? clients.filter(client => App.canEditClient(client)) : clients;
  },

  guardPortalEdit(kind, item) {
    if (kind === 'client' && App.canEditClient(item)) return true;
    if (kind === 'appointment' && App.canEditAppointment(item)) return true;
    UI.showToast('Modalità PT: puoi modificare solo clienti e appuntamenti assegnati al tuo profilo', 'error');
    return false;
  },

  canManageStudioData() {
    return !App.isPortalPtMode();
  },

  canManagePackage(clientOrId) {
    if (!App.isPortalPtMode()) return true;
    return App.canEditClient(clientOrId);
  },

  guardPackageManagement(clientOrId) {
    if (App.canManagePackage(clientOrId)) return true;
    UI.showToast('Modalità PT: puoi gestire i pacchetti solo dei tuoi clienti assegnati', 'error');
    return false;
  },

  guardStudioManagement() {
    if (App.canManageStudioData()) return true;
    UI.showToast('Modalità PT: anagrafica, pagamenti, cambio PT e archiviazione restano alla Direzione', 'error');
    return false;
  },

  // ── APERTURA MODALI ──────────────────────────────────

  openNewAppointment(dateStr = null, clientId = null, startTime = null, serviceId = null) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App.openNewAppointment(dateStr, clientId, startTime, serviceId));
    if (App.isPortalPtMode() && clientId && !App.canEditClient(clientId)) {
      UI.showToast('Modalità PT: puoi creare appuntamenti solo per i tuoi clienti assegnati', 'error');
      return;
    }
    App._renderAppointmentModal(null, dateStr || Calendar.getCurrentDateStr(), clientId ? [clientId] : [], startTime || '09:00', serviceId || 'pt11');
  },
  openDetail(apptId) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App.openDetail(apptId));
    const rawAppt = State.getAppointments().find(a => a.id === apptId);
    if (App.isPortalPtMode() && !App.canViewAppointment(rawAppt)) {
      UI.showToast('Questo appuntamento non è collegato al tuo profilo PT', 'error');
      return;
    }
    const appt = Services.getVisibleAppointment(rawAppt);
    if (appt) App._renderDetailModal(appt);
  },

  // ── MODAL APPUNTAMENTO ───────────────────────────────

  _renderAppointmentModal(apptId, defaultDate, preselectedClientIds = [], defaultStartTime = '09:00', defaultServiceId = 'pt11') {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App._renderAppointmentModal(apptId, defaultDate, preselectedClientIds, defaultStartTime, defaultServiceId));
    const appt   = apptId ? State.getAppointments().find(a => a.id === apptId) : null;
    const isEdit = !!appt;
    if (isEdit && !App.guardPortalEdit('appointment', appt)) {
      const visibleAppt = Services.getVisibleAppointment(appt);
      if (visibleAppt) App._renderDetailModal(visibleAppt);
      return;
    }
    const curSvcId = appt?.serviceId || defaultServiceId || 'pt11';
    const svc = Services.getService(curSvcId);

    // Servizi dropdown
    const svcsHtml = Object.values(CONFIG.SERVICES)
      .filter(s => !App.isPortalPtMode() || !s.isBlock)
      .map(s =>
      `<option value="${s.id}" ${curSvcId===s.id?'selected':''}>${s.label}${s.isBlock?' 🚫':''}</option>`
    ).join('');

    // Status dropdown
    const statusHtml = PTSessionModel.statusOptions(appt||{serviceId:curSvcId},CONFIG.STATUS).map(({value,label}) =>
      `<option value="${value}" ${PTSessionModel.statusValue(appt)===value?'selected':''}>${label}</option>`
    ).join('');

    // Durata: select per circuit, readonly per altri
    const durationOptions = window.CalendarFlex?.enabled ? CalendarFlex.durations : svc?.durationOptions;
    const durField = durationOptions?.length
      ? `<select id="appt-duration" class="form-input" onchange="App._onSlotChange()">
           ${durationOptions.map(v=>`<option value="${v}" ${(appt?.durationMin||svc.durationMin)===v?'selected':''}>${v} min</option>`).join('')}
         </select>`
      : `<input type="number" id="appt-duration" class="form-input" value="${appt?.durationMin||svc?.durationMin||60}"
               readonly style="background:var(--bg);color:var(--text3);cursor:not-allowed">`;

    const isBlock = svc?.isBlock;

    const html = `
      <div class="modal-header">
        <div>
          <h3>${isEdit?'Modifica Appuntamento':'Nuovo Appuntamento'}</h3>
          ${isEdit?`<p class="modal-subtitle">${appt.date} · ${appt.startTime}</p>`:''}
        </div>
        <div class="calendar-help-actions"><button class="neacea-help-trigger" type="button" data-neacea-help="appointment" aria-haspopup="dialog"><span aria-hidden="true">?</span> Aiuto</button><button class="modal-close" onclick="UI.closeModal()">✕</button></div>
      </div>
      <div class="modal-body">
        <input type="hidden" id="appt-id" value="${apptId || ''}">

        <div class="form-row">
          <div class="form-group">
            <label for="appt-service">Servizio *</label>
            <select id="appt-service" class="form-input" onchange="App._onServiceChange()">
              ${svcsHtml}
            </select>
          </div>
          <div class="form-group">
            <label for="appt-status">Stato</label>
            <select id="appt-status" class="form-input" ${App.isPortalPtMode() ? 'disabled' : ''}>${statusHtml}</select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="appt-date">Data *</label>
            <input type="date" id="appt-date" class="form-input" value="${appt?.date||defaultDate||''}" onchange="App._onSlotChange()">
          </div>
          <div class="form-group">
            <label for="appt-time">Ora *</label>
            <input type="time" id="appt-time" class="form-input" value="${appt?.startTime||defaultStartTime||'09:00'}" step="900" onchange="App._onSlotChange()">
          </div>
          <div class="form-group" id="duration-group">
            <label for="appt-duration">Durata</label>
            ${durField}
          </div>
        </div>

        <!-- Clienti: ricostruito da _buildClientsSection -->
        <div id="clients-section">
          ${isBlock ? '' : App._buildClientsSection(curSvcId, appt?.clientIds || preselectedClientIds, appt)}
        </div>

        <!-- Operatore: ricostruito da _buildOperatorSection -->
        <div id="operator-section">
          ${App._buildOperatorSection(curSvcId, appt?.operatorId||null, appt?.date||defaultDate, appt?.startTime||defaultStartTime||'09:00', appt?.durationMin||svc?.durationMin||60, apptId || null)}
        </div>

        <div id="slot-validation" class="slot-validation" style="margin-bottom:8px"></div>

        <div class="form-group">
          <label for="appt-notes">Note</label>
          <label><input id="appt-provisional" type="checkbox" ${PTSessionModel.provisional(appt)?'checked':''}> Orario provvisorio — da concordare con il cliente</label>
          <div class="form-hint">Non entra nelle ore prenotate o maturate. Conferma l’orario effettivo prima di registrare la seduta.</div>
          <textarea id="appt-notes" class="form-input" rows="2">${App._escapeHtml(PTSessionModel.strip(appt?.notes))}</textarea>
        </div>

        <p id="appointment-save-error" role="alert" class="val-error" hidden></p>
      </div>
      <div class="modal-footer">
        <button class="btn-ghost" onclick="UI.closeModal()">Annulla</button>
        <button id="appointment-save-button" class="btn-primary" onclick="App._saveAppointment('${apptId||''}')">
          ${isEdit?'Salva modifiche':'Crea appuntamento'}
        </button>
      </div>
    `;

    UI.openModal(html);
    // Trigger validazione iniziale
    App._onSlotChange();
  },

  // ── SEZIONE CLIENTI ──────────────────────────────────
  _buildClientsSection(serviceId, selectedIds, existingAppointment = null) {
    const svc = Services.getService(serviceId);
    if (!svc || svc.isBlock) return '';
    const original = existingAppointment || State.getAppointments().find(a => a.id === document.getElementById('appt-id')?.value);
    const sessionClientIds = original && App.canEditAppointment(original) ? original.clientIds || [] : [];
    const compatible = Services.getCompatibleClients(serviceId)
      .filter(client => !App.isPortalPtMode() || App.canEditClient(client) || sessionClientIds.includes(client.id));
    const compCount  = compatible.filter(c => c.compatible).length;
    const isMulti    = svc.maxClients > 1;

    const options = compatible.map(c => {
      const pkgStr = c._pkgs?.join(', ') || c.packageType || '—';
      const icon   = c.compatible ? '' : ' ⚠';
      return `<option value="${c.id}"
        ${selectedIds.includes(c.id)?'selected':''}
        style="color:${c.compatible?'inherit':'var(--text3)'}"
        title="Pacchetti: ${pkgStr}">
        ${c.nome} ${c.cognome}${icon} — ${pkgStr}
      </option>`;
    }).join('');

    const pair = svc.id === 'pt12';
    const pairSelect = index => `<label>Cliente ${index + 1}<select id="appt-pair-${index}" class="form-input" onchange="App._onPairSelectionChange()"><option value="">— scegli cliente —</option>${compatible.map(c => `<option value="${c.id}" ${selectedIds[index] === c.id ? 'selected' : ''}>${App._escapeHtml(c.nome)} ${App._escapeHtml(c.cognome)}${c.compatible ? '' : ' ⚠ pacchetto non compatibile'}</option>`).join('')}</select></label>`;
    const hint = pair ? 'Una sola seduta, due partecipanti. Ogni cliente mantiene il proprio pacchetto e residuo.' : svc.isGroup
      ? `Circuit: seleziona fino a ${svc.maxClients} partecipanti (Ctrl+click)`
      : compCount > 0
        ? `${compCount} clienti con pacchetto compatibile mostrati per primi`
        : 'Nessun cliente con pacchetto compatibile — tutti mostrati';

    return `
      <div class="form-group">
        <label for="appt-${pair?'pair-0':'clients'}">Cliente${isMulti?'/i':''} *
          ${compCount>0?`<span class="compat-badge">${compCount} compatibili</span>`:''}
        </label>
        ${pair ? `<div class="form-row">${pairSelect(0)}${pairSelect(1)}</div>` : ''}
        <select id="appt-clients" class="form-input" ${pair ? 'hidden style="display:none"' : ''}
                size="${Math.min(5, compatible.length+1)}"
                ${isMulti?'multiple':''}
                onchange="App._onClientSelectionChange()">
          ${options}
        </select>
        <div class="form-hint">${hint}</div>
        <div id="appt-package-preview" class="appt-package-preview">
          ${App._clientPackagePreview(selectedIds)}
        </div>
      </div>`;
  },

  _clientPackagePreview(clientIds = []) {
    if (!clientIds.length) return '<div class="package-mini-empty">Seleziona un cliente per vedere il quadro pacchetto.</div>';
    return clientIds.map(id => {
      const c = Services.getClient(id);
      if (!c) return '';
      const metrics = Services.getClientSessionMetrics(c);
      const pkgs = Array.isArray(c.packageTypes) ? c.packageTypes : (c.packageType ? [c.packageType] : []);
      const days = Array.isArray(c.giorniSettimana) ? c.giorniSettimana : [];
      const totalLabel = metrics.total || 'da impostare';
      const remainingLabel = metrics.total ? metrics.remaining : '—';
      return `
        <div class="package-mini-card">
          <div>
            <strong>${c.nome} ${c.cognome}</strong>
            <span>${pkgs.join(', ') || 'Nessun pacchetto'} · ${days.join(', ') || 'giorni non impostati'}</span>
          </div>
          <div class="package-mini-stats">
            <span>${metrics.completed}/${totalLabel} fatte</span>
            <span>${remainingLabel} residue</span>
            <span>${metrics.scheduled} programmate</span>
            <span>${metrics.toSchedule} da pianificare</span>
          </div>
        </div>`;
    }).join('');
  },

  _onPairSelectionChange() {
    const a = document.getElementById('appt-pair-0'), b = document.getElementById('appt-pair-1');
    if (!a || !b) return;
    if (a.value && a.value === b.value) { b.value = ''; UI.showToast('Scegli due clienti diversi', 'error'); }
    for (const option of document.getElementById('appt-clients').options) option.selected = [a.value, b.value].includes(option.value);
    App._onClientSelectionChange();
  },

  _onClientSelectionChange() {
    const selected = [...(document.getElementById('appt-clients')?.selectedOptions || [])].map(el => el.value);
    const target = document.getElementById('appt-package-preview');
    if (target) target.innerHTML = App._clientPackagePreview(selected);
    App._onSlotChange();
  },

  // ── SEZIONE OPERATORE ─────────────────────────────────
  _buildOperatorSection(serviceId, selectedOpId, date, startTime, durationMin, excludeAppointmentId = null) {
    const svc = Services.getService(serviceId);
    const bufferMin = svc?.bufferMin || 0;
    const excludeId = excludeAppointmentId || document.getElementById('appt-id')?.value || null;
    const portalOperator = App.currentPortalOperator();
    if (portalOperator?.id) selectedOpId = portalOperator.id;
    const ops = Services.getAvailableOperatorsForSlot(serviceId, date, startTime, durationMin, bufferMin, excludeId)
      .filter(op => !App.isPortalPtMode() || !portalOperator || App._operatorKeys(op).some(key => App._operatorKeys(portalOperator).includes(key)));

    // Se selectedOpId non valido, prova auto-assign
    if (!selectedOpId && date && startTime) {
      selectedOpId = Services.autoAssignOperator(serviceId, date, startTime, durationMin, bufferMin, excludeId) || '';
    }

    const opsHtml = `<option value="">— nessuno / scegli —</option>` + ops.map(op => {
      let icon = '';
      if (!op.hasRole)    icon = ' 🚫 ruolo mancante';
      else if (op.secondIndividual) icon = ' · 2ª individuale possibile';
      else if (!op.available) icon = ` ⚠ occupato ${[...new Set(op.conflicts.map(c=>c.startTime))].join(', ')}`;
      else                icon = ' ✓';
      return `<option value="${op.id}"
        ${op.id===selectedOpId?'selected':''}
        ${!op.available||!op.hasRole?'style="color:var(--text3)"':''}
        title="${op.hasRole?(op.available?'Disponibile':'Occupato in questo slot'):'Ruolo non compatibile'}">
        ${op.nome} ${op.cognome}${icon}
      </option>`;
    }).join('');

    const available = ops.filter(o => o.available && o.hasRole);
    const warning = available.length === 0
      ? `<div class="form-warning">⚠ Nessun operatore disponibile con il ruolo richiesto per questo slot</div>`
      : '';

    return `
      <div class="form-group">
        <label for="appt-operator">Operatore</label>
        <select id="appt-operator" class="form-input" onchange="App._onSlotChange()">
          ${opsHtml}
        </select>
        ${warning}
      </div>`;
  },

  // ── CAMBIO SERVIZIO ──────────────────────────────────
  _onServiceChange() {
    const svcId = document.getElementById('appt-service')?.value;
    const svc   = Services.getService(svcId);
    if (!svc) return;

    const statusControl=document.getElementById('appt-status');
    if(statusControl){
      const previous=statusControl.value;
      const selected=previous==='noshow_charged'&&svcId==='pt12'?'noshow':previous;
      const options=PTSessionModel.statusOptions({serviceId:svcId,status:selected==='noshow'?'prenotato':selected},CONFIG.STATUS);
      statusControl.innerHTML=options.map(o=>`<option value="${o.value}" ${o.value===selected?'selected':''}>${o.label}</option>`).join('');
    }

    // Aggiorna durata
    const group = document.getElementById('duration-group');
    if (group) {
      const durationOptions = window.CalendarFlex?.enabled ? CalendarFlex.durations : svc.durationOptions;
      if (durationOptions?.length) {
        const opts = durationOptions.map(v=>`<option value="${v}">${v} min</option>`).join('');
        group.innerHTML = `<label for="appt-duration">Durata</label><select id="appt-duration" class="form-input" onchange="App._onSlotChange()">${opts}</select>`;
      } else {
        group.innerHTML = `<label for="appt-duration">Durata</label>
          <input type="number" id="appt-duration" class="form-input" value="${svc.durationMin}"
                 readonly style="background:var(--bg);color:var(--text3);cursor:not-allowed">`;
      }
    }

    // Aggiorna clienti
    const cs = document.getElementById('clients-section');
    if (cs) cs.innerHTML = svc.isBlock ? '' : App._buildClientsSection(svcId, []);

    // Aggiorna operatori
    App._rebuildOperatorSection();
    App._onSlotChange();
  },

  // ── CAMBIO SLOT ──────────────────────────────────────
  _onSlotChange() {
    const svcId  = document.getElementById('appt-service')?.value;
    const date   = document.getElementById('appt-date')?.value;
    const time   = document.getElementById('appt-time')?.value;
    const dur    = parseInt(document.getElementById('appt-duration')?.value) || 60;
    if (!svcId || !date || !time) return;

    // Ricostruisci sezione operatore con disponibilità aggiornata
    App._rebuildOperatorSection();

    const svc = Services.getService(svcId);
    const opId = document.getElementById('appt-operator')?.value || null;
    const clientEls = [...(document.getElementById('appt-clients')?.selectedOptions || [])];
    const clientIds = clientEls.map(el => el.value);
    const apptId = document.getElementById('appt-id')?.value || null;

    const tmpAppt = {
      id: apptId, serviceId: svcId, clientIds, operatorId: opId,
      date, startTime: time, durationMin: dur, bufferMin: svc?.bufferMin||0, status: 'prenotato',
      notes: App._appointmentNotes(),
    };

    const validation = Services.canBookAppointment(tmpAppt);
    const validEl = document.getElementById('slot-validation');
    if (validEl) {
      if (validation.ok && validation.warnings?.length) {
        validEl.innerHTML = `<div class="form-warning">⚠ ${validation.warnings.map(App._escapeHtml).join(' · ')} — salvataggio consentito</div>`;
      } else if (validation.ok) {
        let roomInfo = '';
        if (svc?.room) {
          const load = Services.getRoomLoadAt(date, time, dur, svc.room, apptId);
          const eff  = svc.isGroup ? clientIds.length : (svc.roomLoad||0);
          const max  = Services.getRoomMax(svc.room);
          roomInfo = ` · ${CONFIG.ROOMS[svc.room].label}: ${load+eff}/${max}`;
        } else if (svc?.isValuation && !svc?.room) {
          roomInfo = ' · Nessuna sala occupata';
        }
        validEl.innerHTML = `<div class="val-ok">✓ Slot disponibile${roomInfo}</div>`;
      } else {
        validEl.innerHTML = `<div class="val-error">⚠ ${validation.errors.join(' · ')}</div>`;
      }
    }
  },

  _rebuildOperatorSection() {
    const svcId = document.getElementById('appt-service')?.value;
    const date  = document.getElementById('appt-date')?.value;
    const time  = document.getElementById('appt-time')?.value;
    const dur   = parseInt(document.getElementById('appt-duration')?.value) || 60;
    const curOp = document.getElementById('appt-operator')?.value || null;
    const apptId = document.getElementById('appt-id')?.value || null;
    const os = document.getElementById('operator-section');
    if (os && svcId && date && time) {
      os.innerHTML = App._buildOperatorSection(svcId, curOp, date, time, dur, apptId);
    }
  },

  _escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  },

  _forcedAuditLines(notes) {
    return String(notes || '').split('\n').filter(line => line.includes('[FORZA-PT11]'));
  },

  _archiveForcedAudit(notes) {
    return String(notes || '').replaceAll('[FORZA-PT11]', '[STORICO-FORZA-PT11]');
  },



  _withPtAudit(notes, action) {
    const current = String(notes || '').trim();
    if (!App.isPortalPtMode() || !App.portalPt.authorized) return current;
    const actor = App.portalPt.emailParam || App._operatorLabel(App.portalPt.operator) || App.portalOperatorId() || 'PT';
    const line = `[PT-AUDIT] ${new Date().toISOString()} · ${action} · ${actor}`;
    return [current, line].filter(Boolean).join('\n');
  },

  _apptTimeRange(appt, includeBuffer = false) {
    const start = String(appt.startTime || '').slice(0, 5);
    const end = Services.minToTime(Services.effectiveEnd(appt, includeBuffer));
    return `${start}-${end}`;
  },

  _appointmentMiniCard(appt, { markConflict = false } = {}) {
    const svc = Services.getService(appt.serviceId);
    const op = Services.getOperator(appt.operatorId);
    const room = svc?.room ? CONFIG.ROOMS[svc.room]?.label : 'nessuna sala';
    const clients = (appt.clientIds || []).map(Services.clientConflictLabel).join(', ') || 'nessun cliente';
    return `
      <div class="conflict-appt ${markConflict ? 'is-conflict' : ''}">
        <div class="conflict-appt-main">
          <span class="conflict-time">${App._escapeHtml(App._apptTimeRange(appt, false))}</span>
          <strong>${App._escapeHtml(svc?.label || appt.serviceId || 'Appuntamento')}</strong>
          <span>${App._escapeHtml(clients)}</span>
        </div>
        <div class="conflict-appt-meta">
          <span>${App._escapeHtml(op ? `${op.nome} ${op.cognome}` : 'PT non assegnato')}</span>
          <span>${App._escapeHtml(room)}</span>
          <button class="btn-icon-sm" title="Apri appuntamento" onclick="App.openDetail('${appt.id}')">✏️</button>
        </div>
      </div>`;
  },

  _openCurrentAppointmentConflict() {
    const svcId   = document.getElementById('appt-service')?.value;
    const date    = document.getElementById('appt-date')?.value;
    const time    = document.getElementById('appt-time')?.value;
    const dur     = parseInt(document.getElementById('appt-duration')?.value) || 60;
    let opId      = document.getElementById('appt-operator')?.value || null;
    const status  = document.getElementById('appt-status')?.value || 'prenotato';
    const notes   = App._appointmentNotes();
    const svc     = Services.getService(svcId);
    const clientIds = [...(document.getElementById('appt-clients')?.selectedOptions || [])].map(el => el.value);
    const apptId = document.getElementById('appt-id')?.value || null;
    if (!svcId || !date || !time) return;

    const draft = {
      id: apptId,
      serviceId: svcId,
      clientIds,
      operatorId: opId,
      date,
      startTime: time,
      durationMin: dur,
      bufferMin: svc?.bufferMin ?? 10,
      status,
      notes,
    };
    const validation = Services.canBookAppointment(draft);
    App._openConflictOverview(draft, validation.errors);
  },

  _openConflictOverview(draft, errors = [], context = {}) {
    const svc = Services.getService(draft.serviceId);
    const op = Services.getOperator(draft.operatorId);
    const dateAppts = Services.getAppointmentsForDate(draft.date)
      .filter(a => a.id !== draft.id && a.status !== 'annullato')
      .sort((a, b) => `${a.startTime}`.localeCompare(`${b.startTime}`));
    const draftRoom = svc?.room || null;
    const draftClientIds = new Set(draft.clientIds || []);

    const conflictAppts = dateAppts.filter(a => {
      const otherSvc = Services.getService(a.serviceId);
      const sameOperator = draft.operatorId && a.operatorId === draft.operatorId && Services.overlaps(draft, a, false);
      const sameClient = (a.clientIds || []).some(id => draftClientIds.has(id)) && Services.overlaps(draft, a, false);
      const sameRoom = draftRoom && otherSvc?.room === draftRoom && Services.overlaps(draft, a, false);
      return sameOperator || sameClient || sameRoom;
    });

    const operators = Services.getAvailableOperatorsForSlot(
      draft.serviceId,
      draft.date,
      draft.startTime,
      draft.durationMin,
      draft.bufferMin,
      draft.id || null
    );
    const operatorRows = operators.map(operator => {
      const conflicts = operator.conflicts || [];
      const status = operator.available && operator.hasRole ? 'Libero' : (!operator.hasRole ? 'Ruolo non compatibile' : 'Occupato');
      return `
        <div class="conflict-operator ${operator.available && operator.hasRole ? 'is-free' : 'is-busy'}">
          <div>
            <strong>${App._escapeHtml(`${operator.nome} ${operator.cognome}`)}</strong>
            <span>${App._escapeHtml(status)}</span>
          </div>
          <div class="conflict-operator-conflicts">
            ${conflicts.length
              ? conflicts.map(a => `<button class="mini-link" onclick="App.openDetail('${a.id}')">${App._escapeHtml(App._apptTimeRange(a, false))} · ${App._escapeHtml((a.clientIds || []).map(Services.clientConflictLabel).join(', '))}</button>`).join('')
              : '<span class="text-muted">nessun blocco nello slot</span>'}
          </div>
        </div>`;
    }).join('');

    const startMin = Services.timeToMin(draft.startTime);
    const workStart = Services.timeToMin(CONFIG.workHours.start);
    const workEnd = Services.timeToMin(CONFIG.workHours.end);
    const windowStart = Math.max(workStart, Math.floor((startMin - 90) / 30) * 30);
    const windowEnd = Math.min(workEnd, Math.ceil((Services.effectiveEnd(draft, false) + 120) / 30) * 30);
    const rooms = Object.values(CONFIG.ROOMS);
    const timelineRows = [];
    for (let t = windowStart; t < windowEnd; t += 30) {
      const slot = { date: draft.date, startTime: Services.minToTime(t), durationMin: 30, bufferMin: 0 };
      const slotAppts = dateAppts.filter(a => Services.overlaps(slot, a, false));
      const staffBusy = slotAppts
        .filter(a => a.operatorId)
        .map(a => `${Services.operatorFullName(a.operatorId)}: ${(a.clientIds || []).map(Services.clientConflictLabel).join(', ') || Services.getService(a.serviceId)?.label || 'blocco'}`);
      const roomLoads = rooms.map(room => {
        const load = Services.getRoomLoadAt(draft.date, slot.startTime, 30, room.id, draft.id || null);
        const max = Services.getRoomMax(room.id);
        return `<span class="${load >= max ? 'is-full' : ''}">${App._escapeHtml(room.label)} ${load}/${max}</span>`;
      }).join('');
      timelineRows.push(`
        <tr class="${t <= startMin && startMin < t + 30 ? 'is-target' : ''}">
          <td>${App._escapeHtml(slot.startTime)}</td>
          <td>${staffBusy.length ? staffBusy.map(App._escapeHtml).join('<br>') : '<span class="text-muted">PT liberi</span>'}</td>
          <td>${roomLoads}</td>
        </tr>`);
    }

    const draftClients = (draft.clientIds || []).map(Services.clientConflictLabel).join(', ') || 'nessun cliente';
    const draftRoomLabel = draftRoom ? CONFIG.ROOMS[draftRoom]?.label : 'nessuna sala';
    const errorList = errors.length
      ? errors.map(err => `<li>${App._escapeHtml(err)}</li>`).join('')
      : '<li>Slot non disponibile.</li>';
    const returnPackageButton = context.returnPackageClientId
      ? `<button class="btn" onclick="App.openPackageOverview('${context.returnPackageClientId}')">Torna al quadro pacchetto</button>`
      : '';

    const html = `
      <div class="modal-header conflict-header">
        <div>
          <h3>Panoramica conflitto</h3>
          <p class="modal-subtitle">${App._escapeHtml(draft.date)} · ${App._escapeHtml(App._apptTimeRange(draft, false))}</p>
        </div>
        <button class="modal-close" onclick="UI.closeModal()">✕</button>
      </div>
      <div class="modal-body conflict-overview">
        <section class="conflict-summary">
          <div>
            <div class="eyebrow">Stai provando a salvare</div>
            <h4>${App._escapeHtml(svc?.label || draft.serviceId)} · ${App._escapeHtml(draftClients)}</h4>
            <p>${App._escapeHtml(op ? `${op.nome} ${op.cognome}` : 'PT non assegnato')} · ${App._escapeHtml(draftRoomLabel)}</p>
          </div>
          <ul>${errorList}</ul>
        </section>

        <section class="conflict-section">
          <h4>Appuntamenti che impattano lo slot</h4>
          <div class="conflict-appt-list">
            ${conflictAppts.length ? conflictAppts.map(a => App._appointmentMiniCard(a, { markConflict: true })).join('') : '<p class="empty-state">Nessun appuntamento diretto trovato: controlla capienza sala o vincoli pacchetto.</p>'}
          </div>
        </section>

        <section class="conflict-section">
          <h4>Disponibilità PT nello slot</h4>
          <div class="conflict-operator-list">${operatorRows || '<p class="empty-state">Nessun PT configurato.</p>'}</div>
        </section>

        <section class="conflict-section">
          <h4>Studio nella fascia vicina</h4>
          <div class="conflict-table-wrap">
            <table class="conflict-table">
              <thead><tr><th>Ora</th><th>PT / clienti</th><th>Sale</th></tr></thead>
              <tbody>${timelineRows.join('')}</tbody>
            </table>
          </div>
        </section>
      </div>
      <div class="modal-footer">
        ${returnPackageButton}
        <button class="btn" onclick="UI.closeModal();Calendar.switchView('room','${draft.date}')">Vista sale del giorno</button>
        <button class="btn-primary" onclick="UI.closeModal()">Chiudi</button>
      </div>`;

    UI.openModal(html);
  },

  // ── SALVA APPUNTAMENTO ───────────────────────────────
  async _saveAppointment(apptId) {
    if (App._appointmentSaveBusy) return;
    const form = document.getElementById('appt-service');
    const overlay = document.getElementById('modal-overlay');
    const button = document.getElementById('appointment-save-button');
    const label = button?.textContent;
    const errorBox = document.getElementById('appointment-save-error');
    if (errorBox) { errorBox.hidden = true; errorBox.textContent = ''; }
    App._appointmentSaveBusy = true;
    if (button) { button.disabled = true; button.textContent = 'Salvataggio…'; }
    try {
      await window.CalendarFlex?.refresh();
      // Cancelling or opening another dialog while the check runs must not
      // save values from the replacement form into the original appointment.
      if (!form || form.isConnected === false || document.getElementById('appt-service') !== form ||
        (overlay && !overlay.classList.contains('open'))) return;
      await App._saveAppointmentDraft(apptId);
    } catch (error) {
      App._showAppointmentSaveError(error.message || 'Salvataggio non confermato. Riprova.', form);
    } finally {
      App._appointmentSaveBusy = false;
      if (button?.isConnected) { button.disabled = false; button.textContent = label; }
    }
  },

  _showAppointmentSaveError(message, form = document.getElementById('appt-service')) {
    UI.showToast(message, 'error');
    if (!form) {
      const body = document.querySelector?.('#modal-overlay.open .modal-body');
      if (body) {
        let errorBox = document.getElementById('calendar-appointment-error');
        if (!errorBox) {errorBox = document.createElement('p');errorBox.id = 'calendar-appointment-error';errorBox.className = 'form-warning';errorBox.setAttribute('role','alert');errorBox.tabIndex = -1;body.prepend(errorBox);}
        errorBox.textContent = message;errorBox.scrollIntoView?.({block:'nearest'});errorBox.focus?.();
      }
      return;
    }
    if (document.getElementById('appt-service') !== form) return;
    const errorBox = document.getElementById('appointment-save-error');
    if (errorBox) { errorBox.textContent = message; errorBox.hidden = false; }
  },

  async _saveAppointmentDraft(apptId) {
    const svcId   = document.getElementById('appt-service')?.value;
    const date    = document.getElementById('appt-date')?.value;
    const time    = document.getElementById('appt-time')?.value;
    const dur     = parseInt(document.getElementById('appt-duration')?.value) || 60;
    let opId      = document.getElementById('appt-operator')?.value || null;
    const status  = document.getElementById('appt-status')?.value || 'prenotato';
    let notes     = App._appointmentNotes();
    const svc     = Services.getService(svcId);
    const clientEls = [...(document.getElementById('appt-clients')?.selectedOptions || [])];
    const clientIds = clientEls.map(el => el.value);
    if (App.isPortalPtMode() && App.portalOperatorId()) opId = App.portalOperatorId();

    if (!svcId || !date || !time) { UI.showToast('Compila tutti i campi obbligatori', 'error'); return; }
    if (!svc?.isBlock && clientIds.length === 0) { UI.showToast('Seleziona almeno un cliente', 'error'); return; }

    const apptData = {
      serviceId: svcId, clientIds, operatorId: opId,
      date, startTime: time, durationMin: dur,
      bufferMin: svc?.bufferMin ?? 10, status: status==='noshow_charged'?'noshow':status, notes,
    };
    if (!App.guardPortalEdit('appointment', { ...apptData, id: apptId || null })) return;

    const before = apptId ? State.getAppointments().find(a => a.id === apptId) : null;
    const sameClients = before
      ? JSON.stringify([...(before.clientIds || [])].sort()) === JSON.stringify([...clientIds].sort())
      : false;
    notes = App._preserveSessionNotes(notes, before, svcId, clientIds);
    notes = App._withPtAudit(notes, before ? 'appuntamento modificato' : 'appuntamento creato');
    apptData.notes = PTSessionModel.withStatus({...apptData,notes},status).notes;
    const sameSlot = before &&
      before.status !== 'annullato' &&
      Number(before.bufferMin || 0) === Number(apptData.bufferMin || 0) &&
      !!PTSessionModel.provisional(before) === !!PTSessionModel.provisional(apptData) &&
      before.serviceId === svcId &&
      before.date === date &&
      before.startTime === time &&
      Number(before.durationMin || 60) === dur &&
      (before.operatorId || null) === opId &&
      sameClients;

    const draft = { ...apptData, id: apptId || null };
    const baseValidation = Services.canBookAppointment(draft);
    const continuingAuthorizedOverlap = !!(
      sameSlot &&
      before &&
      Services.hasForcedPt11Overlap(before) &&
      baseValidation.operatorConflicts?.length
    );
    const validation = sameSlot ? {ok:true} : baseValidation;
    if (!validation.ok) {
      UI.showToast(validation.errors[0], 'error');
      const ve = document.getElementById('slot-validation');
      if (ve) ve.innerHTML = `<div class="val-error">⚠ ${validation.errors.join(' · ')} <button class="mini-link" onclick="App._openCurrentAppointmentConflict()">Panoramica</button></div>`;
      // Mantieni aperta la bozza. Panoramica solo su richiesta.
      return;
    }

    if (continuingAuthorizedOverlap) {
      const preservedLines = App._forcedAuditLines(before.notes);
      const missingLines = preservedLines.filter(line => !notes.includes(line));
      if (missingLines.length) notes = [notes.trim(), ...missingLines].filter(Boolean).join('\n');
    } else {
      notes = App._archiveForcedAudit(notes);
      if (before && Services.hasForcedPt11Overlap(before)) {
        const missingHistory = App._forcedAuditLines(before.notes)
          .map(line => line.replace('[FORZA-PT11]', '[STORICO-FORZA-PT11]'))
          .filter(line => !notes.includes(line));
        if (missingHistory.length) notes = [notes.trim(), ...missingHistory].filter(Boolean).join('\n');
      }
    }
    apptData.notes = PTSessionModel.withStatus({...apptData,notes},status).notes;

    const form = document.getElementById('appt-service');
    if (!apptId) {
      form.dataset.calendarDraftId = form.dataset.calendarDraftId || State.genId('a');
    }
    const draftToSave = { ...before, ...apptData, id: apptId || form.dataset.calendarDraftId };
    const origine = {date:before?.date,startTime:before?.startTime};
    const saved = await App._persistAppointment(draftToSave, before);
    if (!saved) return;
    UI.showToast(apptId ? testoSpostamento(origine,saved,'Appuntamento aggiornato') : 'Appuntamento creato', 'success');
    if (document.getElementById('appt-service') === form) UI.closeModal();
    Calendar.render();
    if (CONFIG.SHEETS.enabled) Sheets.pushAppointment(saved);
  },

  // ── MODAL DETTAGLIO ──────────────────────────────────
  _agendaPerson(id, locked=false, fallback=null) {
    const name=App._escapeHtml(fallback || Services.clientFullName(id) || 'Cliente');
    if(locked || !Services.getClient(id) || !App.canManagePackage(id))return name;
    return `<button type="button" class="agenda-person" data-person="${App._escapeHtml(id)}" aria-label="Apri scheda di ${name}" onclick="event.stopPropagation();App._agendaOpen(this.dataset.person)">${name}</button>`;
  },
  _agendaOpen(id) {
    if(!Services.getClient(id) || !App.canManagePackage(id))return;
    if(App.isSummaryCalendar())return App.withCalendarHistory(()=>App._agendaOpen(id));
    App.openPackageOverview(id);
  },
  _agendaCycle(a) {
    if(!a || a.status==='annullato'||!['pt11','pt12'].includes(a.serviceId))return '';
    if(a.readOnly)return /^expected_[a-f0-9]{32}$/.test(a.id)?'Da rinnovo':'';
    const pending=PTSessionModel.renewal(a);
    if(pending)return pending;
    const ids=a.clientIds||[];
    try {
      if(!/^expected_[a-f0-9]{32}$/.test(a.id) && !/Rinnovo pacchetto da \d{4}-\d\d-\d\d/i.test(a.notes||'') &&
        !ids.some(id=>/^expected_[a-f0-9]{32}$/.test(PTSessionModel.read(a)?.participants?.[id]?.cycleId)))return '';
      if(!App.isSummaryCalendar() && ids.length && ids.every(id=>App.canManagePackage(id)&&Services.getClient(id)&&Services.appointmentInCurrentPackageCycle(a,Services.getClient(id))))return 'Ciclo corrente';
    } catch { /* Origine senza attribuire uno stato al ciclo. */ }
    return 'Da rinnovo';
  },
  _agendaNotes(a) {
    const status=App._agendaCycle(a);
    const help={'Da rinnovo':'Seduta creata da un rinnovo. Controlla il ciclo nella scheda cliente.',
     'Ciclo corrente':'Seduta già nel ciclo corrente. Qui non serve confermare di nuovo.',
     'Rinnovo da confermare':'Data riservata. La proposta è ancora da confermare.',
     'Rinnovo confermato':'Proposta accettata. La seduta è ancora separata dal ciclo corrente.'};
    const notice=help[status]?`<p class="agenda-explain"><b>${status}</b><br>${help[status]}</p>`:'';
    const clean=PTSessionModel.strip(a.notes).replace(/\\r\\n|\\n|\r\n?/g,'\n')
      .replace(/\[(?:CICLO-PACCHETTO(?:-ID)?|RINNOVO-(?:PREVISTO|CONFERMATO)|RECUPERO-DA) [^\]\n]*\]/g,'')
      .replaceAll('[ORARIO-PROVVISORIO]','Orario da confermare')
      .split('\n').map(s=>s.trim()).filter(s=>s&&!/^\[PT-AUDIT\]/.test(s)&&
       !(notice&&/^(?:Rinnovo previsto — da confermare|Rinnovo confermato — in attesa di decorrenza|Rinnovo pacchetto da \d{4}-\d\d-\d\d)$/.test(s))).join('\n');
    const notes=clean?`<div class="detail-section detail-section-full detail-notes"><div class="detail-label">Note</div><div class="detail-value" style="white-space:pre-wrap;overflow-wrap:anywhere">${App._escapeHtml(clean)}</div></div>`:'';
    return notice+(/\[RECUPERO-DA /.test(a.notes||'')?'<p>Seduta di recupero</p>':'')+notes;
  },
  _renderDetailModal(appt) {
    const svc     = Services.getService(appt.serviceId);
    const op      = Services.getOperator(appt.operatorId);
    const isCircuit = svc?.isGroup;
    const isBlock   = svc?.isBlock;
    const clients   = State.getClients();
    const canEdit   = App.canEditAppointment(appt);

    let bodyHtml = '';
    if (isBlock) {
      bodyHtml = `<div class="detail-section detail-section-full">
        <div class="detail-label">Tipo</div>
        <div class="detail-value" style="color:var(--text3)">Blocco agenda — operatore non disponibile</div>
      </div>`;
    } else if (isCircuit) {
      bodyHtml = `
        <div class="detail-section detail-section-full">
          <div class="detail-label">Partecipanti (${appt.clientIds.length}/${svc.maxClients})</div>
          <div class="participant-list">
            ${appt.clientIds.map(id => {
              const c = Services.getClient(id);
              return `<div class="participant-row">
                <span>${App._agendaPerson(id,appt.readOnly)}</span>
                ${canEdit ? `<button class="btn-icon-sm" onclick="App._removeParticipant('${appt.id}','${id}')">✕</button>` : ''}
              </div>`;
            }).join('')}
          </div>
          ${canEdit && appt.clientIds.length < svc.maxClients ? `
            <div class="add-participant">
              <select id="add-part-select" class="form-input form-input-sm">
                <option value="">— aggiungi cliente —</option>
                ${clients.filter(c => c.active !== false && !appt.clientIds.includes(c.id))
                  .filter(c => !App.isPortalPtMode() || App.canEditClient(c))
                  .map(c=>`<option value="${c.id}">${c.nome} ${c.cognome}</option>`).join('')}
              </select>
              <button class="btn-primary btn-sm" onclick="App._addParticipant('${appt.id}')">+</button>
            </div>` : `<div class="form-hint text-red">Circuit al completo</div>`}
        </div>`;
    } else {
      bodyHtml = `<div class="detail-section">
        <div class="detail-label">Cliente</div>
        <div class="detail-value">${appt.clientIds.map(id=>App._agendaPerson(id,appt.readOnly)).join(', ')}</div>
      </div>`;
    }

    const roomLabel = svc?.room ? CONFIG.ROOMS[svc.room]?.label : (svc?.isValuation ? 'Nessuna sala (mobile)' : '');
    const roomTag   = roomLabel ? `<span class="room-tag">${roomLabel}</span>` : '';
    const forcedOverlap = Services.hasForcedPt11Overlap(appt);

    const html = `
      <div class="modal-header" style="border-left:4px solid ${svc?.color||'#64748B'}">
        <div>
          <h3>${svc?.label} ${roomTag}</h3>
          <p class="modal-subtitle">${appt.date} · ${appt.startTime} · ${appt.durationMin}min</p>
        </div>
        <div class="calendar-help-actions"><button class="neacea-help-trigger" type="button" data-neacea-help="appointment" aria-haspopup="dialog"><span aria-hidden="true">?</span> Aiuto</button><button class="modal-close" onclick="UI.closeModal()">✕</button></div>
      </div>
      <div class="modal-body appt-detail-body">
        ${forcedOverlap ? `
          <div class="forced-overlap-alert">
            <strong>⚠ Doppio PT 1:1 autorizzato</strong>
            <span>Questo personal gestisce due clienti nello stesso orario. La forzatura è tracciata nelle note.</span>
          </div>` : ''}
        <div class="detail-grid">
          ${bodyHtml}
          <div class="detail-section">
            <div class="detail-label">Operatore</div>
            <div class="detail-value">${op?`${op.nome} ${op.cognome}`:'—'}</div>
          </div>
          <div class="detail-section">
            <div class="detail-label">Stato</div>
            <div class="detail-value">
              <span class="status-pill status-${appt.status}">${PTSessionModel.statusLabel(appt,CONFIG.STATUS)}</span>
            </div>
          </div>
        </div>
        ${PTPairSessions.detail(appt)}
        ${App._agendaNotes(appt)}
      </div>
      <div class="modal-footer">
        ${!canEdit ? '<span class="form-hint">Modalità PT: appuntamento in sola lettura.</span>' : ''}
        ${canEdit && !App.isPortalPtMode() ? `<button class="act-btn del" onclick="App._deleteAppt('${appt.id}')">🗑 Elimina</button>` : ''}
        ${canEdit && !isBlock?`
          <button class="act-btn primary" onclick="App._markDone('${appt.id}')">✓ Fatto</button>
          <button class="act-btn gold" onclick="App._markNoShow('${appt.id}')">${Services.serviceUsesPackageSessions(appt.serviceId)?'Non svolta · seduta scalata':'No-show'}</button>
          ${appt.status === 'annullato' && Services.serviceUsesPackageSessions(appt.serviceId) ? `<button class="act-btn primary" onclick="App._markCancelled('${appt.id}')">Genera recupero</button>` : ''}
          ${appt.status !== 'annullato' && (App.isPortalPtMode()||Services.serviceUsesPackageSessions(appt.serviceId)) ? `<button class="act-btn del" onclick="App._markCancelled('${appt.id}')">${Services.serviceUsesPackageSessions(appt.serviceId)?'Annullata · da recuperare':'Annulla'}</button>` : ''}
        `:''}
        ${canEdit ? `<button class="btn-primary" onclick="App._renderAppointmentModal('${appt.id}','${appt.date}')">Modifica</button>` : '<button class="btn-primary" onclick="UI.closeModal()">Chiudi</button>'}
      </div>
    `;
    UI.openModal(html);
    window.AppleOperativo?.mount(appt, document.querySelector('.appt-detail-body'));
  },

  async _addParticipant(apptId) {
    const sel = document.getElementById('add-part-select');
    if (!sel?.value) return;
    const before = State.getAppointments().find(a => a.id === apptId);
    if (!App.guardPortalEdit('appointment', before) || !App.guardPortalEdit('client', sel.value)) return;
    const result = Services.addCircuitParticipant(apptId, sel.value);
    if (result?.ok === false) { UI.showToast(result.error, 'error'); return; }
    if (!result?.draft || sel.disabled) return;
    sel.disabled = true;
    try {
      if (!await App._persistAppointment(result.draft, before)) return;
    } finally { sel.disabled = false; }
    UI.showToast('Partecipante aggiunto', 'success');
    Calendar.render();
    const appt = State.getAppointments().find(a => a.id === apptId);
    if (appt) App._renderDetailModal(appt);
  },
  _removeParticipant(apptId, clientId) {
    const before = State.getAppointments().find(a => a.id === apptId);
    if (!App.guardPortalEdit('appointment', before) || !App.guardPortalEdit('client', clientId)) return;
    Services.removeCircuitParticipant(apptId, clientId);
    UI.showToast('Partecipante rimosso', 'success');
    Calendar.render();
    const appt = State.getAppointments().find(a => a.id === apptId);
    if (appt) App._renderDetailModal(appt);
  },
  _preserveAppointmentPackage(appt, before) {
    if (appt.serviceId === 'pt12' && appt.status !== 'annullato') {
      if (before && ['fatto','noshow'].includes(before.status) && !PTSessionModel.read(before)) return appt;
      return PTSessionModel.prepare(appt, State.getClients(), Services.getPackageCycleContext, before);
    }
    if (!Services.serviceUsesPackageSessions(appt.serviceId) || appt.clientIds?.length !== 1) return appt;
    const client = Services.getClient(appt.clientIds[0]);
    if (!client || Number(client.sessionsTotal || 0) <= 0) return appt;
    const sameClient = before?.clientIds?.length === 1 && before.clientIds[0] === client.id;
    // Non riassegnare lo storico quando si modifica una vecchia seduta.
    if (before && (!sameClient || !Services.appointmentInCurrentPackageCycle(before, client))) return appt;
    const cycle = Services.getPackageCycleContext(client);
    return { ...appt, notes: App._withPackageCycle(appt.notes, cycle.start, cycle.id) };
  },
  _usesRecoveryPlan(before) {
    return ['pt11','pt12'].includes(before?.serviceId) && ['prenotato','annullato'].includes(before.status);
  },
  _confirmRecoveryPlan(before, plan) {
    if (!plan || plan.error || !plan.date || !plan.time || !Array.isArray(plan.moves)
        || (!plan.existing && (!plan.stamp || plan.source !== before.id))) {
      throw new Error(plan?.error || 'Anteprima del recupero incompleta. Riprova.');
    }
    const dialog = document.createElement('dialog');
    dialog.id = 'recovery-plan';
    dialog.setAttribute('aria-labelledby', 'recovery-title');
    const add = (parent, tag, text) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      parent.append(el);
      return el;
    };
    const format = (day,time) => day.split('-').reverse().join('/') + ' ' + time.slice(0,5);
    const heading = add(dialog, 'header');
    add(heading, 'h2', plan.existing ? 'Recupero già registrato' : 'Annullata · da recuperare').id = 'recovery-title';
    add(heading, 'p', 'Seduta originale · ' + format(before.date,before.startTime));
    add(heading, 'strong', 'Recupero · ' + format(plan.date,plan.time));
    if (before.serviceId === 'pt12') add(heading, 'p', 'Il recupero vale per entrambi i partecipanti.');
    if (plan.moves.length) {
      add(heading,'p', 'Rinnovo · ' + plan.moves.length + ' prenotazioni da spostare');
      const list = add(dialog, 'div');
      list.tabIndex = 0;
      const table = add(list,'table');
      const labels = add(add(table,'thead'),'tr');
      for (const label of ['Prima','Nuova data']) add(labels,'th',label).scope = 'col';
      const body = add(table,'tbody');
      for (const m of plan.moves) {
        const row = add(body,'tr');
        add(row,'td',format(m.from,m.fromTime));
        add(row,'td',format(m.date,m.time));
      }
    } else if (!plan.existing) {
      add(heading,'p','Le altre prenotazioni restano invariate.');
    }
    const footer = add(dialog,'footer');
    const back = add(footer,'button','Indietro');
    back.className = 'btn-ghost';
    back.autofocus = true;
    const ok = add(footer,'button',plan.existing ? 'Aggiorna calendario' :
      (plan.moves.length ? 'Conferma recupero e spostamenti' : 'Conferma recupero'));
    ok.className = 'btn-primary';
    return new Promise(resolve => {
      dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === 'ok'); };
      back.onclick = () => dialog.close();
      ok.onclick = () => { ok.disabled = true; dialog.close('ok'); };
      document.body.append(dialog);
      dialog.showModal();
    });
  },
  async _persistAppointment(appt, before) {
    const form = document.getElementById('appt-service');
    const planning = appt.status === 'annullato' && App._usesRecoveryPlan(before);
    if (planning && App._planningRecovery) return null;
    if (planning) App._planningRecovery = true;
    try {
      let confirmation;
      if (planning) {
        confirmation = await SupabaseSync.previewRecovery(before);
        if (!await App._confirmRecoveryPlan(before, confirmation)) return null;
      }
      appt = App._preserveAppointmentPackage(appt, before);
      const result = await SupabaseSync.saveAppointmentAtomic(appt, before, confirmation);
      if (result?.error || !result?.appointment) throw new Error(result?.error || 'Conferma mancante');
      if (result.recovery) App._showAutomaticRecoveryNotice(result.recovery, result.planningWarnings);
      else if (result.planningWarnings?.length) App._showAutomaticRecoveryNotice(result.appointment, result.planningWarnings, false);
      return result.appointment;
    } catch (error) {
      App._showAppointmentSaveError(error.message || 'Salvataggio non confermato. Ricarica il calendario e riprova.', form);
      return null;
    } finally {
      if (planning) App._planningRecovery = false;
    }
  },
  _showAutomaticRecoveryNotice(recovery, warnings = [], automatic = true) {
    document.getElementById('calendar-recovery-notice')?.remove();
    const notice = document.createElement('div');
    notice.id = 'calendar-recovery-notice';
    notice.className = 'calendar-recovery-notice';
    notice.setAttribute('role', warnings.length ? 'alert' : 'status');
    const message = document.createElement('p');
    message.textContent = `${automatic ? 'Recupero programmato' : 'Appuntamento salvato'}: ${App._fmtLongDate(recovery.date)} alle ${String(recovery.startTime).slice(0,5)}.`;
    notice.appendChild(message);
    if (warnings.length) {
      const warning = document.createElement('p');
      warning.className = 'form-warning';
      const secondIndividual = warnings.length === 1 && warnings[0] === 'operator_overlap' &&
        recovery.serviceId === 'pt11' && Services.getAvailableOperatorsForSlot('pt11', recovery.date,
          recovery.startTime, recovery.durationMin, recovery.bufferMin, recovery.id)
          .some(op => op.id === recovery.operatorId && op.secondIndividual);
      warning.textContent = secondIndividual ? 'Due PT individuali con lo stesso trainer. Prenotazioni separate.' :
        `⚠ Sovrapposizione in agenda: ${automatic ? 'il recupero' : 'l’appuntamento'} è stato inserito comunque. Verifica gli appuntamenti dello stesso orario.`;
      notice.appendChild(warning);
    }
    const open = document.createElement('button');open.className = 'btn';open.textContent = automatic ? 'Apri recupero' : 'Apri appuntamento';
    open.onclick = () => {notice.remove();App.openDetail(recovery.id);};
    const close = document.createElement('button');close.className = 'btn';close.textContent = 'Chiudi';close.onclick = () => notice.remove();
    notice.append(open, close);document.body.appendChild(notice);
  },
  async _markDone(apptId) {
    const before = State.getAppointments().find(a => a.id === apptId);
    if (!before || !App.guardPortalEdit('appointment', before)) return;
    if (before.serviceId === 'pt12') return PTPairSessions.attendance(before);
    const doneAppt = await App._persistAppointment({ ...before, status: 'fatto', notes: App._withPtAudit(before.notes, 'segnato come fatto') }, before);
    if (!doneAppt) return;
    UI.closeModal(); UI.showToast('Segnato come fatto', 'success'); Calendar.render();
    if (CONFIG.SHEETS.enabled) Sheets.pushAppointment(doneAppt);
  },
  _consumeClientSessions(appt) {
    if (!appt?.clientIds?.length) return;
    const clients = State.getClients();
    const touched = [];
    appt.clientIds.forEach(id => {
      const idx = clients.findIndex(c => c.id === id);
      if (idx < 0) return;
      const total = Number(clients[idx].sessionsTotal ?? clients[idx].sessions_total ?? 0);
      const remaining = Number(clients[idx].sessionsRemaining ?? clients[idx].sessions_remaining ?? 0);
      if (total <= 0 || remaining <= 0) return;
      clients[idx] = { ...clients[idx], sessionsRemaining: Math.max(0, remaining - 1) };
      touched.push(clients[idx]);
    });
    if (!touched.length) return;
    State.saveClients(clients);
    touched.forEach(client => {
      SupabaseSync.pushClient(client);
      if (CONFIG.SHEETS.enabled) Sheets.pushClient(client);
    });
  },
  async _markNoShow(apptId) {
    const before = State.getAppointments().find(a => a.id === apptId);
    if (!before || !App.guardPortalEdit('appointment', before)) return;
    if (Services.serviceUsesPackageSessions(before.serviceId)) return App._markChargedAbsence(apptId);
    const nsAppt = await App._persistAppointment({ ...PTSessionModel.withStatus(before,'noshow'), notes: App._withPtAudit(PTSessionModel.withStatus(before,'noshow').notes, 'assenza recuperabile') }, before);
    if (!nsAppt) return;
    if (CONFIG.SHEETS.enabled) Sheets.pushAppointment(nsAppt);
    UI.closeModal(); UI.showToast('Segnato come no-show', 'success'); Calendar.render();
  },
  async _markChargedAbsence(apptId) {
    const before=State.getAppointments().find(a=>a.id===apptId);
    if(!before||!Services.serviceUsesPackageSessions(before.serviceId)||!App.guardPortalEdit('appointment',before))return;
    if(before.serviceId==='pt12')return PTPairSessions.attendance(before);
    const next=PTSessionModel.withStatus(before,'noshow_charged');
    next.notes=App._withPtAudit(next.notes,'assenza scalata per annullamento fuori tempo');
    const saved=await App._persistAppointment(next,before);if(!saved)return;
    if(CONFIG.SHEETS.enabled)Sheets.pushAppointment(saved);
    UI.closeModal();UI.showToast('Assenza registrata: seduta scalata, nessun recupero da programmare','success');Calendar.render();
  },
  async _markCancelled(apptId) {
    const before = State.getAppointments().find(a => a.id === apptId);
    if (!before || !App.guardPortalEdit('appointment', before)) return;
    if (!App._usesRecoveryPlan(before) && !confirm(Services.serviceUsesPackageSessions(before.serviceId) ? 'Annullare la seduta e programmare automaticamente il recupero secondo il pacchetto? Per PT 1:2 vale per entrambi. Eventuali sovrapposizioni saranno segnalate e non impediranno l’inserimento. La seduta originale resta nello storico.' : 'Annullare questo appuntamento? Rimarrà nello storico e non verrà eliminato.')) return;
    const cancelled = await App._persistAppointment({ ...before, status: 'annullato', notes: App._withPtAudit(before?.notes, 'appuntamento annullato') }, before);
    if (!cancelled) return;
    if (CONFIG.SHEETS.enabled) Sheets.pushAppointment(cancelled);
    UI.closeModal();
    UI.showToast('Appuntamento annullato e conservato nello storico', 'success');
    Calendar.render();
  },
  async _deleteAppt(apptId) {
    if (App.isPortalPtMode()) {
      UI.showToast('Modalità PT: annulla l’appuntamento senza eliminarne lo storico', 'error');
      return;
    }
    const appt = State.getAppointments().find(a => a.id === apptId);
    if (appt?.serviceId === 'pt12') return App._markCancelled(apptId);
    if (!appt) return;
    if (!App.guardPortalEdit('appointment', appt)) return;
    const affectsCurrentCycle = appt.status === 'fatto' && appt.clientIds?.some(id => {
      const client = Services.getClient(id);
      return client && Services.serviceUsesPackageSessions(appt.serviceId) && Services.appointmentInCurrentPackageCycle(appt, client);
    });
    const impact = affectsCurrentCycle
      ? '\n\nÈ una lezione fatta del ciclo corrente: il residuo verrà aumentato automaticamente di 1.'
      : '';
    if (!confirm(`Eliminare definitivamente questo appuntamento?${impact}`)) return;

    const result = await SupabaseSync.deleteAppointment(apptId);
    if (result?.error) {
      UI.showToast('Appuntamento non eliminato: errore di sincronizzazione', 'error');
      return;
    }
    Services.deleteAppointment(apptId);
    const balance = Services.serviceUsesPackageSessions(appt.serviceId) && App._recalculateClientSessions
      ? await App._recalculateClientSessions(appt.clientIds || [])
      : { ok: true };
    UI.closeModal();
    UI.showToast(balance?.ok === false ? 'Appuntamento eliminato, residuo da verificare' : 'Appuntamento eliminato e conteggi aggiornati', balance?.ok === false ? 'info' : 'success');
    Calendar.render();
  },

  // ── MODAL CLIENTE ────────────────────────────────────
  openNewClient() {
    if (App.isPortalPtMode()) {
      UI.showToast('Modalità PT: la creazione cliente resta al gestionale studio', 'error');
      return;
    }
    App._renderClientModal(null);
  },
  openEditClient(cid) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App.openEditClient(cid));
    if (!App.guardStudioManagement()) return;
    if (!App.guardPortalEdit('client', cid)) {
      App.openPackageOverview(cid);
      return;
    }
    App._renderClientModal(cid);
  },
  openEditPackage(cid) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App.openEditPackage(cid));
    if (!App.guardPackageManagement(cid)) {
      App.openPackageOverview(cid);
      return;
    }
    App._renderClientModal(cid, true);
  },

  _renderClientModal(clientId, packageOnly = false) {
    if (packageOnly) {
      if (!App.guardPackageManagement(clientId)) return;
    } else if (!App.guardStudioManagement()) return;
    const client = clientId ? State.getClients().find(c => c.id === clientId) : null;
    const isEdit = !!client;
    if (App.isPortalPtMode() && (!clientId || !App.canEditClient(clientId))) {
      UI.showToast('Modalità PT: puoi modificare solo i tuoi clienti assegnati', 'error');
      return;
    }
    // Supporta sia vecchio schema stringa che nuovo array
    const curPkgs = client ? (Array.isArray(client.packageTypes) ? client.packageTypes : (client.packageType ? [client.packageType] : [])) : [];

    const pkgCheckboxes = Object.keys(CONFIG.PACKAGE_SERVICE_MAP).map(p => {
      const svcs = CONFIG.PACKAGE_SERVICE_MAP[p].map(id => CONFIG.SERVICES[id]?.label).filter(Boolean);
      return `<label class="checkbox-label">
        <input type="checkbox" name="pkg" value="${p}" ${curPkgs.includes(p)?'checked':''} onchange="App._onPackageChange(this)">
        <span>${p} <small style="color:var(--text3)">(${svcs.join(', ')})</small></span>
      </label>`;
    }).join('');

    const freqOptions = CONFIG.FREQUENCIES.map(f =>
      `<option value="${f}" ${client?.packageFrequency===f?'selected':''}>${f}</option>`
    ).join('');
    const curDays = Array.isArray(client?.giorniSettimana) ? client.giorniSettimana : [];
    const currentMetrics = client ? Services.getClientSessionMetrics(client) : null;
    const personalReadOnlyAttr = packageOnly ? 'disabled' : '';
    const dayOptions = ['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica'].map(g => `
      <label class="checkbox-label">
        <input type="checkbox" name="client-day" value="${g}" ${curDays.includes(g)?'checked':''} onchange="App._limitClientDays(this)">
        <span>${g.slice(0, 3)}</span>
      </label>`).join('');

    const html = `
      <div class="modal-header">
        <h3>${packageOnly ? 'Modifica pacchetto e giorni' : (isEdit?'Modifica Cliente':'Nuovo Cliente')}</h3>
        <button class="modal-close" onclick="UI.closeModal()">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-row">
          <div class="form-group">
            <label>Nome *</label>
            <input type="text" id="cl-nome" class="form-input" value="${client?.nome||''}" ${personalReadOnlyAttr}>
          </div>
          <div class="form-group">
            <label>Cognome *</label>
            <input type="text" id="cl-cognome" class="form-input" value="${client?.cognome||''}" ${personalReadOnlyAttr}>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Email</label>
            <input type="email" id="cl-email" class="form-input" value="${client?.email||''}" ${personalReadOnlyAttr}>
          </div>
          <div class="form-group">
            <label>Telefono</label>
            <input type="text" id="cl-telefono" class="form-input" value="${client?.telefono||''}" ${personalReadOnlyAttr}>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Data di nascita</label>
            <input type="date" id="cl-nascita" class="form-input" value="${client?.nascita||''}" ${personalReadOnlyAttr}>
          </div>
          <div class="form-group">
            <label>Codice fiscale</label>
            <input type="text" id="cl-codice-fiscale" class="form-input" value="${client?.codiceFiscale||''}" ${personalReadOnlyAttr}>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Documento</label>
            <input type="text" id="cl-documento" class="form-input" value="${client?.documento||''}" ${personalReadOnlyAttr}>
          </div>
          <div class="form-group">
            <label>Contatto emergenza</label>
            <input type="text" id="cl-contatto-emergenza" class="form-input" value="${client?.contattoEmergenza||''}" ${personalReadOnlyAttr}>
          </div>
        </div>
        <div class="form-group">
          <label>Indirizzo</label>
          <input type="text" id="cl-indirizzo" class="form-input" value="${client?.indirizzo||''}" ${personalReadOnlyAttr}>
        </div>

        <div class="form-section-label">Pacchetti acquistati</div>
        ${packageOnly ? '<div class="form-hint" style="margin-bottom:8px">Qui modifichi pacchetto, frequenza, sessioni totali e giorni acquistati. Le sedute gia in calendario restano sotto controllo nel Quadro pacchetto.</div>' : ''}
        <div class="checkbox-grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
          ${pkgCheckboxes}
        </div>

        <div id="package-calendar-preview" style="margin-top:10px"></div>
        ${isEdit && !App.isPortalPtMode() ? '<label class="checkbox-label" style="margin-top:12px"><input type="checkbox" id="cl-correct-sessions"> Dopo il salvataggio, correggi anche le sedute PT già in calendario e il riepilogo ore</label><p class="form-hint">Potrai scegliere periodo, secondo cliente e sedute da correggere, con anteprima prima della conferma.</p>' : ''}

        <div class="form-row" style="margin-top:12px">
          <div class="form-group">
            <label>Frequenza</label>
            <select id="cl-frequency" class="form-input" onchange="App._limitClientDays()">
              <option value="">— seleziona —</option>
              ${freqOptions}
            </select>
          </div>
          <div class="form-group">
            <label>Sessioni totali</label>
            <input type="number" id="cl-sessions-total" class="form-input" min="1" value="${client?.sessionsTotal ?? currentMetrics?.total ?? ''}" onchange="App._limitClientDays()">
          </div>
          <div class="form-group">
            <label>Sessioni residue automatiche</label>
            <div class="computed-field">
              ${client ? (currentMetrics?.total ? `${currentMetrics.remaining} residue · ${currentMetrics.completed} fatte nel ciclo · ${currentMetrics.lifetimeCompleted} complessive` : 'Imposta le sessioni totali') : 'Calcolate dopo il salvataggio'}
            </div>
            <div class="form-hint">Si aggiornano segnando le sedute come fatto.</div>
          </div>
        </div>

        <div class="form-group"><label>Partner PT 1:2 (obbligatorio per il pacchetto in coppia)</label>
          <select id="cl-pt-partner" class="form-input"><option value="">Seleziona secondo cliente</option>${State.getClients().filter(c=>c.id!==client?.id&&c.active!==false&&!/ibern/i.test(c.statoAbbonamento||'')).map(c=>`<option value="${App._escapeHtml(c.id)}" ${c.id===client?.ptPartnerId?'selected':''}>${App._escapeHtml([c.nome,c.cognome].filter(Boolean).join(' '))}</option>`).join('')}</select>
          <div class="form-hint">Confermando PT 1:2 associ entrambi e imposti anche il partner come PT 1:2. I pacchetti e gli incassi restano individuali.</div>
        </div>
        <div class="form-section-label">Giorni del pacchetto</div>
        <div class="checkbox-grid" style="grid-template-columns:repeat(auto-fill,minmax(90px,1fr))">
          ${dayOptions}
        </div>

        <div class="form-group">
          <label>Note</label>
          <textarea id="cl-notes" class="form-input" rows="2" ${personalReadOnlyAttr}>${App._escapeHtml(typeof PackageSchedule !== 'undefined' ? PackageSchedule.strip(typeof PackageLedger !== 'undefined' ? PackageLedger.strip(client?.notes || '') : (client?.notes || '')) : (typeof PackageLedger !== 'undefined' ? PackageLedger.strip(client?.notes || '') : (client?.notes || '')))}</textarea>
          ${client && String(client.notes || '').includes(PackageLedger.START)
            ? '<div class="form-hint">Lo storico economico è protetto e non viene mostrato in questo campo.</div>'
            : ''}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn-ghost" onclick="UI.closeModal()">Annulla</button>
        <button id="client-save-button" class="btn-primary" onclick="App._saveClient('${clientId||''}', ${packageOnly ? 'true' : 'false'})">
          ${isEdit?'Salva modifiche':'Salva cliente'}
        </button>
      </div>
    `;
    UI.openModal(html);
    App._onPackageChange();
    App._limitClientDays();
  },

  _frequencyMaxDaysValue(raw) {
    const n = parseInt((raw.match(/\d+/) || ['0'])[0], 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  },

  _maxClientDays() {
    return App._frequencyMaxDaysValue(document.getElementById('cl-frequency')?.value || '');
  },

  _limitClientDays(changed) {
    const max = App._maxClientDays();
    if (!max) return true;
    const checked = [...document.querySelectorAll('input[name="client-day"]:checked')];
    if (checked.length <= max) return true;
    if (changed) changed.checked = false;
    else checked.slice(max).forEach(input => { input.checked = false; });
    UI.showToast(`Il pacchetto prevede massimo ${max} giorni a settimana`, 'error');
    return false;
  },

  _onPackageChange(changed) {
    if (changed?.checked && ['PT 1:1', 'PT 1:2'].includes(changed.value)) {
      const other = changed.value === 'PT 1:1' ? 'PT 1:2' : 'PT 1:1';
      const previousFormat = document.querySelector(`input[name="pkg"][value="${other}"]`);
      if (previousFormat) previousFormat.checked = false;
    }
    const checked = [...document.querySelectorAll('input[name="pkg"]:checked')].map(el => el.value);
    const preview = document.getElementById('package-calendar-preview');
    if (!preview) return;
    if (checked.length === 0) { preview.innerHTML = ''; return; }
    const allSvcs = [...new Set(checked.flatMap(p => CONFIG.PACKAGE_SERVICE_MAP[p]||[]))];
    const labels  = allSvcs.map(id => CONFIG.SERVICES[id]).filter(Boolean);
    preview.innerHTML = `<div class="package-info">
      <span class="package-info-label">Servizi prenotabili:</span>
      ${labels.map(s=>`<span class="role-tag" style="background:${s.colorLight};color:${s.color};border-color:${s.color}44">${s.label}</span>`).join('')}
    </div>`;
  },

  _appointmentNotes() {
    const text=(document.getElementById('appt-notes')?.value||'').replaceAll('[ORARIO-PROVVISORIO]','').trim();
    const notes = text+(document.getElementById('appt-provisional')?.checked?'\n[ORARIO-PROVVISORIO]':'');
    const before = State.getAppointments().find(a => a.id === document.getElementById('appt-id')?.value);
    const clientIds = [...(document.getElementById('appt-clients')?.selectedOptions || [])].map(el => el.value);
    return App._preserveSessionNotes(notes, before, document.getElementById('appt-service')?.value, clientIds);
  },

  _preserveSessionNotes(notes, before, serviceId, clientIds) {
    // The editor hides session metadata; retain its participant cycle in both
    // availability checks and writes when only the PT/date/notes are changed.
    if (!before || before.serviceId !== serviceId ||
      JSON.stringify([...(before.clientIds || [])].sort()) !== JSON.stringify([...clientIds].sort())) return notes;
    const session = PTSessionModel.read(before);
    return session ? PTSessionModel.write({ notes }, session).notes : notes;
  },
  async _saveClient(clientId, packageOnly = false) {
    if (App._clientSaveBusy) return;
    if (packageOnly) {
      if (!App.guardPackageManagement(clientId)) return;
    } else if (!App.guardStudioManagement()) return;
    if (App.isPortalPtMode() && (!clientId || !App.canEditClient(clientId))) {
      UI.showToast('Modalità PT: puoi salvare solo i tuoi clienti assegnati', 'error');
      return;
    }
    const nome      = document.getElementById('cl-nome')?.value.trim();
    const cognome   = document.getElementById('cl-cognome')?.value.trim();
    const email     = document.getElementById('cl-email')?.value.trim();
    const telefono  = document.getElementById('cl-telefono')?.value.trim();
    const nascita   = document.getElementById('cl-nascita')?.value || null;
    const codiceFiscale = document.getElementById('cl-codice-fiscale')?.value.trim();
    const documento = document.getElementById('cl-documento')?.value.trim();
    const indirizzo = document.getElementById('cl-indirizzo')?.value.trim();
    const contattoEmergenza = document.getElementById('cl-contatto-emergenza')?.value.trim();
    const pkgs      = [...document.querySelectorAll('input[name="pkg"]:checked')].map(el=>el.value);
    const frequency = document.getElementById('cl-frequency')?.value;
    const sessTotal = parseInt(document.getElementById('cl-sessions-total')?.value)||0;
    if (!App._limitClientDays()) return;
    const giorniSettimana = [...document.querySelectorAll('input[name="client-day"]:checked')].map(el=>el.value);

    if (!nome||!cognome) { UI.showToast('Nome e cognome obbligatori','error'); return; }

    const clients = State.getClients();
    const currentClient = clientId ? clients.find(c => c.id === clientId) : null;
    // A type change never reconstructs balances from appointment history.
    const sessRem = currentClient ? Math.max(0, Number(currentClient.sessionsRemaining || 0) + sessTotal - Number(currentClient.sessionsTotal || 0)) : sessTotal;
    let rawNotes = packageOnly
      ? String(currentClient?.notes || '')
      : String(document.getElementById('cl-notes')?.value || '').trim();
    if (!packageOnly && currentClient && String(currentClient.notes || '').includes(PackageLedger.START)) {
      const ledger = PackageLedger.parse(currentClient);
      if (ledger.parseError) {
        UI.showToast('Cliente non salvato: lo storico pagamenti deve essere prima corretto', 'error');
        return;
      }
      rawNotes = PackageLedger.serialize(rawNotes, ledger);
    }
    if (!packageOnly && currentClient && typeof PackageSchedule !== 'undefined') rawNotes = PackageSchedule.preserve(rawNotes, currentClient.notes);
    const notes = packageOnly
      ? App._withPtAudit(rawNotes, 'pacchetto aggiornato')
      : rawNotes;
    const data = {
      nome, cognome, email, telefono, nascita, codiceFiscale, documento, indirizzo, contattoEmergenza,
      packageTypes: pkgs,
      ...(pkgs.length === 1 ? { tipoServizio: pkgs[0] } : {}),
      packageFrequency: frequency,
      giorniSettimana,
      ptPartnerId: pkgs.includes('PT 1:2') ? document.getElementById('cl-pt-partner')?.value || null : null,
      sessionsTotal: sessTotal, sessionsRemaining: sessRem,
      packageCycleStart: currentClient
        ? currentClient.packageCycleStart
        : App._dateStr(new Date()),
      notes, active: currentClient ? currentClient.active !== false : true,
    };

    const saved = currentClient ? { ...currentClient, ...data } : { id: State.genId('c'), ...data, packageStart: App._dateStr(new Date()) };
    const correctSessions = document.getElementById('cl-correct-sessions')?.checked;
    const button = document.getElementById('client-save-button');
    let errorBox = document.getElementById('client-save-error');
    if (!errorBox) { errorBox = document.createElement('p'); errorBox.id = 'client-save-error'; errorBox.setAttribute('role', 'alert'); errorBox.style.cssText = 'color:var(--red,#b91c1c);white-space:pre-wrap'; button?.closest('.modal-footer')?.before(errorBox); }
    errorBox.textContent = '';
    App._clientSaveBusy = true; if (button) button.disabled = true;
    try {
      const confirmed = await SupabaseSync.saveClientEdit(currentClient, saved);
      if (!confirmed || confirmed.error) throw new Error(confirmed?.error || 'Il server non ha confermato il salvataggio');
      const fresh = State.getClients(); const index = fresh.findIndex(c => c.id === confirmed.id);
      if (index >= 0) fresh[index] = confirmed; else fresh.push(confirmed);
      State.saveClients(fresh);
      if (CONFIG.SHEETS.enabled) Sheets.pushClient(confirmed);
      UI.closeModal();
      if (document.getElementById('view-clients')?.classList.contains('active')) Clients.render();
      UI.showToast(clientId ? 'Cliente aggiornato' : 'Cliente salvato', 'success');
      if (document.getElementById('view-situation')?.classList.contains('active')) ClientJourney.load();
      if (correctSessions) {
        PTSessionCorrection.open(confirmed.id);
      } else if (currentClient && !App.isPortalPtMode() && confirmed.sessionsRemaining > 0) {
        const previousFormat = App._packageServiceId(currentClient);
        const currentFormat = App._packageServiceId(confirmed);
        if (previousFormat !== currentFormat && [previousFormat, currentFormat].every(format => format === 'pt11' || format === 'pt12')) {
          App.openPackageOverview(confirmed.id, {regenerate: true});
        }
      }
    } catch (error) {
      errorBox.textContent = 'Salvataggio non riuscito: ' + (error.message || error);
    } finally { App._clientSaveBusy = false; if (button?.isConnected) button.disabled = false; }
  },

  // ── TRASFERIMENTO CLIENTE TRA PT ─────────────────────
  _assignedTrainer(client) {
    const trainerKeys = App._clientTrainerKeys(client);
    if (!trainerKeys.length) return null;
    return State.getOperators().find(operator =>
      App._operatorKeys(operator).some(key => trainerKeys.includes(key))
    ) || null;
  },

  _isPtAppointment(appt) {
    const service = Services.getService(appt?.serviceId);
    return !!service?.requiredRoles?.includes('PT');
  },

  _clientTransferPlan(clientId, fromDate) {
    const customer = State.getClients().find(client => client.id === clientId);
    const previousTrainerId = customer?.ptAssegnato || customer?.pt_assegnato || null;
    const appointments = State.getAppointments().filter(appt =>
      appt.date >= fromDate &&
      appt.status === 'prenotato' &&
      appt.clientIds?.includes(clientId) &&
      App._isPtAppointment(appt)
    );
    return appointments.filter(appt => ['pt11', 'pt12', 'circuit'].includes(appt.serviceId) &&
      appt.clientIds.length === 1 && appt.operatorId && appt.operatorId === previousTrainerId);
  },

  _refreshClientTransferSummary(clientId) {
    const summary = document.getElementById('transfer-client-summary');
    const fromDate = document.getElementById('transfer-effective-date')?.value;
    if (!summary || !fromDate) return;
    const plan = App._clientTransferPlan(clientId, fromDate);
    summary.textContent = `Prenotazioni individuali del referente da verificare: ${plan.length}. Le sedute già registrate, le sostituzioni e le sedute condivise conservano il PT assegnato. Il totale effettivo è confermato dal server alla decorrenza.`;
  },

  async _readClientTransferStatus(clientId) {
    const status = document.getElementById('transfer-client-status');
    const button = document.getElementById('transfer-client-confirm');
    if (!status || !button) return;
    button.disabled = true;
    const result = await window.CalendarAudit.call('client_transfer', { action: 'status', clientId });
    if (!status.isConnected) return;
    const trainer = State.getOperators().find(operator => operator.id === result.trainerId);
    const label = trainer ? App._operatorLabel(trainer) : result.trainerId;
    status.textContent = ({
      pending: `Passaggio a ${label} programmato dal ${result.effectiveDate}. Fino ad allora resta il referente attuale.`,
      failed: `Ultimo trasferimento non eseguito. ${result.error || 'Controlla il Calendario prima di programmare di nuovo.'}`,
      applied: `Ultimo trasferimento: ${result.moved} sedute riassegnate, ${result.preserved} conservate.${result.decisions?.length?' Apri in agenda le date da verificare con il trainer precedente: '+result.decisions.join(', '):''}`
    })[result.status] || result.error || '';
    button.disabled = result.status === 'pending' || !!result.error && result.status !== 'failed';
  },

  openTransferClient(clientId) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App.openTransferClient(clientId));
    if (!App.guardStudioManagement()) return;
    const client = State.getClients().find(item => item.id === clientId);
    if (!client || client.active === false) {
      UI.showToast('Puoi trasferire solo un cliente attivo', 'error');
      return;
    }

    const currentTrainer = App._assignedTrainer(client);
    const trainers = State.getOperators()
      .filter(operator => operator.active !== false)
      .filter(operator => Array.isArray(operator.roles) && operator.roles.includes('PT'));
    const availableTrainers = trainers.filter(operator => operator.id !== currentTrainer?.id);
    if (!availableTrainers.length) {
      UI.showToast('Non ci sono altri PT attivi disponibili', 'error');
      return;
    }

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const clientName = App._escapeHtml(`${client.nome || ''} ${client.cognome || ''}`.trim());
    const currentTrainerName = currentTrainer
      ? App._escapeHtml(App._operatorLabel(currentTrainer))
      : 'Non assegnato';
    const options = availableTrainers.map(operator =>
      `<option value="${App._escapeHtml(operator.id)}">${App._escapeHtml(App._operatorLabel(operator))}</option>`
    ).join('');

    const html = `
      <div class="modal-header">
        <div>
          <h3>Trasferisci cliente</h3>
          <p class="modal-subtitle">${clientName}</p>
        </div>
        <button class="modal-close" onclick="UI.closeModal()">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-row">
          <div class="form-group">
            <label>PT attuale</label>
            <div class="computed-field">${currentTrainerName}</div>
          </div>
          <div class="form-group">
            <label>Nuovo PT *</label>
            <select id="transfer-new-operator" class="form-input">
              <option value="">— seleziona —</option>
              ${options}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Decorrenza del trasferimento</label>
          <input id="transfer-effective-date" class="form-input" type="date" value="${today}" min="${today}"
                 onchange="App._refreshClientTransferSummary('${client.id}')">
        </div>
        <div id="transfer-client-summary" class="computed-field" style="line-height:1.6"></div>
        <p id="transfer-client-status" role="status"></p>
        <div class="form-hint" style="margin-top:10px">
          Dalla data scelta il nuovo PT diventa referente. Le sostituzioni, le sedute condivise e lo storico restano associati ai rispettivi appuntamenti.
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn-ghost" onclick="UI.closeModal()">Annulla</button>
        <button id="transfer-client-confirm" class="btn-primary" onclick="App._transferClient('${client.id}')">Conferma trasferimento</button>
      </div>
    `;
    UI.openModal(html);
    App._refreshClientTransferSummary(client.id);
    void App._readClientTransferStatus(client.id);
  },

  async _transferClient(clientId) {
    if (!App.guardStudioManagement() || App._clientTransferBusy) return;
    const customer = State.getClients().find(item => item.id === clientId && item.active !== false);
    const trainerId = document.getElementById('transfer-new-operator')?.value;
    const effectiveDate = document.getElementById('transfer-effective-date')?.value;
    const trainer = State.getOperators().find(operator => operator.id === trainerId && operator.active !== false && operator.roles?.includes('PT'));
    const previousTrainerId = customer?.ptAssegnato || customer?.pt_assegnato || null;
    if (!customer || !trainer || trainerId === previousTrainerId || !effectiveDate) {
      UI.showToast('Seleziona un nuovo PT attivo e la decorrenza', 'error');
      return;
    }
    const newTrainer = App._operatorLabel(trainer);
    if (!confirm(`Trasferire ${customer.nome} ${customer.cognome} a ${newTrainer} dal ${effectiveDate}?`)) return;
    const payload = { action: 'schedule', clientId, previousTrainerId, trainerId, effectiveDate };
    const fingerprint = JSON.stringify(payload);
    if (App._clientTransferRequest?.fingerprint !== fingerprint) {
      App._clientTransferRequest = { fingerprint, id: crypto.randomUUID() };
    }
    App._clientTransferBusy = true;
    const button = document.getElementById('transfer-client-confirm');
    if (button) button.disabled = true;
    try {
      const result = await window.CalendarAudit.call('client_transfer', { ...payload, requestId: App._clientTransferRequest.id });
      if (result.status === 'pending') {
        App._clientTransferRequest = null;
        UI.closeModal();
        UI.showToast(`Trasferimento a ${newTrainer} programmato dal ${result.effectiveDate}`, 'success');
      } else if (result.status === 'applied') {
        App._clientTransferRequest = null;
        await SupabaseSync.pullAll();
        UI.closeModal();
        Calendar.render();
        if (document.getElementById('view-clients')?.classList.contains('active')) Clients.render();
        UI.showToast(`Cliente trasferito a ${newTrainer} · ${result.moved} sedute aggiornate, ${result.preserved} conservate`+(result.decisions?.length?' · Apri in Agenda e scegli il trainer per '+result.decisions.join(', '):''), result.decisions?.length?'warning':'success');
      } else {
        UI.showToast(result.error || 'Trasferimento da verificare prima di riprovare', 'error');
      }
    } catch (error) {
      UI.showToast(error.message || 'Trasferimento da verificare prima di riprovare', 'error');
    } finally {
      App._clientTransferBusy = false;
      if (button?.isConnected) button.disabled = false;
    }
  },

  // ── QUADRO PACCHETTO CLIENTE ─────────────────────────
  _packageServiceId(client) {
    const pkgs = Array.isArray(client?.packageTypes) ? client.packageTypes : [];
    if (pkgs.includes('PT 1:1')) return 'pt11';
    if (pkgs.includes('PT 1:2')) return 'pt12';
    if (pkgs.includes('Circuit')) return 'circuit';
    if (pkgs.includes('Valutazioni') || pkgs.includes('Visbody')) return 'visbody';
    if (pkgs.includes('Baiobit')) return 'baiobit';
    return null;
  },

  _withPackageCycle(notes, cycleStart, cycleId = '') {
    const clean = String(notes || '')
      .replace(/\n?\[CICLO-PACCHETTO\s+\d{4}-\d{2}-\d{2}\]/gi, '')
      .replace(/\n?\[CICLO-PACCHETTO-ID\s+[a-zA-Z0-9_-]+\]/gi, '')
      .trim();
    const marker = cycleStart ? `[CICLO-PACCHETTO ${cycleStart}]` : '';
    const idMarker = cycleId ? `[CICLO-PACCHETTO-ID ${cycleId}]` : '';
    return [clean, marker, idMarker].filter(Boolean).join('\n');
  },

  _fmtMoney(value) {
    return new Intl.NumberFormat('it-IT', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 2,
    }).format(Number(value || 0));
  },

  _packageLedger(client, metrics = {}) {
    try {
      return PackageLedger.ensure(client, metrics);
    } catch (error) {
      return { version: 1, cycles: [], parseError: error.message || String(error) };
    }
  },

  _packagePaymentStatusClass(status) {
    const normalized = String(status || '').toLowerCase();
    if (normalized === 'pagato') return 'paid';
    if (normalized === 'parziale') return 'partial';
    if (normalized.includes('riconciliare')) return 'reconcile';
    return 'open';
  },

  _updateRenewalPaymentPreview() {
    const total = Number(document.getElementById('pkg-renew-amount')?.value || 0);
    const paid = Number(document.getElementById('pkg-renew-paid')?.value || 0);
    const preview = document.getElementById('pkg-renew-payment-preview');
    if (!preview) return;
    const status = PackageLedger.normalizeStatus(total, paid);
    const balance = Math.max(0, PackageLedger.roundMoney(total - paid));
    preview.className = `package-payment-preview ${App._packagePaymentStatusClass(status)}`;
    preview.innerHTML = `<strong>${App._escapeHtml(status)}</strong><span>Incassato ${App._fmtMoney(paid)} · saldo ${App._fmtMoney(balance)}</span>`;
  },

  _selectedRenewalDays() {
    return [...document.querySelectorAll('input[name="pkg-renew-day"]:checked')].map(element => element.value);
  },

  _onRenewalFrequencyChange() {
    const frequencySelect = document.getElementById('pkg-renew-frequency');
    const sessionsInput = document.getElementById('pkg-renew-count');
    const currentDaysPerWeek = Number(frequencySelect?.getAttribute('data-current-days-per-week') || 0);
    const currentSessions = Number(frequencySelect?.getAttribute('data-current-sessions') || 0);
    const nextDaysPerWeek = App._frequencyMaxDaysValue(String(frequencySelect?.value || ''));
    if (
      sessionsInput &&
      currentDaysPerWeek > 0 &&
      nextDaysPerWeek > 0 &&
      currentSessions > 0 &&
      currentSessions % currentDaysPerWeek === 0
    ) {
      sessionsInput.value = String((currentSessions / currentDaysPerWeek) * nextDaysPerWeek);
    }
    return App._updateRenewalPlanPreview();
  },

  _renewalSchedulingStart(fromDate, time) {
    const cursor = App._parseDate(fromDate);
    const now = new Date();
    const today = App._dateStr(now);
    if (App._dateStr(cursor) < today) {
      cursor.setTime(App._parseDate(today).getTime());
    }
    const timeParts = String(time || '').split(':').map(Number);
    const timeMinutes = (timeParts[0] * 60) + timeParts[1];
    const nowMinutes = (now.getHours() * 60) + now.getMinutes();
    if (App._dateStr(cursor) === today && Number.isFinite(timeMinutes) && timeMinutes <= nowMinutes) {
      cursor.setDate(cursor.getDate() + 1);
    }
    return App._dateStr(cursor);
  },

  _firstRenewalPlanDate(fromDate, time, days) {
    if (!fromDate || !time || !Array.isArray(days) || !days.length) return '';
    const cursor = App._parseDate(App._renewalSchedulingStart(fromDate, time));
    const wanted = new Set(days);
    for (let guard = 0; guard < 14; guard += 1) {
      const date = App._dateStr(cursor);
      if (wanted.has(App._weekdayName(date))) return date;
      cursor.setDate(cursor.getDate() + 1);
    }
    return '';
  },

  _renewChoice(){
    const b=document.getElementById('renew-slots')
    const picked=Array.from(b.querySelectorAll('input:checked'),x=>Number(x.value))
    return picked.length && picked.length===b.querySelectorAll('input').length ? null : picked
  },
  _renewalPlanValidation() {
    try {
      const current=Services.getClient(document.getElementById('pkg-renew-start').dataset.client)
      const fromDate=document.getElementById('pkg-renew-start').value,sessions=Number(document.getElementById('pkg-renew-count').value)
      const cfg=document.getElementById('pkg-renew-start').dataset
 const group=current.ptPartnerId?[current,Services.getClient(current.ptPartnerId)]:[{...current,splitStart:cfg.begins,skipDay:cfg.skip}]
      const box=document.getElementById('renew-slots')
      const available=RenewalPolicy.plan(group,fromDate,sessions).slots
      const key=JSON.stringify([current.id,fromDate,available])
      if(box.dataset.key!==key){
        box.dataset.key=key
        box.innerHTML='<legend style="position:absolute;clip-path:inset(50%)">Orari abituali per il rinnovo</legend>'+available.map(s=>'<label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:12px;background:white;border:1px solid #c4d5e6;border-radius:10px;color:#183852"><input style="width:18px;height:18px;accent-color:#036952" type="checkbox" checked value="'+s.day+'"> '+['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'][s.day]+' · '+s.time+'</label>').join('')
        if(box.dataset.picked){
          const picked=JSON.parse(box.dataset.picked)
          for(const input of box.querySelectorAll('input'))input.checked=picked.includes(input.value)
        }
        box.onchange=()=>{
          box.dataset.picked=JSON.stringify([...box.querySelectorAll('input:checked')].map(x=>x.value))
          App._updateRenewalPlanPreview()
        }
        document.getElementById('renew-all').onclick=()=>{
          delete box.dataset.picked
          for(const input of box.querySelectorAll('input'))input.checked=true
          App._updateRenewalPlanPreview()
        }
      }
      document.getElementById('renew-picked').textContent=box.querySelectorAll('input:checked').length+' su '+available.length
      const choice=App._renewChoice()
      const {slots,rows}=RenewalPolicy.plan(group,fromDate,sessions,choice)
      const warning = sessions % slots.length ? 'Il numero di sedute non è un multiplo delle fasce settimanali. Verifica le date in anteprima.' : '';
      return {ok:true,warning,fromDate,sessions,frequency:slots.length+' volte a settimana',days:slots.map(s=>['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'][s.day]),time:rows[0].time,rows,message:rows.map(r=>r.date+' '+r.time+' · '+r.duration+' min').join(' / ')}
    }catch(e){return {ok:false,message:e.message}}
  },

  _updateRenewalPlanPreview() {
    const validation = App._renewalPlanValidation();
    const checkSlots=document.getElementById('renew-check-slots')
    if(checkSlots)checkSlots.disabled=!validation.ok||!!PackageLedger.parseError
    if(!validation.ok&&document.getElementById('renew-picked')&&!document.querySelector('#renew-slots input:checked'))document.getElementById('renew-picked').textContent='Nessuna fascia'

    const preview = document.getElementById('pkg-renew-plan-preview');
    if (preview) {
      preview.className = `package-renewal-plan-preview ${validation.ok ? (validation.warning ? 'warn' : 'ok') : 'error'}`;
      preview.textContent = validation.message;
      if(validation.ok&&validation.rows){
        const grid=document.createElement('div')
        grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(182px,1fr));gap:7px'
        for(const [i,row] of validation.rows.entries()){
          const cell=document.createElement('div')
          cell.style.cssText='background:white;border:1px solid #d5e0e9;border-radius:8px;padding:8px 10px;color:#152e44;font-size:14px;line-height:1.45'
          const d=new Date(row.date+'T12:00Z').toLocaleDateString('it-IT',{weekday:'short',day:'2-digit',month:'short',timeZone:'Europe/Rome'})
          cell.textContent=String(i+1).padStart(2,'0')+'   ·   '+d+'   ·   '+row.time
          grid.append(cell)
        }
        preview.textContent=validation.rows.length+' sedute · '+[...new Set(validation.rows.map(r=>r.duration))].join(' / ')+' min'
        if (validation.warning) preview.textContent += ' · ' + validation.warning;
        const dateInput=document.getElementById('pkg-renew-start')
 if(dateInput.dataset.skip&&dateInput.value===dateInput.dataset.begins)preview.textContent+=' · '+dateInput.dataset.skip.split('-').reverse().join('/')+' escluso solo per questo rinnovo'
 preview.append(grid)
      }
    }
    const submitButton = document.getElementById('pkg-renew-submit');
    if (submitButton) {
      submitButton.disabled = submitButton.getAttribute('data-ledger-ready') !== 'true' || !validation.ok;
    }
    return validation;
  },

  _packageHistoryRows(client, ledger) {
    if (ledger?.parseError) {
      return `<tr><td colspan="10" class="package-ledger-error">${App._escapeHtml(ledger.parseError)}</td></tr>`;
    }
    if (!ledger?.cycles?.length) {
      return '<tr><td colspan="10" class="text-muted">Nessun ciclo registrato.</td></tr>';
    }
    return [...ledger.cycles].reverse().map((cycle, reverseIndex) => {
      const number = ledger.cycles.length - reverseIndex;
      const finance = PackageLedger.cycleFinancial(cycle);
      const payments = Array.isArray(cycle.payments) ? cycle.payments : [];
      const lastPayment = payments.length ? payments[payments.length - 1] : null;
      const snapshot = cycle.voidedAt
        ? `Annullato · ${Number(cycle.sessionsCompletedAtClose || 0)}/${Number(cycle.sessionsTotal || 0)} fatte`
        : cycle.closedAt
        ? `${Number(cycle.sessionsCompletedAtClose || 0)}/${Number(cycle.sessionsTotal || 0)} fatte`
        : `${Number(cycle.sessionsTotal || 0)} acquistate`;
      const cycleDays = Array.isArray(cycle.days) ? cycle.days : [];
      const cyclePlan = cycle.frequency
        ? `<strong>${App._escapeHtml(cycle.frequency)}</strong><span class="package-cycle-source">${App._escapeHtml(cycleDays.join(', ') || 'Giorni non registrati')}</span>`
        : `<span class="text-muted">Non registrato</span>${cycleDays.length ? `<span class="package-cycle-source">${App._escapeHtml(cycleDays.join(', '))}</span>` : ''}`;
      const cycleSource = cycle.voidedAt
        ? `Rinnovo annullato${cycle.voidReason ? `<span class="package-cycle-source">${App._escapeHtml(cycle.voidReason)}</span>` : ''}`
        : (cycle.source === 'renewal' ? 'Rinnovo' : 'Importato');
      return `
        <tr>
          <td><strong>#${number}</strong><span class="package-cycle-source">${cycleSource}</span></td>
          <td>${App._escapeHtml(App._fmtLongDate(cycle.startDate))}</td>
          <td>${snapshot}</td>
          <td>${cyclePlan}</td>
          <td>${App._fmtMoney(finance.total)}</td>
          <td>${App._fmtMoney(finance.paid)}</td>
          <td><strong>${App._fmtMoney(finance.balance)}</strong></td>
          <td><span class="package-payment-badge ${cycle.voidedAt ? 'voided' : App._packagePaymentStatusClass(finance.status)}">${cycle.voidedAt ? 'Annullato' : App._escapeHtml(finance.status)}</span></td>
          <td>${lastPayment ? `${App._escapeHtml(App._fmtLongDate(lastPayment.date))}<br><span class="text-muted">${App._escapeHtml(lastPayment.method || 'Non indicato')}</span>` : '—'}</td>
          <td>${payments.length}</td>
        </tr>`;
    }).join('');
  },

  _packagePaymentMovementRows(client, cycle) {
    const payments = Array.isArray(cycle?.payments) ? cycle.payments : [];
    if (!payments.length) {
      return '<tr><td colspan="6" class="text-muted">Nessun movimento registrato nel ciclo.</td></tr>';
    }
    return [...payments].reverse().map(payment => {
      const isReversed = payments.some(item => item.kind === 'storno' && item.reversesPaymentId === payment.id);
      const amount = Number(payment.amount || 0);
      const signedAmount = payment.kind === 'storno' ? -Math.abs(amount) : amount;
      const type = payment.kind === 'storno'
        ? 'Storno'
        : payment.kind === 'rettifica' ? 'Rettifica' : 'Incasso';
      const canReverse = payment.kind !== 'storno' && amount > 0 && !isReversed;
      return `
        <tr>
          <td>${App._escapeHtml(App._fmtLongDate(payment.date))}</td>
          <td><span class="package-movement-kind ${payment.kind || 'incasso'}">${type}</span></td>
          <td><strong class="${signedAmount < 0 ? 'package-negative-amount' : ''}">${signedAmount < 0 ? '−' : '+'}${App._fmtMoney(Math.abs(signedAmount))}</strong></td>
          <td>${App._escapeHtml(payment.method || 'Non indicato')}</td>
          <td>${App._escapeHtml(payment.note || '—')}${isReversed ? '<br><span class="text-muted">Movimento stornato</span>' : ''}</td>
          <td>${canReverse ? `<button class="btn btn-sm" onclick="App._reversePackagePayment('${client.id}','${App._escapeHtml(payment.id)}')">Storna</button>` : '—'}</td>
        </tr>`;
    }).join('');
  },

  _packageAppointments(client, includeNutrition = true) {
    const packageAppointments = Services.getClientPackageAppointments(client);
    const nutritionAppointments = includeNutrition
      ? State.getAppointments().filter(a =>
          a.status !== 'annullato' &&
          Array.isArray(a.clientIds) &&
          a.clientIds.includes(client.id) &&
          (a.serviceId === 'nutrizione' || a.serviceId === 'check')
        )
      : [];
    return [...new Map([...packageAppointments, ...nutritionAppointments].map(a => [a.id, a])).values()]
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
  },

  _fmtLongDate(dateStr) {
    if (!dateStr) return '—';
    const parts = String(dateStr).split('-').map(Number);
    const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' });
  },

  _dateStr(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  },

  _parseDate(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return new Date();
    return new Date(parts[0], parts[1] - 1, parts[2]);
  },

  _weekdayName(dateStr) {
    const names = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
    const d = App._parseDate(dateStr);
    return names[d.getDay()];
  },

  _packageSlotForDate(client, date) {
    const serviceId = App._packageServiceId(client);
    const candidates = App._packageAppointments(client, false).filter(a =>
      a.serviceId === serviceId && ['prenotato', 'fatto'].includes(a.status) &&
      Services.appointmentInCurrentPackageCycle(a, client)
    ).sort((a, b) => `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`));
    const reference = candidates.find(a => App._weekdayName(a.date) === App._weekdayName(date));
    const sameSlot = candidates.length && candidates.every(a =>
      a.startTime === candidates[0].startTime && a.operatorId === candidates[0].operatorId &&
      a.durationMin === candidates[0].durationMin);
    const slot = reference || (sameSlot ? candidates[0] : null);
    const configured = globalThis.PackageSchedule?.at(client, date)?.find(s => s.day === App._parseDate(date).getDay());
    if (configured) return { startTime: configured.time, operatorId: client.ptAssegnato || slot?.operatorId, durationMin: slot?.durationMin || 60, bufferMin: slot?.bufferMin ?? 10 };
    return slot ? { startTime: slot.startTime, operatorId: client.ptAssegnato || slot.operatorId,
      durationMin: slot.durationMin, bufferMin: slot.bufferMin } : null;
  },

  _suggestPackageDates(client, count, options = {}) {
    const configured = globalThis.PackageSchedule?.at(client, App._dateStr(new Date()));
    const days = Array.isArray(options.days) ? options.days : configured ? configured.map(s => PackageSchedule.days[s.day]) : (Array.isArray(client.giorniSettimana) ? client.giorniSettimana : []);
    if (!days.length || count <= 0) return [];

    const wanted = new Set(days);
    const trainingServiceId = App._packageServiceId(client);
    const existing = App._packageAppointments(client, false).filter(a => a.serviceId === trainingServiceId && Services.appointmentInCurrentPackageCycle(a, client));
    const usedDates = new Set(existing.map(a => a.date));
    const lastPlanned = existing[existing.length - 1]?.date;
    const today = App._dateStr(new Date());
    const startSeed = options.fromDate || [today, client.packageStart, lastPlanned].filter(Boolean).sort().pop();
    const cursor = App._parseDate(startSeed);
    if (!options.includeStart && usedDates.has(App._dateStr(cursor))) cursor.setDate(cursor.getDate() + 1);

    const out = [];
    for (let guard = 0; out.length < count && guard < 420; guard += 1) {
      const date = App._dateStr(cursor);
      const effectiveSlots = !Array.isArray(options.days) && globalThis.PackageSchedule?.at(client, date);
      const matches = effectiveSlots ? effectiveSlots.some(s => s.day === cursor.getDay()) : wanted.has(App._weekdayName(date));
      if (matches && !usedDates.has(date)) {
        out.push(date);
        usedDates.add(date);
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  },

  _setPackageWorkspace(mode = 'lessons') {
    const showFinance = mode === 'finance';
    document.querySelectorAll('.package-lessons-only').forEach(element => {
      element.hidden = showFinance;
    });
    document.querySelectorAll('.package-finance-only').forEach(element => {
      element.hidden = !showFinance;
    });

    // Keep the live renewal controls and their listeners together in the active workspace.
    const manual = document.getElementById('pkg-manual-renewal');
    const status = document.getElementById('pkg-expected-renewal');
    const anchor = document.getElementById('pkg-renewal-anchor');
    if (manual && status && anchor) {
      if (showFinance) manual.before(status);
      else anchor.after(status);
    }

    const lessonsButton = document.getElementById('pkg-workspace-lessons');
    const financeButton = document.getElementById('pkg-workspace-finance');
    lessonsButton?.classList.toggle('active', !showFinance);
    financeButton?.classList.toggle('active', showFinance);
    lessonsButton?.setAttribute('aria-pressed', String(!showFinance));
    financeButton?.setAttribute('aria-pressed', String(showFinance));

    const lessonsFooter = document.getElementById('pkg-footer-lessons');
    const financeFooter = document.getElementById('pkg-footer-finance');
    if (lessonsFooter) lessonsFooter.hidden = !showFinance;
    if (financeFooter) financeFooter.hidden = showFinance;

    const body = document.querySelector('.package-overview');
    if (body) body.scrollTo({ top: 0, behavior: 'smooth' });
    if (showFinance && typeof SharedFinance !== 'undefined') SharedFinance.refresh();
  },

  _openPackageFinance(clientId) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App._openPackageFinance(clientId));
    App.openPackageOverview(clientId);
    if (!App.isPortalPtMode()) App._setPackageWorkspace('finance');
  },

  _groupPackageLessons(client, appointments, ledger, currentCycle, context) {
    const groups = { current: [], renewal: [], outside: [], extras: [], history: [] };
    const closedById = new Map();
    const closedByStart = new Map();
    for (const cycle of ledger.cycles) {
      if (cycle === currentCycle || (!cycle.closedAt && !cycle.voidedAt)) continue;
      const group = { start: cycle.startDate || '', voided: !!cycle.voidedAt, rows: [] };
      groups.history.push(group);
      if (cycle.id) closedById.set(cycle.id, group);
      if (group.start) closedByStart.set(group.start, closedByStart.has(group.start) ? null : group);
    }

    const unregistered = new Map();
    for (const appointment of appointments) {
      if (!Services.serviceUsesPackageSessions(appointment.serviceId)) {
        groups.extras.push(appointment);
        continue;
      }
      if (PTSessionModel.renewal(appointment)) {
        groups.renewal.push(appointment);
        continue;
      }
      const participant = PTSessionModel.cycle(appointment, client.id);
      const id = participant ? participant.cycleId : Services.extractAppointmentPackageCycleId(appointment);
      const start = (participant ? participant.start : Services.extractAppointmentPackageCycle(appointment)) || '';
      const closed = id ? closedById.get(id) : start !== context.start && closedByStart.get(start);
      const explicitlyEarlier = context.start && start && start < context.start && (!context.id || id !== context.id);
      if (!closed && !explicitlyEarlier && Services.appointmentInCurrentPackageCycle(appointment, client, context)) {
        groups.current.push(appointment);
      } else if (appointment.status === 'prenotato') {
        groups.outside.push(appointment);
      } else if (closed) {
        closed.rows.push(appointment);
      } else {
        const key = id ? 'id:' + id : 'start:' + start;
        if (!unregistered.has(key)) unregistered.set(key, { start, rows: [] });
        const group = unregistered.get(key);
        group.start ||= start;
        group.rows.push(appointment);
      }
    }
    groups.history.push(...unregistered.values());
    groups.history.sort((a, b) => (b.start || b.rows[0]?.date || '').localeCompare(a.start || a.rows[0]?.date || ''));
    return groups;
  },

  openPackageOverview(clientId, {regenerate = false} = {}) {
    if (!App.guardPackageManagement(clientId)) return;
    const client = State.getClients().find(c => c.id === clientId);
    if (!client) return;
    if (App.isSummaryCalendar()) return regenerate
      ? App.withCalendarHistory(() => App.openPackageOverview(clientId, {regenerate}))
      : App._openClientHistory(client);

    const isArchived = client.active === false;
    const storedArchivedStatus = String(client.statoAbbonamento || client.stato_abbonamento || '').trim();
    const archivedStatus = !storedArchivedStatus || (isArchived && storedArchivedStatus.toLowerCase() === 'attivo')
      ? 'Archiviato'
      : storedArchivedStatus;
    const metrics = Services.getClientSessionMetrics(client);
    const expectedAppointments = State.getAppointments().filter(a => a.status !== 'annullato' &&
      a.clientIds?.includes(clientId) && String(a.notes || '').includes('[RINNOVO-PREVISTO '));
    const packageLedger = App._packageLedger(client, metrics);
    const currentPackageCycle = packageLedger.parseError ? null : PackageLedger.currentCycle(packageLedger);
    const managedPayment = !!currentPackageCycle?.managedBy && currentPackageCycle.managedBy !== client.id;
    const currentFinance = PackageLedger.cycleFinancial(currentPackageCycle || {
      amount: client.importo || 0,
      openingPaidAmount: String(client.statoPagamento || '').toLowerCase() === 'pagato' ? Number(client.importo || 0) : 0,
      payments: [],
    });
    const canOfferRenewalUndo = currentPackageCycle?.source === 'renewal' && !currentPackageCycle?.voidedAt;
    const renewalUndoBlocks = [];
    if (currentPackageCycle?.id && State.getAppointments().some(a => a.clientIds?.includes(client.id) && globalThis.PTSessionModel?.cycle(a,client.id)?.cycleId === currentPackageCycle.id)) renewalUndoBlocks.push('il ciclo ha sedute condivise: serve una correzione coordinata della coppia');
    if (metrics.completed > 0 || metrics.noShow > 0) renewalUndoBlocks.push('ci sono sedute già fatte o no-show');
    if (currentFinance.paid > 0.009) renewalUndoBlocks.push('prima occorre stornare gli incassi del rinnovo');
    const financialSummary = PackageLedger.summary([client]);
    const pkgs = Array.isArray(client.packageTypes) ? client.packageTypes : [];
    const configuredDays = globalThis.PackageSchedule?.at(client, App._dateStr(new Date()));
    const days = configuredDays ? configuredDays.map(s => PackageSchedule.days[s.day]) : (Array.isArray(client.giorniSettimana) ? client.giorniSettimana : []);
    const serviceId = App._packageServiceId(client);
    const service = serviceId ? Services.getService(serviceId) : null;
    const appointments = App._packageAppointments(client, true);
    const cycleContext = Services.getPackageCycleContext(client);
    const lessonGroups = App._groupPackageLessons(client, [...appointments].reverse(), packageLedger, currentPackageCycle, cycleContext);
    const operators = State.getOperators()
      .filter(o => o.active !== false)
      .filter(o => !App.isPortalPtMode() || App._operatorKeys(o).some(key => App._operatorKeys(App.currentPortalOperator()).includes(key)));
    const suggested = App._suggestPackageDates(client, metrics.toSchedule).slice(0, 8);
    const hasTotal = metrics.total > 0;
    const today = App._dateStr(new Date());
    const defaultRenewalStart = today;
    const parsedCurrentFrequency = App._frequencyMaxDaysValue(String(client.packageFrequency || ''));
    const renewalFrequencies = Array.isArray(CONFIG.FREQUENCIES) && CONFIG.FREQUENCIES.length
      ? CONFIG.FREQUENCIES
      : ['1x settimana', '2x settimana', '3x settimana', 'Bisettimanale', 'Mensile', 'Su richiesta'];
    const renewalFrequency = renewalFrequencies.includes(client.packageFrequency)
      ? client.packageFrequency
      : (parsedCurrentFrequency && parsedCurrentFrequency <= 3 ? `${parsedCurrentFrequency}x settimana` : renewalFrequencies[0]);
    const renewalFrequencyOptions = renewalFrequencies.map(frequency =>
      `<option value="${App._escapeHtml(frequency)}" ${frequency === renewalFrequency ? 'selected' : ''}>${App._escapeHtml(frequency)}</option>`
    ).join('');
    const renewalDefaultAppointment = appointments.find(appointment => appointment.serviceId === serviceId && appointment.date >= today);
    const renewalDefaultTime = renewalDefaultAppointment?.startTime || '';
    const renewalDefaultOperatorId = client.ptAssegnato || '';
    const packageTrainer = App._assignedTrainer(client);
    const packageTrainerLabel = packageTrainer ? App._operatorLabel(packageTrainer) : 'Non assegnato';
    const planningDays = ['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica'].map(g => `
      <label class="checkbox-label package-plan-day">
        <input type="checkbox" name="pkg-plan-day" value="${g}" ${days.includes(g) ? 'checked' : ''} onchange="App._limitPackagePlanDays('${client.id}', this)">
        <span>${g.slice(0, 3)}</span>
      </label>`).join('');
    const renewalDays = ['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica'].map(day => `
      <label class="checkbox-label package-plan-day">
        <input type="checkbox" name="pkg-renew-day" value="${day}" ${days.includes(day) ? 'checked' : ''} onchange="App._updateRenewalPlanPreview()">
        <span>${day.slice(0, 3)}</span>
      </label>`).join('');

    const lessonRow = (a, section) => {
      const svc = Services.getService(a.serviceId);
      const isCurrentCycle = section === 'current';
      const cycleLabel = section === 'renewal' ? PTSessionModel.renewal(a) :
        { current: 'Ciclo corrente', outside: 'Fuori ciclo', history: 'Storico', extras: 'Servizio extra' }[section];
      const canEditRow = !isArchived && App.canEditAppointment(a);
      const rowReadOnlyAttr = canEditRow ? '' : 'disabled';
      const canInclude = canEditRow && section === 'outside' && a.date >= today && a.clientIds?.length === 1 &&
        metrics.toSchedule > 0 && !Services.appointmentInCurrentPackageCycle(a, client, cycleContext);
      const operatorOptions = operators
        .map(op => `<option value="${op.id}" ${a.operatorId === op.id ? 'selected' : ''}>${op.nome} ${op.cognome}</option>`)
        .join('');
      const statusOptions = PTSessionModel.statusOptions(a,CONFIG.STATUS).map(({value,label}) =>
        `<option value="${value}" ${PTSessionModel.statusValue(a)===value?'selected':''}>${label}</option>`
      ).join('');
      return `
        <tr role="row">
          <td role="cell" data-label="Data">
            ${!App.isPortalPtMode() && canEditRow && isCurrentCycle && a.status === 'prenotato' && a.date >= today && a.clientIds?.length === 1 ? `<input type="checkbox" name="pkg-batch-session" onchange="App._updatePackageTimeBatchSummary()" value="${a.id}" aria-label="Seleziona seduta del ${a.date} alle ${a.startTime}">` : ''}
            <input id="pkg-date-${a.id}" aria-label="Data della seduta" class="form-input package-date-input" type="date" value="${a.date}" ${rowReadOnlyAttr}>
          </td>
          <td role="cell" data-label="Ora">
            <div class="time-edit-cell">
              <input id="pkg-time-${a.id}" aria-label="Ora della seduta" class="form-input package-time-input" type="time" value="${a.startTime}" step="900" ${rowReadOnlyAttr}>
            </div>
          </td>
          <td role="cell" data-label="Servizio"><span class="role-tag">${svc?.label || a.serviceId}</span></td>
          <td role="cell" data-label="PT">
            ${canEditRow ? `<select id="pkg-operator-${a.id}" aria-label="PT della seduta" class="form-input package-operator-input">
              <option value="">—</option>
              ${operatorOptions}
            </select>` : `<span class="text-muted">${Services.operatorFullName(a.operatorId) || '—'}</span>`}
          </td>
          <td role="cell" data-label="Stato">
            ${canEditRow ? `<select id="pkg-status-${a.id}" aria-label="Stato della seduta" class="form-input package-status-input">
              ${statusOptions}
            </select>` : `<span class="status-pill status-${a.status}">${PTSessionModel.statusLabel(a,CONFIG.STATUS)}</span>`}
          </td>
          <td role="cell" data-label="Ciclo"><span class="role-tag package-lesson-cycle">${cycleLabel}</span>${a.status==='prenotato'&&a.date<today?'<p role="alert">Esito da verificare · nessuna presenza attribuita</p>':''}${canInclude ? `<button class="btn" onclick="App._includeAppointmentInPackage('${a.id}','${client.id}')">Includi nel ciclo</button>` : ''}</td>
          <td role="cell">
            ${!canEditRow ? '<span class="client-history-readonly">Solo lettura</span>' : `<div class="package-row-actions">
              <button class="btn" title="Salva soltanto questa seduta" onclick="App._updatePackageAppointmentRow('${a.id}')">Salva seduta</button>
              <button class="btn-icon-sm" title="Modifica completa" onclick="UI.closeModal();App._renderAppointmentModal('${a.id}','${a.date}')">✏️</button>
              ${App.isPortalPtMode() ? '' : `<button class="btn-icon-sm danger" title="Elimina appuntamento" onclick="App._deletePackageAppointment('${a.id}')">🗑</button>`}
            </div>`}
          </td>
        </tr>`;
    };
    const lessonTable = (rows, section, label) => rows.length ? `
      <div class="package-lesson-table">
        <table class="package-timeline-table calendar-responsive-table" role="table" aria-label="${App._escapeHtml(label)}">
          <thead role="rowgroup"><tr role="row"><th role="columnheader">Data</th><th role="columnheader">Ora</th><th role="columnheader">Servizio</th><th role="columnheader">PT</th><th role="columnheader">Stato</th><th role="columnheader">Ciclo</th><th role="columnheader">Azioni</th></tr></thead>
          <tbody role="rowgroup">${rows.map(a => lessonRow(a, section)).join('')}</tbody>
        </table>
      </div>` : '<p class="package-lesson-empty">Nessuna seduta registrata.</p>';
    const lessonGroup = (key, label) => `
      <section class="package-lesson-group package-lesson-group--${key}" aria-label="${label}">
        <h5 class="package-lesson-title">${label}</h5>
        ${lessonTable(lessonGroups[key], key, label)}
      </section>`;
    const dateLabel = date => App._parseDate(date).toLocaleDateString('it-IT', {
      day: '2-digit', month: '2-digit', year: 'numeric',
    });
    const lessonCount = count => count === 1 ? '1 seduta' : count + ' sedute';
    const historyLabels = lessonGroups.history.map(group => {
      if (group.start) return `${group.voided ? 'Pacchetto annullato' : 'Pacchetto dal'} ${dateLabel(group.start)}`;
      return group.rows[0] ? `Sedute senza decorrenza · ultima il ${dateLabel(group.rows[0].date)}` : 'Pacchetto senza decorrenza';
    });

    const html = `
      <div class="modal-header">
        <div>
          <h3>Quadro pacchetto</h3>
          <p class="modal-subtitle">${client.nome} ${client.cognome}${isArchived ? ` · Storico: ${archivedStatus}` : ''}</p>
        </div>
        <div class="calendar-help-actions"><button class="neacea-help-trigger" type="button" data-neacea-help="package" aria-haspopup="dialog"><span aria-hidden="true">?</span> Aiuto</button><button class="modal-close" onclick="UI.closeModal()">✕</button></div>
      </div>
      <div class="modal-body package-overview">
        ${!isArchived ? `<div class="cycle-facts"><span>Residue <b>${hasTotal ? metrics.remaining : 'Da impostare'}</b></span><span>Fine stimata <b>${App._fmtLongDate(Clients.getPackageMetrics(client).projectedEnd)||'Da definire'}</b></span><span>Rinnovo <b>${expectedAppointments.length ? expectedAppointments.length+' in agenda' : 'Vedi dettaglio'}</b></span></div>` : ''}
        ${App.canManageStudioData()?`<div class="agenda-links"><button class="btn" type="button" data-client="${App._escapeHtml(clientId)}" onclick="App.openEditClient(this.dataset.client)">Anagrafica</button><button type="button" class="btn" data-client="${App._escapeHtml(clientId)}" onclick="ExpectedRenewals.open(false,this.dataset.client)">Rinnovi del cliente</button></div>`:''} 
        <div class="package-overview-head">
          <div>
            <div class="eyebrow">Pacchetto acquistato</div>
            <div class="package-overview-title">${pkgs.join(' + ') || 'Nessun pacchetto impostato'}</div>
            <div class="package-overview-sub">
              ${service ? service.label : 'servizio non impostato'} · ${client.packageFrequency || 'frequenza non impostata'} · ciclo dal ${App._fmtLongDate(metrics.cycleStart)}
            </div>
          </div>
          ${isArchived
            ? '<span class="client-history-badge">Storico in sola lettura</span>'
            : `<details class="cycle-tools"><summary>Gestisci pacchetto</summary><div class="action-btns">
                ${App.isPortalPtMode() ? '' : `<button class="btn" onclick="App.openTransferClient('${client.id}')">Trasferisci PT</button>`}
                ${window.CalendarAudit?.canShareClients() ? `<button class="btn" onclick="CalendarAudit.openClientSharing('${client.id}')">Condividi cliente con PT</button>` : ''}
                <button class="btn" onclick="UI.closeModal();App.openEditPackage('${client.id}')">Modifica pacchetto</button>
              ${App.isPortalPtMode() ? '' : `<button class="btn btn-archive" onclick="Clients.suspend('${client.id}')">Sospendi pacchetto</button><button class="btn btn-archive" onclick="Clients.markNotRenewing('${client.id}')">Non rinnova</button>`}</div></details>`}
        </div>

        ${App.isPortalPtMode() ? '' : `
        <div class="package-workspace-switch" role="group" aria-label="Sezione quadro pacchetto">
          <button id="pkg-workspace-lessons" class="package-workspace-button active" type="button" aria-pressed="true" onclick="App._setPackageWorkspace('lessons')">
            <span>📅</span>
            <span><strong>Lezioni</strong><small>Calendario e sedute</small></span>
          </button>
          ${managedPayment ? '<p role="status">Pagamento gestito dall’intestatario</p>' : `<button id="pkg-workspace-finance" class="package-workspace-button package-workspace-payment" type="button" aria-pressed="false" onclick="App._setPackageWorkspace('finance')">
            <span>💳</span>
            <span><strong>Pagamenti</strong><small>${App._escapeHtml(currentFinance.status)} · saldo ${App._fmtMoney(currentFinance.balance)}</small>${currentPackageCycle?.serviceAmounts ? `<small>PT ${App._fmtMoney(currentPackageCycle.serviceAmounts.pt)} · Nutrizione ${App._fmtMoney(currentPackageCycle.serviceAmounts.nutrition)}</small>` : ''}</span>
          </button>` }
        </div>`}

        ${!isArchived && !App.isPortalPtMode() || expectedAppointments.length ? `<template id="pkg-renewal-anchor"></template><div class="package-panel" id="pkg-expected-renewal" data-client-id="${App._escapeHtml(client.id)}">${expectedAppointments.length ? `<strong>${expectedAppointments.length} lezioni del prossimo rinnovo</strong><p>Queste prenotazioni riservano il posto e restano separate dal pacchetto corrente fino all’attivazione.</p>${App.isPortalPtMode() ? '' : `<button class="btn-primary" onclick="ExpectedRenewals.forClient('${client.id}')">Apri rinnovo previsto</button>`}` : 'Verifica del rinnovo in corso…'}</div>` : ''}
        ${metrics.sessionAdjustment ? `<p class="package-lessons-only">Rettifica della Direzione: ${metrics.sessionAdjustment} lezione chiusa nel residuo. La rettifica non registra presenze né compensi PT.</p>` : ''}
        <div class="package-overview-kpis package-lessons-only">
          <div class="${hasTotal ? '' : 'warn'}"><span>Acquistate nel ciclo</span><strong>${hasTotal ? metrics.total : 'Da impostare'}</strong></div>
          <div><span>Fatte nel ciclo</span><strong>${metrics.completed}</strong></div>
          <div><span>Assenze scalate</span><strong>${metrics.chargedAbsences}</strong></div>
          <div><span>Future del ciclo</span><strong>${metrics.scheduled}</strong></div>
          <div><span>Residue</span><strong>${hasTotal ? metrics.remaining : '—'}</strong></div>
          <div class="${metrics.toSchedule ? 'warn' : ''}"><span>Da programmare</span><strong>${metrics.toSchedule}</strong></div>
          <div><span>Fatte complessive</span><strong>${metrics.lifetimeCompleted}</strong></div>
          <div><span>Storico precedente</span><strong>${metrics.previousCompleted}</strong></div>
          ${managedPayment || App.isPortalPtMode() ? '' : `<div class="${currentFinance.balance > 0 ? 'warn' : ''}"><span>Saldo ciclo</span><strong>${App._fmtMoney(currentFinance.balance)}</strong></div>`}
        </div>

        ${managedPayment || App.isPortalPtMode() ? '' : `
        <div class="package-finance-strip package-finance-only" hidden>
          <div><span>Cicli registrati</span><strong>${financialSummary.cycles}</strong></div>
          <div><span>Valore storico</span><strong>${App._fmtMoney(financialSummary.expected)}</strong></div>
          <div><span>Incassato storico</span><strong>${App._fmtMoney(financialSummary.collected)}</strong></div>
          <div class="${financialSummary.outstanding > 0 ? 'warn' : ''}"><span>Da incassare</span><strong>${App._fmtMoney(financialSummary.outstanding)}</strong></div>
        </div>
        ${packageLedger.parseError ? `<div class="package-ledger-error package-finance-only" hidden>${App._escapeHtml(packageLedger.parseError)}. I rinnovi sono bloccati finché il registro non viene corretto.</div>` : ''}`}

        ${!isArchived && metrics.needsCycleSetup ? `
          <section class="package-panel package-lessons-only" style="border-color:#F59E0B;background:#FFFBEB">
            <h4>Ciclo corrente rilevato</h4>
            <p>Il vecchio sistema sommava i rinnovi. Ho separato ${metrics.total} lezioni del ciclo corrente dalle ${metrics.previousCompleted} già svolte in precedenza.</p>
            <button class="btn-primary" onclick="App._confirmCurrentPackageCycle('${client.id}')">Conferma separazione</button>
          </section>` : ''}

        ${isArchived ? `
        <section class="package-panel client-history-notice package-lessons-only">
          <h4>Cliente nello storico</h4>
          <p>Anagrafica, lezioni e conteggi sono conservati. Non è possibile programmare o modificare sedute finché il cliente non viene riattivato.</p>
        </section>` : `<section class="package-panel package-reschedule-panel package-lessons-only">
          <div id="pkg-weekly-schedule"></div>
        </section>`}

        <div class="package-overview-grid package-lessons-only">

          ${isArchived || !metrics.toSchedule ? '' : `<section class="package-panel">
            <h4>Prossime date suggerite</h4>
            ${lessonGroups.outside.some(a => a.date >= today && a.clientIds?.length === 1 && !Services.appointmentInCurrentPackageCycle(a, client, cycleContext)) && metrics.toSchedule > 0 ? `<p>Ci sono sedute già in agenda fuori dal ciclo. Prima di generarne altre, controlla l’elenco: puoi usare “Includi nel ciclo” per una lezione anticipata.</p><button class="btn" onclick="document.getElementById('pkg-single-sessions').scrollIntoView({behavior:'smooth', block:'start'})">Controlla le sedute</button>` : ''}
            <div class="suggested-date-row">
              ${hasTotal
                ? (suggested.length ? suggested.map(date => { const slot = App._packageSlotForDate(client, date); const pt = operators.find(o => o.id === slot?.operatorId); return `<span>${App._fmtLongDate(date)} · ${slot?.startTime || 'orario da indicare'}${pt ? ' · ' + App._escapeHtml(App._operatorLabel(pt)) : ''}</span>`; }).join('') : '<em>Nessuna data da generare</em>')
                : '<em>Imposta prima il numero di sessioni totali del pacchetto.</em>'}
            </div>
            <div class="package-generate-row">
              <label for="pkg-gen-time">Orario diverso (facoltativo)</label>
              <input id="pkg-gen-time" class="form-input" type="time" step="900">
              <p>Se lasci vuoto, ogni giorno mantiene orario e PT dell’ultima seduta corrispondente del ciclo. Se manca un riferimento, indica l’orario.</p>
              <button class="btn-primary" ${hasTotal ? '' : 'disabled'} onclick="App._generateMissingPackageAppointments('${client.id}')">Genera mancanti</button>
            </div>
          </section>`}
        </div>



        ${managedPayment || App.isPortalPtMode() || isArchived ? '' : `
        <section id="shared-finance" class="package-panel package-finance-only" hidden aria-label="Quote e incassi condivisi"></section>
        <section class="package-panel package-payment-panel package-finance-only" hidden>
          <div class="package-section-heading">
            <div>
              <h4>Pagamento ciclo corrente</h4>
              <p>Gli incassi vengono aggiunti come movimenti distinti: nessun pagamento precedente viene sovrascritto.</p>
            </div>
            <span class="package-payment-badge ${App._packagePaymentStatusClass(currentFinance.status)}">${App._escapeHtml(currentFinance.status)}</span>
          </div>
          <div class="package-current-payment-summary">
            <div><span>Concordato</span><strong>${App._fmtMoney(currentFinance.total)}</strong></div>
            <div><span>Incassato</span><strong>${App._fmtMoney(currentFinance.paid)}</strong></div>
            <div><span>Saldo</span><strong>${App._fmtMoney(currentFinance.balance)}</strong></div>
          </div>
          <div class="package-payment-form">
            <div class="form-group">
              <label>Importo concordato €</label>
              <input id="pkg-current-amount" class="form-input" type="number" min="0" step="0.01" value="${currentFinance.total.toFixed(2)}">
            </div>
            <button class="btn" onclick="App._updatePackageCycleAmount('${client.id}')">Aggiorna importo</button>
            <div class="form-group">
              <label>Nuovo incasso €</label>
              <input id="pkg-payment-amount" class="form-input" type="text" inputmode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" value="${currentFinance.balance.toFixed(2)}" data-max-amount="${currentFinance.balance.toFixed(2)}" autocomplete="off" ${currentFinance.balance <= 0 ? 'disabled' : ''}>
            </div>
            <div class="form-group">
              <label>Data incasso</label>
              <input id="pkg-payment-date" class="form-input" type="date" value="${today}" ${currentFinance.balance <= 0 ? 'disabled' : ''}>
            </div>
            <div class="form-group">
              <label>Metodo</label>
              <select id="pkg-payment-method" class="form-input" ${currentFinance.balance <= 0 ? 'disabled' : ''}>
                <option>Contanti</option>
                <option>Carta / POS</option>
                <option>Bonifico</option>
                <option>Altro</option>
              </select>
            </div>
            <div class="form-group package-payment-note">
              <label>Nota incasso</label>
              <input id="pkg-payment-note" class="form-input" type="text" maxlength="160" placeholder="Facoltativa" ${currentFinance.balance <= 0 ? 'disabled' : ''}>
            </div>
            <button id="pkg-payment-submit" class="btn-primary" onclick="App._recordPackagePayment('${client.id}')" ${currentFinance.balance <= 0 || packageLedger.parseError ? 'disabled' : ''}>Registra incasso</button>
          </div>
          ${currentFinance.total <= 0 ? '<p role="status">Prima di registrare un incasso, imposta l’importo concordato e premi “Aggiorna importo”.</p>' : currentFinance.balance <= 0 ? '<p role="status">Questo ciclo è già saldato. Gli incassi del nuovo pacchetto si registrano dopo l’attivazione del rinnovo.</p>' : ''}
          <div class="package-movement-area">
            <h5>Movimenti del ciclo</h5>
            <div class="package-history-scroll">
              <table class="package-movement-table">
                <thead><tr><th>Data</th><th>Tipo</th><th>Importo</th><th>Metodo</th><th>Nota</th><th>Azione</th></tr></thead>
                <tbody>${App._packagePaymentMovementRows(client, currentPackageCycle)}</tbody>
              </table>
            </div>
          </div>
          <details><summary>Correggi un incasso registrato</summary><div class="package-adjustment-box">
            <div>
              <h5>Rettifica manuale</h5>
              <p>Imposta l’incassato reale del ciclo: puoi chiudere il saldo oppure riaprirlo. La differenza viene registrata come movimento di rettifica.</p>
            </div>
            <div class="form-group">
              <label>Incassato totale corretto €</label>
              <input id="pkg-reconcile-total" class="form-input" type="number" min="0" max="${currentFinance.total.toFixed(2)}" step="0.01" value="${currentFinance.paid.toFixed(2)}">
            </div>
            <div class="form-group">
              <label>Data rettifica</label>
              <input id="pkg-reconcile-date" class="form-input" type="date" value="${today}">
            </div>
            <div class="form-group">
              <label>Metodo / riferimento</label>
              <input id="pkg-reconcile-method" class="form-input" type="text" maxlength="80" value="Rettifica Direzione">
            </div>
            <div class="form-group package-adjustment-reason">
              <label>Motivo obbligatorio</label>
              <input id="pkg-reconcile-reason" class="form-input" type="text" maxlength="180" placeholder="Es. pagamento registrato fuori app / correzione errore">
            </div>
            <button class="btn" onclick="App._reconcilePackagePayment('${client.id}')" ${packageLedger.parseError ? 'disabled' : ''}>Applica rettifica</button>
          </div></details>
        </section>

        <section class="package-panel package-renewal-panel package-finance-only" hidden>${expectedAppointments.length ? `<h4>Rinnovo già previsto</h4><p>Conferma o modifica le ${expectedAppointments.length} lezioni già prenotate.</p><button class="btn-primary" onclick="ExpectedRenewals.forClient('${client.id}')">Apri rinnovo previsto</button>` : `<details id="pkg-manual-renewal"><summary>Apri un nuovo rinnovo</summary>
          <div class="package-section-heading">
            <div>
              <h4>Apri un nuovo rinnovo</h4>
              <p>${(client.packageTypes||[]).some(t=>['PT 1:1','PT 1:2'].includes(t))?'Controlla fasce e date. Puoi riservare un posto o tutte le sedute disponibili.':'Controlla le fasce e le date prima di riservare le singole sedute.'} Il pacchetto in corso resta attivo.</p>
            </div>
            <span class="package-renewal-lock">Solo Direzione</span>
          </div>
          <div class="package-renewal-plan-box">
            <details style="margin-bottom:12px" id="renew-available">
              <summary style="cursor:pointer;background:#143b58;color:white;border-radius:10px;padding:13px 15px;font-weight:800"><span id="renew-picked" aria-live="polite" style="float:right;color:#c3f6e8"></span>Orario disponibile</summary>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:10px 0">
                <span>Scegli una o più fasce per questo rinnovo. Gli orari salvati restano invariati.</span>
                <button type="button" class="btn" id="renew-all">Seleziona tutte</button>
              </div>
              <fieldset id="renew-slots" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:8px;border:0;padding:0;margin:0;min-width:0"></fieldset>
            </details>
            <div id="pkg-renew-plan-preview" class="package-renewal-plan-preview"></div>
          </div>
          <div class="package-renewal-grid">
            <div class="form-group">
              <label>Decorrenza nuovo ciclo *</label>
              <input id="pkg-renew-start" data-client="${client.id}" class="form-input" type="date" value="${defaultRenewalStart}" onchange="App._updateRenewalPlanPreview()">
              <div class="form-hint">È la data amministrativa del ciclo; l’anteprima indica la prima lezione effettiva.</div>
            </div>
            <div class="form-group">
              <label>Nuove sedute *</label>
              <input id="pkg-renew-count" oninput="App._updateRenewalPlanPreview()" class="form-input" type="number" min="1" step="1" value="${hasTotal ? metrics.total : 8}" oninput="App._updateRenewalPlanPreview()">
            </div>
            <div class="form-group">
              <label>Importo concordato € *</label>
              <input id="pkg-renew-amount" class="form-input" type="number" min="0" step="0.01" value="${currentFinance.total.toFixed(2)}" oninput="App._updateRenewalPaymentPreview()">
              <div class="form-hint">Da verificare manualmente: non cambia in automatico con il numero di sedute.</div>
            </div>
            <div class="form-group">
              <label>Incassato ora €</label>
              <input id="pkg-renew-paid" class="form-input" type="number" min="0" step="0.01" value="0.00" oninput="App._updateRenewalPaymentPreview()">
            </div>
            <div class="form-group">
              <label>Data incasso</label>
              <input id="pkg-renew-payment-date" class="form-input" type="date" value="${today}">
            </div>
            <div class="form-group">
              <label>Scadenza saldo</label>
              <input id="pkg-renew-due-date" class="form-input" type="date">
            </div>
            <div class="form-group">
              <label>Metodo</label>
              <select id="pkg-renew-method" class="form-input">
                <option>Contanti</option>
                <option>Carta / POS</option>
                <option>Bonifico</option>
                <option>Altro</option>
              </select>
            </div>
            <div class="form-group package-renewal-note">
              <label>Nota rinnovo / pagamento</label>
              <input id="pkg-renew-note" class="form-input" type="text" maxlength="160" placeholder="Facoltativa">
            </div>
          </div>
          <div class="package-renewal-footer">
            <div id="pkg-renew-payment-preview" class="package-payment-preview open">
              <strong>Da pagare</strong><span>Incassato ${App._fmtMoney(0)} · saldo ${App._fmtMoney(currentFinance.total)}</span>
            </div>
            ${(client.packageTypes||[]).some(t=>['PT 1:1','PT 1:2'].includes(t)) ? `<button type="button" ${packageLedger.parseError ? 'disabled' : ''} id="renew-check-slots" class="btn" onclick="ExpectedRenewals.review('${client.id}',document.getElementById('pkg-renew-start').value,Number(document.getElementById('pkg-renew-count').value),App._renewChoice())">Anteprima e riserva sedute</button><p>La riserva non attiva il pacchetto e non registra pagamenti.</p>` : `<button id="pkg-renew-submit"  class="btn-primary" data-ledger-ready="${packageLedger.parseError ? 'false' : 'true'}" onclick="App._renewPackageAppointments('${client.id}')" disabled>Rinnova e genera sedute</button>`}
          </div>
          <p>Le impostazioni del ciclo attuale non cambiano prima della conferma. ${(client.packageTypes||[]).some(t=>['PT 1:1','PT 1:2'].includes(t))?'Se mancano posti, le riserve restano valide e la conferma attende le date mancanti.':'Se non vengono trovate abbastanza date valide, il rinnovo viene annullato interamente.'}</p>
         </details>`}</section>`}

        ${managedPayment || App.isPortalPtMode() || isArchived || !canOfferRenewalUndo ? '' : `
        <section class="package-panel package-renewal-undo-panel package-finance-only" hidden><details><summary>Annulla ultimo rinnovo</summary>
          <div class="package-section-heading">
            <div>
              <h4>Ripristina la situazione precedente</h4>
              <p>Annulla soltanto l’ultimo rinnovo, riapre il ciclo precedente e rimuove le sedute create dal rinnovo. L’operazione resta visibile nello storico.</p>
            </div>
            <button class="btn package-renewal-undo-button" onclick="App._undoLastPackageRenewal('${client.id}')" ${renewalUndoBlocks.length ? 'disabled' : ''}>↩ Annulla ultimo rinnovo</button>
          </div>
          <div class="package-renewal-undo-status ${renewalUndoBlocks.length ? 'blocked' : 'ready'}">
            ${renewalUndoBlocks.length
              ? `Non disponibile: ${App._escapeHtml(renewalUndoBlocks.join('; '))}.`
              : 'Disponibile: nessuna seduta del nuovo ciclo è stata consumata e non risultano incassi attivi.'}
          </div>
         </details></section>`}

        ${managedPayment || App.isPortalPtMode() ? '' : `
        <section class="package-panel package-history-panel package-finance-only" hidden><details><summary>Consulta lo storico pagamenti</summary>
          <div class="package-section-heading">
            <div>
              <h4>Storico rinnovi e pagamenti</h4>
              <p>I cicli importati indicano i dati già presenti; i nuovi rinnovi conserveranno tutti i movimenti.</p>
            </div>
            <button class="btn" onclick="Clients.exportPackagePayments('${client.id}')">Esporta CSV cliente</button>
          </div>
          <div class="package-history-scroll">
            <table class="package-history-table">
              <thead><tr><th>Ciclo</th><th>Inizio</th><th>Sedute</th><th>Frequenza e giorni</th><th>Valore</th><th>Incassato</th><th>Saldo</th><th>Stato</th><th>Ultimo incasso</th><th>Mov.</th></tr></thead>
              <tbody>${App._packageHistoryRows(client, packageLedger)}</tbody>
            </table>
          </div>
         </details></section>`}

        <section class="package-panel package-lessons-only">
          <h4 id="pkg-single-sessions">Singole sedute: date e orari</h4>
          <p>Modifica il PT degli appuntamenti, non il PT assegnato al cliente.</p>
          <p>Data e ora sono indipendenti per ogni riga. Puoi scegliere anche giorni diversi da quelli del pacchetto; restano i controlli sulla disponibilità del PT, del cliente e della sala.</p>
          ${!App.isPortalPtMode() ? '<p>Per una sostituzione, assegna la seduta al PT che la svolgerà. Il sostituto può compilare carichi, ripetizioni e note della seduta assegnata. Per cambiare chi gestisce la scheda, usa “Trasferisci PT”.</p>' : ''}
          ${!isArchived && !App.isPortalPtMode() ? `
          <div class="package-panel" aria-label="Cambio orario multiplo">
            <h4>Cambia orario a più sedute</h4>
            <p>Seleziona le lezioni prenotate del ciclo corrente. Restano invariati date, durata, PT e pagamenti. Le lezioni con più clienti si modificano singolarmente.</p>
            <div class="package-reschedule-fields">
              <label>Dal <input id="pkg-batch-from" onchange="App._selectPackageTimeBatch('${client.id}')" class="form-input" type="date" value="${today}"></label>
              <label>Giorno <select id="pkg-batch-weekday" onchange="App._selectPackageTimeBatch('${client.id}')" class="form-input"><option value="">Tutti i giorni</option>${['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'].map((day,i)=>`<option value="${i}">${day}</option>`).join('')}</select></label>
              <button class="btn" onclick="App._selectPackageTimeBatch('${client.id}')">Seleziona tutte quelle del filtro</button>
              <button class="btn" onclick="document.querySelectorAll('[name=pkg-batch-session]').forEach(el=>el.checked=false);App._updatePackageTimeBatchSummary()">Deseleziona tutte</button>
              <label>Nuovo orario <input id="pkg-batch-time" class="form-input" type="time" step="900"></label>
              <button id="pkg-batch-save" class="btn-primary" onclick="App._savePackageTimeBatch('${client.id}')">Applica nuovo orario</button>
            </div>
            <p>Scegli il giorno, scrivi il nuovo orario e premi Applica nuovo orario. Puoi togliere la spunta alle sedute da escludere; prima del salvataggio vedrai il riepilogo.</p>
            <p id="pkg-batch-result" role="status" aria-live="polite"></p>
          </div>` : ''}
          ${lessonGroup('current', 'Ciclo corrente')}
          ${lessonGroups.renewal.length ? lessonGroup('renewal', 'Prossimo rinnovo') : ''}
          ${lessonGroups.outside.length ? lessonGroup('outside', 'Sedute da verificare fuori ciclo') : ''}
          ${historyLabels.length ? `<div class="package-lesson-history">
            <label for="pkg-lesson-history">Pacchetti conclusi</label>
            <select class="form-input" id="pkg-lesson-history" aria-controls="pkg-lesson-history-tables">
              <option value="">Scegli un pacchetto</option>
              ${historyLabels.map((label, i) => `<option value="${i}">${App._escapeHtml(label)} · ${lessonCount(lessonGroups.history[i].rows.length)}</option>`).join('')}
            </select>
            <div id="pkg-lesson-history-tables"></div>
          </div>` : ''}
          ${lessonGroups.extras.length ? `<details class="package-lesson-group package-lesson-group--extras">
            <summary class="package-lesson-title">Altri servizi · ${lessonCount(lessonGroups.extras.length)}</summary>
            ${lessonTable(lessonGroups.extras, 'extras', 'Altri servizi')}
          </details>` : ''}
        </section>
      </div>
      <div class="modal-footer">
        ${isArchived ? `
          <button class="btn-ghost" onclick="UI.closeModal()">Chiudi</button>
          ${App.isPortalPtMode() ? '' : `<button class="btn-primary" onclick="Clients.reactivate('${client.id}')">Riattiva cliente</button>`}
        ` : `
          <button class="btn-ghost" onclick="UI.closeModal()">Chiudi</button>
          ${managedPayment || App.isPortalPtMode() ? '' : `<button id="pkg-footer-lessons" class="btn" hidden onclick="App._setPackageWorkspace('lessons')">Torna alle lezioni</button>`}
          ${managedPayment || App.isPortalPtMode() ? '' : `<button id="pkg-footer-finance" class="btn" onclick="App._setPackageWorkspace('finance')">Pagamenti e rinnovo</button>`}
          <button class="btn-primary" onclick="UI.closeModal();App.openNewAppointment(null,'${client.id}')">Nuovo appuntamento</button>
        `}
      </div>
    `;
    UI.openModal(html);
    const historySelect = document.getElementById('pkg-lesson-history');
    if (historySelect) {
      const host = document.getElementById('pkg-lesson-history-tables');
      const tables = new Map();
      historySelect.addEventListener('change', () => {
        const key = historySelect.value;
        if (key !== '' && !tables.has(key)) {
          const panel = document.createElement('div');
          panel.innerHTML = lessonTable(lessonGroups.history[key].rows, 'history', historyLabels[key]);
          tables.set(key, panel);
          host.append(panel);
        }
        for (const [value, panel] of tables) panel.hidden = value !== key;
      });
    }
    if (!isArchived && typeof PackageSchedule !== 'undefined') PackageSchedule.mount(client.id, document.getElementById('pkg-weekly-schedule'), {regenerate});
    if (!managedPayment && !isArchived && !App.isPortalPtMode() && typeof SharedFinance !== 'undefined') SharedFinance.mount(client.id);
    if (!managedPayment && !isArchived && !App.isPortalPtMode()) App._updateRenewalPlanPreview();
    if (!isArchived && !App.isPortalPtMode() && typeof ExpectedRenewals !== 'undefined') ExpectedRenewals.attachPackage(client.id);
    if (document.getElementById('pkg-batch-from')) App._selectPackageTimeBatch(client.id);
  },

  _selectedPackagePlanDays() {
    return [...document.querySelectorAll('input[name="pkg-plan-day"]:checked')].map(el => el.value);
  },

  _limitPackagePlanDays(clientId, changed) {
    const client = State.getClients().find(c => c.id === clientId);
    const max = App._frequencyMaxDaysValue(client?.packageFrequency || '');
    if (!max) return true;
    const checked = [...document.querySelectorAll('input[name="pkg-plan-day"]:checked')];
    if (checked.length <= max) return true;
    if (changed) changed.checked = false;
    else checked.slice(max).forEach(input => { input.checked = false; });
    UI.showToast(`La frequenza del pacchetto prevede massimo ${max} giorni a settimana`, 'error');
    return false;
  },

  _updateClientPackageDays(clientId, days) {
    return App._updateClientPackagePlan(clientId, { days });
  },

  _updateClientPackagePlan(clientId, { days = null, packageStart = '' } = {}) {
    if (!App.guardPackageManagement(clientId)) return null;
    const clients = State.getClients();
    const idx = clients.findIndex(c => c.id === clientId);
    if (idx < 0) return null;
    const patch = {};
    if (Array.isArray(days)) patch.giorniSettimana = days;
    if (packageStart) patch.packageStart = packageStart;
    if (App.isPortalPtMode()) patch.notes = App._withPtAudit(clients[idx].notes, 'pianificazione pacchetto aggiornata');
    clients[idx] = { ...clients[idx], ...patch };
    State.saveClients(clients);
    SupabaseSync.pushClient(clients[idx]);
    if (CONFIG.SHEETS.enabled) Sheets.pushClient(clients[idx]);
    return clients[idx];
  },

  async _confirmCurrentPackageCycle(clientId) {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App._confirmCurrentPackageCycle(clientId));
    if (!App.guardPackageManagement(clientId)) return;
    const clients = State.getClients();
    const idx = clients.findIndex(c => c.id === clientId);
    if (idx < 0) return;
    const client = clients[idx];
    const metrics = Services.getClientSessionMetrics(client);
    const cycleStart = metrics.cycleStart || client.packageStart || App._dateStr(new Date());
    const confirmed = confirm(
      `Confermi il ciclo corrente di ${client.nome} ${client.cognome}?\n\n` +
      `${metrics.total} lezioni acquistate nel ciclo dal ${cycleStart}.\n` +
      `${metrics.completed} fatte nel ciclo, ${metrics.remaining} residue.\n` +
      `${metrics.previousCompleted} lezioni precedenti resteranno nello storico separato.\n\n` +
      'Se il numero acquistato non è corretto, annulla e usa Modifica pacchetto.'
    );
    if (!confirmed) return;

    const updated = {
      ...client,
      packageCycleStart: cycleStart,
      sessionsTotal: metrics.total,
      sessionsRemaining: metrics.remaining,
      notes: App._withPtAudit(client.notes, 'ciclo pacchetto confermato'),
    };
    let result;
    try {
      result = await SupabaseSync.confirmClientPackageCycle(updated);
    } catch (error) {
      UI.showToast('Ciclo non salvato: controlla la connessione e riprova', 'error');
      return;
    }
    if (result?.error) {
      UI.showToast('Ciclo non salvato: riprova', 'error');
      return;
    }
    const latestClients = State.getClients();
    const latestIdx = latestClients.findIndex(c => c.id === clientId);
    if (latestIdx >= 0) latestClients[latestIdx] = { ...latestClients[latestIdx], ...result };
    State.saveClients(latestClients);
    Calendar.render();
    UI.showToast('Ciclo corrente separato dallo storico', 'success');
    App.openPackageOverview(clientId);
  },

  _packageAvailabilitySuggestions(appt, limit = 8) {
    const svc = Services.getService(appt.serviceId);
    if (!svc || !appt.date) return [];

    const start = Services.timeToMin(CONFIG.workHours.start);
    const end = Services.timeToMin(CONFIG.workHours.end);
    const duration = Number(appt.durationMin || svc.durationMin || 60);
    const buffer = Number(appt.bufferMin ?? svc.bufferMin ?? CONFIG.defaultBufferMin ?? 0);
    const operators = State.getOperators().filter(o => o.active !== false);
    const suggestions = [];
    const seen = new Set();

    for (let t = start; t + duration <= end && suggestions.length < limit; t += 15) {
      const time = Services.minToTime(t);
      const candidates = appt.operatorId
        ? [appt.operatorId, ...operators.map(o => o.id).filter(id => id !== appt.operatorId)]
        : [null, ...operators.map(o => o.id)];

      for (const operatorId of candidates) {
        const draft = { ...appt, startTime: time, operatorId };
        const validation = Services.canBookAppointment(draft, { strictPackageDays: false });
        if (!validation.ok) continue;

        const key = `${time}-${operatorId || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const opName = operatorId ? Services.operatorFullName(operatorId) : 'senza PT assegnato';
        const roomInfo = svc.room
          ? ` · ${CONFIG.ROOMS[svc.room]?.label || 'Sala'} ok`
          : '';
        suggestions.push(`${time} con ${opName}${roomInfo}`);
        break;
      }
    }

    return suggestions;
  },

  _showPackageAvailabilityError(title, appt, errors) {
    const suggestions = App._packageAvailabilitySuggestions(appt);
    const detail = [
      title,
      '',
      ...errors.map(e => `- ${e}`),
      '',
      suggestions.length
        ? 'Orari disponibili nella stessa data:\n' + suggestions.map(s => `- ${s}`).join('\n')
        : 'Non ho trovato orari disponibili nella stessa data con sala/cliente/PT compatibili.'
    ].join('\n');

    UI.showToast(errors[0] || 'Slot non disponibile', 'error');
    alert(detail);
  },

  _plannedPackageFutureChanges(clientId, fromDate, time, operatorId, serviceId) {
    return State.getAppointments()
      .filter(a =>
        a.status === 'prenotato' &&
        a.date >= fromDate &&
        a.serviceId === serviceId &&
        Array.isArray(a.clientIds) &&
        a.clientIds.includes(clientId) &&
        (!App.isPortalPtMode() || App.canEditAppointment(a))
      )
      .map(appt => {
        const patch = {};
        if (time) patch.startTime = time;
        if (operatorId) patch.operatorId = operatorId;
        return { appt, patch, next: { ...appt, ...patch } };
      })
      .filter(change => Object.keys(change.patch).length);
  },

  _savePackageSchedule(clientId) {
    if (!App.guardPackageManagement(clientId)) return;
    if (!App._limitPackagePlanDays(clientId)) return;
    const currentClient = State.getClients().find(c => c.id === clientId);
    if (!currentClient) return;
    if ((currentClient.packageTypes || []).includes('PT 1:2')) return UI.showToast('PT 1:2: usa il calendario della coppia per aggiungere sedute; modifica una seduta condivisa dal Calendario per spostare entrambi.', 'info');
    const days = App._selectedPackagePlanDays();
    const fromDate = document.getElementById('pkg-plan-from')?.value || App._dateStr(new Date());
    const time = document.getElementById('pkg-plan-time')?.value || '';
    const operatorId = ''; // Time changes preserve each lesson's assigned PT.
    if (!days.length) {
      UI.showToast('Seleziona almeno un giorno reale', 'error');
      return;
    }
    const serviceId = App._packageServiceId(currentClient);
    const changes = App._plannedPackageFutureChanges(clientId, fromDate, time, operatorId, serviceId);
    const conflicts = changes
      .map(change => ({ ...change, validation: Services.canBookAppointment(change.next, { strictPackageDays: false }) }))
      .filter(change => !change.validation.ok);

    if (conflicts.length) {
      const first = conflicts[0];
      App._showPackageAvailabilityError(
        `Cambio non salvato: ${conflicts.length} sedute future hanno conflitti.`,
        first.next,
        first.validation.errors
      );
      App.openPackageOverview(clientId);
      return;
    }

    const saved = App._updateClientPackagePlan(clientId, {
      days,
      packageStart: fromDate
    });
    if (!saved) return;
    const touched = changes
      .map(change => Services.updateAppointment(change.appt.id, {
        ...change.patch,
        notes: App._withPtAudit(change.appt.notes, 'orario pacchetto aggiornato'),
      }))
      .filter(Boolean);
    touched.forEach(appt => SupabaseSync.pushAppointment(appt));
    if (CONFIG.SHEETS.enabled) touched.forEach(appt => Sheets.pushAppointment(appt));
    Calendar.render();
    UI.showToast(touched.length ? `Data pacchetto e ${touched.length} sedute future aggiornate` : 'Data e giorni reali del pacchetto salvati', 'success');
    App.openPackageOverview(clientId);
  },

  async _regenerateFuturePackageAppointments(clientId) {
    if (!App.guardPackageManagement(clientId)) return;
    if (!App._limitPackagePlanDays(clientId)) return;
    const currentClient = State.getClients().find(c => c.id === clientId);
    if (!currentClient) return;
    if ((currentClient.packageTypes || []).includes('PT 1:2')) return UI.showToast('PT 1:2: usa il calendario della coppia per aggiungere sedute; modifica una seduta condivisa dal Calendario per spostare entrambi.', 'info');

    const days = App._selectedPackagePlanDays();
    const fromDate = document.getElementById('pkg-plan-from')?.value || App._dateStr(new Date());
    const time = document.getElementById('pkg-plan-time')?.value || '09:00';
    const selectedOperator = App.isPortalPtMode() && App.portalOperatorId()
      ? App.portalOperatorId()
      : (document.getElementById('pkg-plan-operator')?.value || null);
    if (!days.length) {
      UI.showToast('Seleziona almeno un giorno reale', 'error');
      return;
    }

    const serviceId = App._packageServiceId(currentClient);
    const service = serviceId ? Services.getService(serviceId) : null;
    if (!service) {
      UI.showToast('Pacchetto PT non impostato per questo cliente', 'error');
      return;
    }

    const allAppointments = State.getAppointments();
    const futureToReplace = allAppointments.filter(a =>
      a.status === 'prenotato' &&
      a.date >= fromDate &&
      a.serviceId === serviceId &&
      Array.isArray(a.clientIds) &&
      a.clientIds.includes(clientId) &&
      (!App.isPortalPtMode() || App.canEditAppointment(a))
    );
    const fallbackOperator = currentClient.ptAssegnato || selectedOperator ||
      futureToReplace[0]?.operatorId ||
      [...allAppointments].reverse().find(a => a.serviceId === serviceId && (a.clientIds || []).includes(clientId))?.operatorId ||
      currentClient.ptAssegnato ||
      null;
    const fallbackOperatorData = fallbackOperator ? Services.getOperator(fallbackOperator) : null;
    const fallbackOperatorLabel = fallbackOperatorData ? `${fallbackOperatorData.nome} ${fallbackOperatorData.cognome}` : 'senza PT assegnato';

    const confirmed = confirm(
      `Rigenero le sedute future di ${currentClient.nome} ${currentClient.cognome} da ${fromDate}.\n` +
      `Le sedute future non svolte (${futureToReplace.length}) saranno sostituite con: ${days.join(', ')} alle ${time}, PT ${fallbackOperatorLabel}.\n\n` +
      'La data partenza pacchetto verra aggiornata.\n' +
      'Le sedute gia fatte non vengono toccate.'
    );
    if (!confirmed) return;

    const backupClients = State.getClients().map(client => ({ ...client }));
    const updatedClient = App._updateClientPackagePlan(clientId, {
      days,
      packageStart: fromDate
    });
    if (!updatedClient) return;
    const backupAppointments = State.getAppointments().map(appt => ({
      ...appt,
      clientIds: [...(appt.clientIds || [])],
    }));
    const futureIds = new Set(futureToReplace.map(a => a.id));
    const cancelledReplacements = futureToReplace.map(appt => ({
      ...appt,
      status: 'annullato',
      notes: App._withPtAudit(appt.notes, 'seduta sostituita dalla rigenerazione pacchetto'),
      updatedAt: Date.now(),
    }));
    const cancelledById = new Map(cancelledReplacements.map(appt => [appt.id, appt]));
    State.saveAppointments(App.isPortalPtMode()
      ? backupAppointments.map(appt => cancelledById.get(appt.id) || appt)
      : backupAppointments.filter(appt => !futureIds.has(appt.id)));
    const syncReplacedAppointments = () => App.isPortalPtMode()
      ? cancelledReplacements.map(appt => SupabaseSync.pushAppointment(appt))
      : futureToReplace.map(appt => SupabaseSync.deleteAppointment(appt.id));

    const metricsAfterRemoval = Services.getClientSessionMetrics(updatedClient);
    const missing = metricsAfterRemoval.toSchedule;
    if (missing <= 0) {
      await Promise.all(syncReplacedAppointments());
      Calendar.render();
      UI.showToast('Pianificazione aggiornata: le precedenti sedute restano nello storico', 'success');
      App.openPackageOverview(clientId);
      return;
    }

    const dates = App._suggestPackageDates(updatedClient, missing * 8, { days, fromDate, includeStart: true });
    const created = [];
    const skipped = [];

    dates.some(date => {
      if (created.length >= missing) return true;
      const draft = {
        serviceId,
        clientIds: [clientId],
        operatorId: fallbackOperator,
        date,
        startTime: time,
        durationMin: service.durationMin || 60,
        bufferMin: service.bufferMin ?? CONFIG.defaultBufferMin ?? 10,
        status: 'prenotato',
        notes: App._withPtAudit(
          App._withPackageCycle(
            `Rigenerata per cambio giorni da ${fromDate}`,
            Services.getPackageCycleContext(updatedClient).start,
            Services.getPackageCycleContext(updatedClient).id
          ),
          'seduta rigenerata dal pacchetto'
        ),
      };
      const validation = Services.canBookAppointment(draft, { strictPackageDays: true });
      if (!validation.ok) {
        skipped.push(`${App._fmtLongDate(date)}: ${validation.errors[0]}`);
        return false;
      }
      created.push(Services.addAppointment(draft));
      return false;
    });

    if (!created.length && skipped.length) {
      State.saveAppointments(backupAppointments);
      State.saveClients(backupClients);
      SupabaseSync.pushClient(currentClient);
      UI.showToast('Cambio non applicato: tutte le date sono in conflitto', 'error');
      alert('Cambio giorni non applicato per conflitti:\n' + skipped.slice(0, 12).join('\n'));
      App.openPackageOverview(clientId);
      return;
    }

    await Promise.all([
      ...syncReplacedAppointments(),
      ...created.map(a => SupabaseSync.pushAppointment(a)),
    ]);
    if (CONFIG.SHEETS.enabled) created.forEach(a => Sheets.pushAppointment(a));
    Calendar.render();

    if (skipped.length) {
      UI.showToast(`${created.length} create, ${skipped.length} date saltate per conflitti`, 'info');
      alert('Date non generate per conflitto:\n' + skipped.slice(0, 12).join('\n'));
    } else {
      UI.showToast(`${created.length} sedute future rigenerate`, 'success');
    }
    App.openPackageOverview(clientId);
  },

  _syncPackageClientAfterPrimarySave(client, label = 'pacchetto') {
    if (!CONFIG.SHEETS.enabled) return;
    Promise.resolve(Sheets.pushClient(client)).catch(error => {
      console.warn(`[Sheets] ${label} non sincronizzato`, error);
    });
  },

  async _recordPackagePayment(clientId) {
    if (!App.guardStudioManagement() || App._packagePaymentBusy) return;
    const clients = State.getClients();
    const index = clients.findIndex(client => client.id === clientId);
    if (index < 0) {
      UI.showToast('Cliente non trovato. Aggiorna e riprova.', 'error');
      return;
    }
    const currentClient = clients[index];
    const metrics = Services.getClientSessionMetrics(currentClient);
    const amountInput = document.getElementById('pkg-payment-amount');
    const submitButton = document.getElementById('pkg-payment-submit');
    const rawAmount = amountInput?.value ?? '';
    const normalizedAmount = PackageLedger.parseMoneyInput(rawAmount);
    const submitLabel = submitButton?.textContent || 'Registra incasso';
    try {
      App._packagePaymentBusy = true;
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = 'Registrazione…';
      }
      const result = PackageLedger.recordPayment(currentClient, metrics, {
        amount: normalizedAmount,
        date: document.getElementById('pkg-payment-date')?.value,
        method: document.getElementById('pkg-payment-method')?.value,
        note: document.getElementById('pkg-payment-note')?.value,
      });
      const updated = {
        ...result.client,
        notes: App._withPtAudit(result.client.notes, `incasso pacchetto ${App._fmtMoney(result.finance.paid)} registrato`),
      };
      const sync = await SupabaseSync.updateClientPackageFinance(updated);
      if (sync?.error) throw new Error(sync.error || 'Il pagamento non è stato sincronizzato');
      clients[index] = updated;
      State.saveClients(clients);
      App._syncPackageClientAfterPrimarySave(updated, 'incasso pacchetto');
      UI.showToast(`Incasso registrato · saldo ${App._fmtMoney(result.finance.balance)}`, 'success');
      Clients.render();
      App._openPackageFinance(clientId);
    } catch (error) {
      console.warn('[Pacchetto] incasso non registrato', error);
      UI.showToast(error.message || 'Pagamento non registrato', 'error');
    } finally {
      App._packagePaymentBusy = false;
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = submitLabel;
      }
    }
  },

  async _updatePackageCycleAmount(clientId) {
    if (!App.guardStudioManagement() || App._packagePaymentBusy) return;
    const clients = State.getClients();
    const index = clients.findIndex(client => client.id === clientId);
    if (index < 0) {
      UI.showToast('Cliente non trovato. Aggiorna e riprova.', 'error');
      return;
    }
    const currentClient = clients[index];
    const metrics = Services.getClientSessionMetrics(currentClient);
    try {
      App._packagePaymentBusy = true;
      const result = PackageLedger.updateCurrentAmount(
        currentClient,
        metrics,
        document.getElementById('pkg-current-amount')?.value
      );
      const updated = {
        ...result.client,
        notes: App._withPtAudit(result.client.notes, `importo ciclo aggiornato a ${App._fmtMoney(result.finance.total)}`),
      };
      const sync = await SupabaseSync.updateClientPackageFinance(updated);
      if (sync?.error) throw new Error('L’importo non è stato sincronizzato');
      clients[index] = updated;
      State.saveClients(clients);
      App._syncPackageClientAfterPrimarySave(updated, 'importo pacchetto');
      UI.showToast('Importo del ciclo aggiornato', 'success');
      Clients.render();
      App._openPackageFinance(clientId);
    } catch (error) {
      console.warn('[Pacchetto] importo non aggiornato', error);
      UI.showToast(error.message || 'Importo non aggiornato', 'error');
    } finally {
      App._packagePaymentBusy = false;
    }
  },

  async _reconcilePackagePayment(clientId) {
    if (!App.guardStudioManagement() || App._packagePaymentBusy) return;
    const clients = State.getClients();
    const index = clients.findIndex(client => client.id === clientId);
    if (index < 0) {
      UI.showToast('Cliente non trovato. Aggiorna e riprova.', 'error');
      return;
    }
    const currentClient = clients[index];
    const metrics = Services.getClientSessionMetrics(currentClient);
    try {
      App._packagePaymentBusy = true;
      const result = PackageLedger.reconcilePaidTotal(currentClient, metrics, {
        targetPaid: document.getElementById('pkg-reconcile-total')?.value,
        date: document.getElementById('pkg-reconcile-date')?.value,
        method: document.getElementById('pkg-reconcile-method')?.value,
        reason: document.getElementById('pkg-reconcile-reason')?.value,
      });
      const action = result.adjustment > 0 ? 'aumento' : 'riduzione';
      const updated = {
        ...result.client,
        notes: App._withPtAudit(
          result.client.notes,
          `rettifica incassato (${action} ${App._fmtMoney(Math.abs(result.adjustment))})`
        ),
      };
      const sync = await SupabaseSync.updateClientPackageFinance(updated);
      if (sync?.error) throw new Error('La rettifica non è stata sincronizzata');
      clients[index] = updated;
      State.saveClients(clients);
      App._syncPackageClientAfterPrimarySave(updated, 'rettifica pacchetto');
      UI.showToast(`Rettifica registrata · incassato ${App._fmtMoney(result.finance.paid)} · saldo ${App._fmtMoney(result.finance.balance)}`, 'success');
      Clients.render();
      App._openPackageFinance(clientId);
    } catch (error) {
      console.warn('[Pacchetto] rettifica non registrata', error);
      UI.showToast(error.message || 'Rettifica non registrata', 'error');
    } finally {
      App._packagePaymentBusy = false;
    }
  },

  async _reversePackagePayment(clientId, paymentId) {
    if (!App.guardStudioManagement() || App._packagePaymentBusy) return;
    const clients = State.getClients();
    const index = clients.findIndex(client => client.id === clientId);
    if (index < 0) {
      UI.showToast('Cliente non trovato. Aggiorna e riprova.', 'error');
      return;
    }
    const date = prompt('Data dello storno (AAAA-MM-GG)', App._dateStr(new Date()));
    if (date === null) return;
    const reason = prompt('Motivo dello storno (obbligatorio)', '');
    if (reason === null) return;
    if (!confirm('Confermi lo storno? Il movimento originale resterà visibile e verrà aggiunta una riga negativa.')) return;
    const currentClient = clients[index];
    const metrics = Services.getClientSessionMetrics(currentClient);
    try {
      App._packagePaymentBusy = true;
      const result = PackageLedger.reversePayment(currentClient, metrics, paymentId, {
        date,
        reason,
        method: 'Storno Direzione',
      });
      const updated = {
        ...result.client,
        notes: App._withPtAudit(
          result.client.notes,
          `incasso ${App._fmtMoney(result.reversedPayment.amount)} stornato`
        ),
      };
      const sync = await SupabaseSync.updateClientPackageFinance(updated);
      if (sync?.error) throw new Error('Lo storno non è stato sincronizzato');
      clients[index] = updated;
      State.saveClients(clients);
      App._syncPackageClientAfterPrimarySave(updated, 'storno pacchetto');
      UI.showToast(`Storno registrato · saldo ${App._fmtMoney(result.finance.balance)}`, 'success');
      Clients.render();
      App._openPackageFinance(clientId);
    } catch (error) {
      console.warn('[Pacchetto] storno non registrato', error);
      UI.showToast(error.message || 'Storno non registrato', 'error');
    } finally {
      App._packagePaymentBusy = false;
    }
  },

  async _rollbackPackageRenewalRemote(originalAppointments, createdAppointments) {
    try {
      const results = await Promise.all([
        ...originalAppointments.map(appt => SupabaseSync.pushAppointment(appt)),
        ...createdAppointments.map(appt => SupabaseSync.deleteAppointment(appt.id)),
      ]);
      return !results.some(result => result?.error);
    } catch (_) {
      return false;
    }
  },

  _withRenewalUndoSnapshot(client, cycleId, previousClient, carriedAppointments, createdAppointments) {
    const ledger = PackageLedger.parse(client);
    if (ledger.parseError) throw new Error(ledger.parseError);
    const cycle = ledger.cycles.find(item => item.id === cycleId);
    if (!cycle) throw new Error('Ciclo del rinnovo non trovato');
    cycle.undo = {
      capturedAt: new Date().toISOString(),
      previousClient: {
        packageFrequency: previousClient.packageFrequency || '',
        giorniSettimana: Array.isArray(previousClient.giorniSettimana) ? [...previousClient.giorniSettimana] : [],
        packageStart: previousClient.packageStart || '',
        packageCycleStart: previousClient.packageCycleStart || '',
        sessionsTotal: Number(previousClient.sessionsTotal || 0),
        sessionsRemaining: Number(previousClient.sessionsRemaining || 0),
        ptAssegnato: previousClient.ptAssegnato || null,
        active: previousClient.active !== false,
        statoAbbonamento: previousClient.statoAbbonamento || '',
      },
      createdAppointmentIds: createdAppointments.map(appointment => appointment.id),
      carriedAppointments: carriedAppointments.map(appointment => ({
        id: appointment.id,
        notes: String(appointment.notes || ''),
      })),
    };
    ledger.updatedAt = new Date().toISOString();
    return {
      ...client,
      notes: PackageLedger.serialize(client.notes, ledger),
    };
  },

  _packageRenewalUndoAppointmentPlan(client, cycle, previousCycle) {
    const serviceId = App._packageServiceId(client);
    const cycleAppointments = State.getAppointments().filter(appointment =>
      appointment.serviceId === serviceId &&
      Array.isArray(appointment.clientIds) &&
      appointment.clientIds.includes(client.id) &&
      (globalThis.PTSessionModel?.cycle(appointment,client.id)?.cycleId || PackageLedger.appointmentCycleId(appointment.notes)) === cycle.id
    );
    const undo = cycle.undo || {};
    const createdIds = new Set(Array.isArray(undo.createdAppointmentIds) ? undo.createdAppointmentIds : []);
    const carriedSnapshots = new Map((Array.isArray(undo.carriedAppointments) ? undo.carriedAppointments : [])
      .map(appointment => [appointment.id, appointment]));
    const hasSnapshot = createdIds.size > 0 || carriedSnapshots.size > 0;
    const cycleTimestamp = Date.parse(cycle.createdAt || '');
    const created = [];
    const restored = [];
    const unknown = [];

    cycleAppointments.forEach(appointment => {
      const generatedByRenewal = new RegExp(`Rinnovo pacchetto da\\s+${cycle.startDate}`, 'i').test(String(appointment.notes || ''));
      if (createdIds.has(appointment.id) || (!hasSnapshot && generatedByRenewal)) {
        created.push(appointment);
        return;
      }
      const carriedSnapshot = carriedSnapshots.get(appointment.id);
      if (carriedSnapshot) {
        restored.push({ ...appointment, notes: String(carriedSnapshot.notes || '') });
        return;
      }

      const rawCreatedAt = appointment.createdAt;
      const appointmentTimestamp = typeof rawCreatedAt === 'number' ? rawCreatedAt : Date.parse(rawCreatedAt || '');
      if (!hasSnapshot && Number.isFinite(cycleTimestamp) && Number.isFinite(appointmentTimestamp) && appointmentTimestamp < cycleTimestamp) {
        restored.push({
          ...appointment,
          notes: App._withPackageCycle(appointment.notes, previousCycle.startDate, previousCycle.id),
        });
        return;
      }
      unknown.push(appointment);
    });

    return { cycleAppointments, created, restored, unknown };
  },

  async _undoLastPackageRenewal(clientId) {
    if (!App.guardStudioManagement() || App._packageRenewalBusy) return;
    const clients = State.getClients();
    const clientIndex = clients.findIndex(client => client.id === clientId);
    if (clientIndex < 0) return;
    const currentClient = clients[clientIndex];
    const metrics = Services.getClientSessionMetrics(currentClient);
    const reason = prompt('Motivo dell’annullamento dell’ultimo rinnovo', 'Rinnovo inserito per errore');
    if (reason === null) return;

    let rollback;
    try {
      rollback = PackageLedger.undoLastRenewal(currentClient, metrics, { reason });
    } catch (error) {
      UI.showToast(error.message || 'Rinnovo non annullabile', 'error');
      return;
    }

    const plan = App._packageRenewalUndoAppointmentPlan(currentClient, rollback.cycle, rollback.previous);
    if (plan.unknown.length) {
      UI.showToast('Rinnovo non annullato: alcune sedute non sono riconoscibili in modo sicuro', 'error');
      alert('Non è stato modificato nulla. Controlla prima queste sedute nel ciclo corrente:\n\n' +
        plan.unknown.slice(0, 10).map(appointment => `${App._fmtLongDate(appointment.date)} ${appointment.startTime}`).join('\n'));
      return;
    }
    const changedStatus = plan.cycleAppointments.filter(appointment => appointment.status !== 'prenotato');
    if (changedStatus.length) {
      UI.showToast('Rinnovo non annullato: una o più sedute sono già state modificate', 'error');
      return;
    }

    const savedPrevious = rollback.cycle.undo?.previousClient || {};
    const previousRemaining = savedPrevious.sessionsRemaining ?? rollback.previous.sessionsRemainingAtClose;
    const updatedClient = {
      ...rollback.client,
      packageFrequency: savedPrevious.packageFrequency || rollback.previous.frequency || '',
      giorniSettimana: Array.isArray(savedPrevious.giorniSettimana)
        ? [...savedPrevious.giorniSettimana]
        : (Array.isArray(rollback.previous.days) ? [...rollback.previous.days] : []),
      packageStart: savedPrevious.packageStart || rollback.previous.startDate || '',
      packageCycleStart: savedPrevious.packageCycleStart || rollback.previous.startDate || '',
      sessionsTotal: Number(savedPrevious.sessionsTotal ?? rollback.previous.sessionsTotal ?? 0),
      sessionsRemaining: Number(previousRemaining ?? rollback.previous.sessionsTotal ?? 0),
      ptAssegnato: savedPrevious.ptAssegnato ?? rollback.previous.operatorId ?? currentClient.ptAssegnato ?? null,
      active: savedPrevious.active ?? currentClient.active,
      statoAbbonamento: savedPrevious.statoAbbonamento || currentClient.statoAbbonamento || 'Attivo',
    };

    const confirmed = confirm(
      `Annullare l’ultimo rinnovo di ${currentClient.nome} ${currentClient.cognome}?\n\n` +
      `${plan.created.length} sedute create dal rinnovo saranno eliminate.\n` +
      `${plan.restored.length} sedute trasferite saranno ricollegate al ciclo precedente.\n` +
      `Tornerà attivo il piano ${updatedClient.packageFrequency || 'precedente'} · ${(updatedClient.giorniSettimana || []).join(', ') || 'giorni precedenti'}.\n\n` +
      'Il rinnovo annullato resterà visibile nello storico.'
    );
    if (!confirmed) return;

    App._packageRenewalBusy = true;
    const originalAppointments = plan.cycleAppointments.map(appointment => ({
      ...appointment,
      clientIds: [...(appointment.clientIds || [])],
    }));
    const restoreRemoteAppointments = async () => {
      try {
        const results = await Promise.all(originalAppointments.map(appointment => SupabaseSync.pushAppointment(appointment)));
        return !results.some(result => result?.error);
      } catch (_) {
        return false;
      }
    };

    try {
      const appointmentResults = await Promise.all([
        ...plan.restored.map(appointment => SupabaseSync.pushAppointment(appointment)),
        ...plan.created.map(appointment => SupabaseSync.deleteAppointment(appointment.id)),
      ]);
      if (appointmentResults.some(result => result?.error)) {
        await restoreRemoteAppointments();
        throw new Error('Sincronizzazione delle sedute non riuscita');
      }

      const clientSync = await SupabaseSync.pushClient(updatedClient);
      if (clientSync?.error) {
        await restoreRemoteAppointments();
        throw new Error('Il cliente non è stato ripristinato: le sedute sono tornate allo stato iniziale');
      }

      const removedIds = new Set(plan.created.map(appointment => appointment.id));
      const restoredById = new Map(plan.restored.map(appointment => [appointment.id, appointment]));
      State.saveAppointments(State.getAppointments()
        .filter(appointment => !removedIds.has(appointment.id))
        .map(appointment => restoredById.get(appointment.id) || appointment));
      State.saveClients(clients.map(client => client.id === clientId ? updatedClient : client));
      if (CONFIG.SHEETS.enabled) {
        try {
          await Sheets.pushClient(updatedClient);
          plan.restored.forEach(appointment => Sheets.pushAppointment(appointment));
        } catch (error) {
          console.warn('[Pacchetto] ripristino completato, mirror Sheets non aggiornato', error);
        }
      }
      Calendar.render();
      Clients.render();
      UI.showToast(`Rinnovo annullato · ${plan.created.length} sedute eliminate · ciclo precedente ripristinato`, 'success');
      App._openPackageFinance(clientId);
    } catch (error) {
      console.warn('[Pacchetto] annullamento rinnovo non completato', error);
      UI.showToast(error.message || 'Rinnovo non annullato', 'error');
      App._openPackageFinance(clientId);
    } finally {
      App._packageRenewalBusy = false;
    }
  },

  async _renewPackageAppointments(clientId) {
    if (typeof ExpectedRenewals !== 'undefined' && await ExpectedRenewals.forClient(clientId)) return;
    if (!App.guardStudioManagement() || App._packageRenewalBusy) return;
    const currentClient = State.getClients().find(client => client.id === clientId);
    if (!currentClient) return;

    if ((currentClient.packageTypes||[]).some(t=>['PT 1:1','PT 1:2'].includes(t)))return UI.showToast('Usa Anteprima e riserva sedute','error');

    const planValidation = App._updateRenewalPlanPreview();
    if (!planValidation.ok) {
      UI.showToast(planValidation.message, 'error');
      return;
    }
    const frequency = planValidation.frequency;
    const days = planValidation.days;
    const fromDate = planValidation.fromDate;
    const time = planValidation.time;
    const schedulingStart = App._renewalSchedulingStart(fromDate, time);
    const selectedOperator = currentClient.ptAssegnato || null;
    const renewCount = planValidation.sessions;

    const serviceId = App._packageServiceId(currentClient);
    const service = serviceId ? Services.getService(serviceId) : null;
    if (!service) {
      UI.showToast('Pacchetto PT non impostato per questo cliente', 'error');
      return;
    }

    const metrics = Services.getClientSessionMetrics(currentClient);
    let renewal;
    let validationError = null;
    try {
      renewal = RenewalPolicy.renew([currentClient],currentClient, metrics, {
        sessions: renewCount,
        startDate: fromDate,
        amount: document.getElementById('pkg-renew-amount')?.value,
        paidNow: document.getElementById('pkg-renew-paid')?.value,
        paymentDate: document.getElementById('pkg-renew-payment-date')?.value,
        dueDate: document.getElementById('pkg-renew-due-date')?.value,
        paymentMethod: document.getElementById('pkg-renew-method')?.value,
        paymentNote: document.getElementById('pkg-renew-note')?.value,
        renewalNote: document.getElementById('pkg-renew-note')?.value,
        frequency,
        days,
        time,
        operatorId: selectedOperator,
      });
    } catch (error) {
      UI.showToast(error.message || 'Dati del rinnovo non validi', 'error');
      return;
    }

    const futureToCarry = State.getAppointments().filter(appt =>
      appt.status === 'prenotato' &&
      appt.date >= fromDate &&
      appt.serviceId === serviceId &&
      Array.isArray(appt.clientIds) &&
      appt.clientIds.includes(clientId) &&
      Services.appointmentInCurrentPackageCycle(appt, currentClient)
    );
    if (futureToCarry.length) {
      UI.showToast(`Ci sono ${futureToCarry.length} sedute future da verificare prima del rinnovo`, 'error');
      return;
    }
    const futureOutsidePlan = futureToCarry.filter(appointment => !days.includes(App._weekdayName(appointment.date)));
    if (futureOutsidePlan.length) {
      UI.showToast(`${futureOutsidePlan.length} sedute future non rispettano i nuovi giorni`, 'error');
      alert(
        'Rinnovo non avviato. Sposta la data di inizio dopo le vecchie prenotazioni oppure aggiorna prima queste sedute:\n\n' +
        futureOutsidePlan.slice(0, 10).map(appointment => `${App._fmtLongDate(appointment.date)} ${appointment.startTime}`).join('\n')
      );
      return;
    }

    const operator = selectedOperator ? Services.getOperator(selectedOperator) : null;
    const operatorLabel = operator ? `${operator.nome} ${operator.cognome}` : 'senza PT assegnato';

    App._packageRenewalBusy = true;
    const submitButton = document.getElementById('pkg-renew-submit');
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Verifica e salvataggio…';
    }

    const backupClients = State.getClients().map(client => ({ ...client }));
    const backupAppointments = State.getAppointments().map(appt => ({
      ...appt,
      clientIds: [...(appt.clientIds || [])],
    }));
    let updatedClient = {
      ...renewal.client,
      packageFrequency: frequency,
      giorniSettimana: days,
      packageStart: fromDate,
      packageCycleStart: fromDate,
      sessionsTotal: renewCount,
      sessionsRemaining: renewCount,
      active: true,
      statoAbbonamento: currentClient.statoAbbonamento || 'Attivo',
      notes: App._withPtAudit(renewal.client.notes, `pacchetto rinnovato · ciclo ${renewal.cycle.id}`),
    };
    const carriedAppointments = futureToCarry.map(appt => ({
      ...appt,
      notes: App._withPtAudit(
        App._withPackageCycle(appt.notes, fromDate, renewal.cycle.id),
        'seduta collegata al nuovo ciclo'
      ),
      updatedAt: Date.now(),
    }));
    const carriedById = new Map(carriedAppointments.map(appt => [appt.id, appt]));
    const plannedAppointments = backupAppointments.map(appt => carriedById.get(appt.id) || appt);
    const created = [];
    const skipped = [];
    const missing = renewCount - carriedAppointments.length;

    try {
      // Stato temporaneo usato solo per validare capienza, disponibilita',
      // giorni acquistati e numero esatto di sedute del nuovo ciclo.
      State.saveClients(backupClients.map(client => client.id === clientId ? updatedClient : client));
      State.saveAppointments(plannedAppointments);
      planValidation.rows.some(({date,time,duration}) => {
        if (created.length >= missing) return true;
        const now = Date.now();
        const draft = {
          id: State.genId('a'),
          serviceId,
          clientIds: [clientId],
          operatorId: selectedOperator,
          date,
          startTime: time,
          durationMin: duration,
          bufferMin: service.bufferMin ?? CONFIG.defaultBufferMin ?? 10,
          status: 'prenotato',
          notes: App._withPtAudit(
            App._withPackageCycle(`Rinnovo pacchetto da ${fromDate}`, fromDate, renewal.cycle.id),
            'seduta creata dal rinnovo pacchetto'
          ),
          createdAt: now,
          updatedAt: now,
        };
        const validation = Services.canBookAppointment(draft, { strictPackageDays: true });
        if (!validation.ok) {
          skipped.push(`${App._fmtLongDate(date)}: ${validation.errors[0]}`);
          return false;
        }
        created.push(draft);
        State.saveAppointments([...State.getAppointments(), draft]);
        return false;
      });
    } catch (error) {
      validationError = error;
    } finally {
      State.saveClients(backupClients);
      State.saveAppointments(backupAppointments);
    }

    if (validationError) {
      App._packageRenewalBusy = false;
      UI.showToast(validationError.message || 'Verifica del rinnovo non riuscita', 'error');
      App._openPackageFinance(clientId);
      return;
    }

    if (created.length !== missing) {
      App._packageRenewalBusy = false;
      UI.showToast(`Rinnovo annullato: trovate ${created.length} date valide su ${missing} necessarie`, 'error');
      alert('Nessun dato è stato salvato. Risolvi i conflitti o cambia giorni/orario:\n' + skipped.slice(0, 12).join('\n'));
      App._openPackageFinance(clientId);
      return;
    }

    const effectiveAppointments = [...carriedAppointments, ...created]
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
    const firstEffectiveAppointment = effectiveAppointments[0] || null;
    const skippedSummary = skipped.length
      ? `\nDate precedenti saltate per conflitto (${skipped.length}):\n${skipped.slice(0, 5).join('\n')}\n`
      : '';
    const confirmed = confirm(
      `Rinnovo pacchetto di ${currentClient.nome} ${currentClient.cognome}.\n\n` +
      `Nuovo ciclo: ${renewCount} sedute · ${frequency} · decorrenza ${fromDate}.\n` +
      `Orari: ${planValidation.message}, PT ${operatorLabel}.\n` +
      `Prima lezione effettiva: ${firstEffectiveAppointment ? `${App._fmtLongDate(firstEffectiveAppointment.date)} alle ${firstEffectiveAppointment.startTime}` : 'nessuna'}.\n` +
      skippedSummary +
      `Valore: ${App._fmtMoney(renewal.finance.total)} · incassato ora: ${App._fmtMoney(renewal.finance.paid)} · saldo: ${App._fmtMoney(renewal.finance.balance)} (${renewal.finance.status}).\n` +
      `${futureToCarry.length} sedute future saranno trasferite e ${created.length} nuove sedute saranno create.\n\n` +
      `Il ciclo precedente (${metrics.completed}/${metrics.total || 0} fatte) sarà chiuso nello storico.`
    );
    if (!confirmed) {
      App._packageRenewalBusy = false;
      App._openPackageFinance(clientId);
      return;
    }

    try {
      updatedClient = App._withRenewalUndoSnapshot(
        updatedClient,
        renewal.cycle.id,
        currentClient,
        futureToCarry,
        created
      );
    } catch (error) {
      App._packageRenewalBusy = false;
      UI.showToast(error.message || 'Rinnovo annullato: impossibile preparare il ripristino', 'error');
      App._openPackageFinance(clientId);
      return;
    }

    const changedAppointments = [...carriedAppointments, ...created];
    let appointmentSync;
    try {
      appointmentSync = await Promise.all(changedAppointments.map(appt => SupabaseSync.pushAppointment(appt)));
    } catch (error) {
      appointmentSync = [{ error: error.message || String(error) }];
    }
    if (appointmentSync.some(result => result?.error)) {
      const rollbackOk = await App._rollbackPackageRenewalRemote(futureToCarry, created);
      App._packageRenewalBusy = false;
      UI.showToast(rollbackOk
        ? 'Rinnovo annullato: sincronizzazione fallita, nessun dato parziale conservato'
        : 'Rinnovo annullato: verifica la connessione prima di riprovare', 'error');
      App._openPackageFinance(clientId);
      return;
    }

    let clientSync;
    try {
      clientSync = await SupabaseSync.pushClient(updatedClient);
    } catch (error) {
      clientSync = { error: error.message || String(error) };
    }
    if (clientSync?.error) {
      const rollbackOk = await App._rollbackPackageRenewalRemote(futureToCarry, created);
      App._packageRenewalBusy = false;
      UI.showToast(rollbackOk
        ? 'Rinnovo non completato: ' + clientSync.error + ' Le sedute aggiuntive sono state ripristinate.'
        : 'Rinnovo non completato: verifica la sincronizzazione prima di riprovare', 'error');
      App._openPackageFinance(clientId);
      return;
    }

    const finalById = new Map(carriedAppointments.map(appt => [appt.id, appt]));
    State.saveClients(backupClients.map(client => client.id === clientId ? updatedClient : client));
    State.saveAppointments([
      ...backupAppointments.map(appt => finalById.get(appt.id) || appt),
      ...created,
    ].sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`)));
    App._lastRenewedPackage = { clientId, cycleId: renewal.cycle.id, appointmentIds: changedAppointments.map(appt => appt.id) };
    if (CONFIG.SHEETS.enabled) {
      await Sheets.pushClient(updatedClient);
      created.forEach(appt => Sheets.pushAppointment(appt));
    }
    App._packageRenewalBusy = false;
    Calendar.render();
    Clients.render();
    UI.showToast(
      `Rinnovo completo · ${carriedAppointments.length} sedute mantenute, ${created.length} create · saldo ${App._fmtMoney(renewal.finance.balance)}`,
      'success'
    );
    App._openPackageFinance(clientId);
  },

  async _includeAppointmentInPackage(apptId, clientId) {
    if (!App.guardPackageManagement(clientId)) return;
    const client = Services.getClient(clientId);
    const before = State.getAppointments().find(a => a.id === apptId);
    if (!client || !before || !App.guardPortalEdit('appointment', before)) return;
    if (before.clientIds?.length !== 1 || before.clientIds[0] !== clientId ||
        !Services.serviceUsesPackageSessions(before.serviceId) || before.status !== 'prenotato' || before.date < App._dateStr(new Date())) return;
    if (Services.appointmentInCurrentPackageCycle(before, client)) return;
    if (Services.getClientSessionMetrics(client).toSchedule <= 0) {
      UI.showToast('Tutte le sedute del ciclo sono già programmate', 'info'); return;
    }
    if (!confirm('Includere questa seduta nel pacchetto corrente? Data e orario rimangono invariati.')) return;
    const cycle = Services.getPackageCycleContext(client);
    const saved = await App._persistAppointment({ ...before, notes: App._withPtAudit(
      App._withPackageCycle(before.notes, cycle.start, cycle.id), 'seduta inclusa nel ciclo corrente'
    ) }, before);
    if (!saved) return;
    Calendar.render();
    App.openPackageOverview(clientId);
    UI.showToast('Seduta inclusa nel pacchetto · conteggio aggiornato', 'success');
  },

  _packageTimeBatchEligible(appt, client) {
    return !!appt && !!client && !App.isPortalPtMode() && App.canEditAppointment(appt) &&
      appt.status === 'prenotato' && appt.date >= App._dateStr(new Date()) &&
      appt.clientIds?.length === 1 && appt.clientIds[0] === client.id &&
      Services.serviceUsesPackageSessions(appt.serviceId) && Services.appointmentInCurrentPackageCycle(appt, client);
  },

  _selectPackageTimeBatch(clientId) {
    const client = State.getClients().find(c => c.id === clientId);
    const from = document.getElementById('pkg-batch-from').value || App._dateStr(new Date());
    const day = document.getElementById('pkg-batch-weekday').value;
    document.querySelectorAll('[name=pkg-batch-session]').forEach(el => {
      const appt = State.getAppointments().find(a => a.id === el.value);
      el.checked = App._packageTimeBatchEligible(appt, client) && appt.date >= from &&
        (day === '' || new Date(appt.date + 'T12:00:00').getDay() === Number(day));
    });
    App._updatePackageTimeBatchSummary();
  },

  _updatePackageTimeBatchSummary() {
    const count = [...document.querySelectorAll('[name=pkg-batch-session]:checked')].length;
    const output = document.getElementById('pkg-batch-result');
    if (output) output.textContent = `${count} sedute selezionate. Scrivi il nuovo orario e premi Applica nuovo orario.`;
  },

  async _savePackageTimeBatch(clientId) {
    if (App._packageBatchSaving || App.isPortalPtMode() || !App.guardPackageManagement(clientId)) return;
    const client = State.getClients().find(c => c.id === clientId);
    const selected = [...document.querySelectorAll('[name=pkg-batch-session]:checked')];
    if (!selected.length) return UI.showToast('Seleziona almeno una seduta', 'error');
    const commonTime = document.getElementById('pkg-batch-time')?.value || '';
    if (commonTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(commonTime)) return UI.showToast('Indica un orario valido', 'error');
    const changes = [];
    for (const el of selected) {
      const before = State.getAppointments().find(a => a.id === el.value);
      const time = commonTime || document.getElementById('pkg-time-' + el.value)?.value;
      if (!App._packageTimeBatchEligible(before, client) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) {
        return UI.showToast('Selezione non più valida: riapri il Quadro pacchetto', 'error');
      }
      if (time !== before.startTime) changes.push({before: {...before}, next: {...before, startTime: time}});
    }
    if (!changes.length) return UI.showToast('Nessun orario da aggiornare tra le sedute selezionate', 'error');
    for (const {next} of changes) {
      const validation = Services.canBookAppointment(next, {strictPackageDays: false});
      if (!validation.ok) return App._showPackageAvailabilityError('Nessuna modifica salvata: verifica questa seduta', next, validation.errors);
    }
    if (!confirm('Confermi il cambio orario di ' + changes.length + ' sedute?\n\n' + changes.map(({before,next}) =>
      `${before.date}: ${before.startTime} → ${next.startTime}`).join('\n') + '\n\nDate, PT, durata e stato restano invariati.')) return;
    App._packageBatchSaving = true;
    const button = document.getElementById('pkg-batch-save');
    const output = document.getElementById('pkg-batch-result');
    if (button) button.disabled = true;
    let savedCount = 0;
    try {
      for (const {before,next} of changes) {
        if (output) output.textContent = `Salvataggio ${savedCount + 1} di ${changes.length}…`;
        const saved = await App._persistAppointment({...next, notes: App._withPtAudit(before.notes, 'orario aggiornato da selezione multipla')}, before);
        if (!saved) break;
        savedCount++;
        if (CONFIG.SHEETS.enabled) Sheets.pushAppointment(saved);
      }
    } finally {
      App._packageBatchSaving = false;
      if (button) button.disabled = false;
      Calendar.render();
      const message = savedCount === changes.length ? `${savedCount} sedute aggiornate` :
        `Salvate ${savedCount} di ${changes.length} sedute. Operazione interrotta: ricarica il quadro e verifica le restanti prima di riprovare.`;
      if (savedCount > 0) App.openPackageOverview(clientId);
      const currentOutput = document.getElementById('pkg-batch-result');
      if (currentOutput) currentOutput.textContent = message;
      UI.showToast(message, savedCount === changes.length ? 'success' : 'error');
    }
  },

  async _updatePackageAppointmentRow(apptId) {
    const appt = State.getAppointments().find(a => a.id === apptId);
    if (!App.guardPortalEdit('appointment', appt)) return;
    const nextDate = document.getElementById(`pkg-date-${apptId}`)?.value;
    const nextTime = document.getElementById(`pkg-time-${apptId}`)?.value;
    const nextOperatorId = App.isPortalPtMode() && App.portalOperatorId()
      ? App.portalOperatorId()
      : (document.getElementById(`pkg-operator-${apptId}`)?.value || null);
    const nextStatus = document.getElementById(`pkg-status-${apptId}`)?.value;
    if (!appt || !nextDate || !nextTime || !nextStatus) return;
    if (appt.date === nextDate && appt.startTime === nextTime && (appt.operatorId || null) === nextOperatorId && PTSessionModel.statusValue(appt) === nextStatus) {
      UI.showToast('Riga gia aggiornata', 'success');
      return;
    }

    const patch = PTSessionModel.withStatus({ ...appt, date: nextDate, startTime: nextTime, operatorId: nextOperatorId },nextStatus);
    const validation = Services.canBookAppointment(patch, { strictPackageDays: false });
    if (!validation.ok) {
      UI.showToast(validation.errors[0], 'error');
      App._openConflictOverview(patch, validation.errors, { returnPackageClientId: appt.clientIds?.[0] || null });
      return;
    }

    const updated = {
      ...appt,
      date: nextDate,
      startTime: nextTime,
      operatorId: nextOperatorId,
      status: patch.status,
      notes: App._withPtAudit(patch.notes, 'seduta aggiornata dal quadro pacchetto'),
    };
    const origine = {date:appt?.date,startTime:appt?.startTime};
    const saved = await App._persistAppointment(updated, appt);
    if (!saved) return;
    if (CONFIG.SHEETS.enabled) Sheets.pushAppointment(saved);
    Calendar.render();
    UI.showToast(testoSpostamento(origine,saved,'Singola seduta aggiornata'), 'success');
    const clientId = saved?.clientIds?.[0];
    if (clientId) App.openPackageOverview(clientId);
  },

  async _deletePackageAppointment(apptId) {
    if (App.isPortalPtMode()) {
      UI.showToast('Modalità PT: le sedute si annullano, non si eliminano', 'error');
      return;
    }
    const appt = State.getAppointments().find(a => a.id === apptId);
    if (appt?.serviceId === 'pt12') return App._markCancelled(apptId);
    if (!appt) return;
    if (!App.guardPortalEdit('appointment', appt)) return;
    const client = appt.clientIds?.map(Services.getClient).find(Boolean);
    const affectsCurrentCycle = appt.status === 'fatto' && client && Services.appointmentInCurrentPackageCycle(appt, client);
    const impact = affectsCurrentCycle
      ? '\n\nÈ una lezione fatta del ciclo corrente: il residuo aumenterà automaticamente di 1.'
      : '\n\nLo storico e il ciclo corrente verranno ricalcolati automaticamente.';
    if (!confirm(`Eliminare definitivamente questa seduta?${impact}`)) return;
    const result = await SupabaseSync.deleteAppointment(apptId);
    if (result?.error) {
      UI.showToast('Seduta non eliminata: errore di sincronizzazione', 'error');
      return;
    }
    Services.deleteAppointment(apptId);
    const balance = App._recalculateClientSessions
      ? await App._recalculateClientSessions(appt.clientIds || [])
      : { ok: true };
    Calendar.render();
    UI.showToast(balance?.ok === false ? 'Seduta eliminata, residuo da verificare' : 'Seduta eliminata e conteggi aggiornati', balance?.ok === false ? 'info' : 'success');
    const clientId = appt.clientIds?.[0];
    if (clientId) App.openPackageOverview(clientId);
  },

  async _generateMissingPackageAppointments(clientId) {
    if (!App.guardPackageManagement(clientId)) return;
    const client = State.getClients().find(c => c.id === clientId);
    if (!client) return;
    if ((client.packageTypes || []).includes('PT 1:2')) return PTPairSessions.open(client.id, false);

    const serviceId = App._packageServiceId(client);
    const service = serviceId ? Services.getService(serviceId) : null;
    if (!service) {
      UI.showToast('Pacchetto PT non impostato per questo cliente', 'error');
      return;
    }

    const metrics = Services.getClientSessionMetrics(client);
    if (metrics.total <= 0) {
      UI.showToast('Imposta prima le sessioni totali del pacchetto', 'error');
      return;
    }
    const missing = metrics.toSchedule;
    if (missing <= 0) {
      UI.showToast('Non ci sono sedute mancanti da programmare', 'success');
      return;
    }

    const time = document.getElementById('pkg-gen-time')?.value || '';
    const dates = App._suggestPackageDates(client, missing * 6);
    const created = [];
    const skipped = [];

    dates.some(date => {
      if (created.length >= missing) return true;
      const slot = App._packageSlotForDate(client, date);
      if (!time && !slot?.startTime) {
        skipped.push(`${App._fmtLongDate(date)}: manca un orario di riferimento; indica l’orario`);
        return false;
      }
      const draft = {
        serviceId,
        clientIds: [client.id],
        operatorId: App.isPortalPtMode() && App.portalOperatorId()
          ? App.portalOperatorId()
          : (slot?.operatorId || client.ptAssegnato || null),
        date,
        startTime: time || slot.startTime,
        durationMin: slot?.durationMin || service.durationMin || 60,
        bufferMin: slot?.bufferMin ?? service.bufferMin ?? CONFIG.defaultBufferMin ?? 10,
        status: 'prenotato',
        notes: App._withPtAudit(
          App._withPackageCycle(
            'Programmazione generata dal quadro pacchetto',
            Services.getPackageCycleContext(client).start,
            Services.getPackageCycleContext(client).id
          ),
          'seduta generata dal pacchetto'
        ),
      };
      const validation = Services.canBookAppointment(draft, { strictPackageDays: true });
      if (!validation.ok) {
        skipped.push(`${App._fmtLongDate(date)}: ${validation.errors[0]}`);
        return false;
      }
      created.push(Services.addAppointment(draft));
      return false;
    });

    if (created.length) {
      await Promise.all(created.map(appt => SupabaseSync.pushAppointment(appt)));
      if (CONFIG.SHEETS.enabled) created.forEach(appt => Sheets.pushAppointment(appt));
      Calendar.render();
    }

    if (skipped.length) {
      UI.showToast(`${created.length} create, ${skipped.length} date saltate per conflitti`, created.length ? 'info' : 'error');
      alert('Date non generate per conflitto:\n' + skipped.slice(0, 12).join('\n'));
      console.warn('[Pacchetto] Sedute saltate:', skipped);
    } else {
      UI.showToast(`${created.length} sedute programmate`, 'success');
    }
    App.openPackageOverview(client.id);
  },


  // ── GESTIONE DATI ────────────────────────────────────
  openDataManager() {
    if (App.isSummaryCalendar()) return App.withCalendarHistory(() => App.openDataManager());
    const hasBackup = !!localStorage.getItem('neacea_backup');
    const lastSync  = localStorage.getItem('neacea_last_sync');
    const bkRaw     = localStorage.getItem('neacea_backup');
    const bkDate    = bkRaw ? new Date(JSON.parse(bkRaw).ts).toLocaleString('it-IT') : null;

    const html = `
      <div class="modal-header">
        <h3>💾 Gestione Dati</h3>
        <button class="modal-close" onclick="UI.closeModal()">✕</button>
      </div>
      <div class="modal-body">

        <div class="form-section-label">Backup e ripristino</div>

        <div class="data-action-row">
          <div class="data-action-info">
            <div class="data-action-title">⬇ Esporta dati</div>
            <div class="data-action-sub">Scarica un file JSON con tutti i tuoi appuntamenti, clienti e staff</div>
          </div>
          <button class="act-btn primary" onclick="State.exportData();UI.showToast('File scaricato','success')">Esporta JSON</button>
        </div>

        <p>Importazione e sincronizzazione dell’archivio locale disabilitate.</p>

        ${hasBackup ? `
        <div class="data-action-row" style="border-color:var(--green);background:var(--green-pale)">
          <div class="data-action-info">
            <div class="data-action-title" style="color:var(--green)">↩ Ripristina backup</div>
            <div class="data-action-sub">Dati salvati il ${bkDate} — prima dell'ultimo reset</div>
          </div>
          <button class="act-btn primary" onclick="App._restoreBackup()">Ripristina</button>
        </div>` : ''}

        <div class="form-section-label" style="margin-top:20px">Reset</div>

        <div class="data-action-row" style="border-color:var(--gold)">
          <div class="data-action-info">
            <div class="data-action-title">🔄 Torna ai dati demo</div>
            <div class="data-action-sub">Sostituisce i dati attuali con quelli demo — salva automaticamente un backup prima</div>
          </div>
          <button class="act-btn gold" onclick="App._resetDemo()">Reset demo</button>
        </div>

        <div class="data-action-row" style="border-color:var(--red)">
          <div class="data-action-info">
            <div class="data-action-title">🗑 Reset completo</div>
            <div class="data-action-sub">Cancella tutto — usa solo se vuoi ripartire da zero</div>
          </div>
          <button class="act-btn del" onclick="App._resetHard()">Reset totale</button>
        </div>

      </div>
      <div class="modal-footer">
        <button class="btn-ghost" onclick="UI.closeModal()">Chiudi</button>
      </div>
    `;
    UI.openModal(html);
  },

  async _importFile() { UI.showToast('Importazione locale disabilitata', 'error'); return {error:'Importazione locale disabilitata'}; },

  _restoreBackup() {
    if (!confirm('Ripristinare il backup? I dati attuali verranno sovrascritti.')) return;
    if (State.restoreBackup()) {
      UI.closeModal(); Calendar.render();
      UI.showToast('Backup ripristinato', 'success');
    } else {
      UI.showToast('Nessun backup disponibile', 'error');
    }
  },

  _resetDemo() {
    if (!confirm('Tornare ai dati demo? I dati attuali saranno salvati come backup.')) return;
    State.reset();
    UI.closeModal(); Calendar.render();
    UI.showToast('Dati demo ripristinati — backup salvato automaticamente', 'success');
  },

  _resetHard() {
    if (!confirm('ATTENZIONE: questa operazione cancella TUTTI i dati senza backup.\nSei sicuro?')) return;
    if (!confirm('Ultima conferma — questa azione è irreversibile.')) return;
    State.resetHard();
    UI.closeModal(); Calendar.render();
    UI.showToast('Reset completo eseguito', 'success');
  },

  isSummaryCalendar() {
    return typeof SupabaseSync !== 'undefined' && !!SupabaseSync.dashboardSnapshot?.();
  },

  withCalendarHistory(action) {
    if (!App.isSummaryCalendar()) return action();
    const intent = App._calendarIntent = (App._calendarIntent || 0) + 1;
    if (!App._calendarHistoryInFlight) {
      App._calendarHistoryInFlight = (async () => {
        try {
          await App._supabaseRefreshInFlight;
          await SupabaseSync.pullAll({ requireComplete: true });
          return true;
        } catch (error) {
          console.warn('[Supabase] storico operativo non disponibile:', error);
          UI.showToast('Storico non disponibile. Riprova prima di modificare.', 'error');
          return false;
        } finally {
          App._calendarHistoryInFlight = null;
        }
      })();
    }
    return App._calendarHistoryInFlight.then(ready => {
      if (ready && App._calendarIntent === intent) return action();
    });
  },

  async openCalendarView(view) {
    const intent = App._calendarIntent = (App._calendarIntent || 0) + 1;
    if (App._calendarHistoryInFlight) await App._calendarHistoryInFlight;
    if (App._calendarIntent !== intent) return;
    if (App._summaryCalendarAvailable !== false && ['dashboard', 'clients'].includes(view) && !App.isSummaryCalendar()) {
      try {
        await App._supabaseRefreshInFlight;
        if (!App._supabaseRefreshInFlight) {
          App._supabaseRefreshInFlight = SupabaseSync.pullDashboard(App._dateStr(new Date()))
            .finally(() => { App._supabaseRefreshInFlight = null; });
        }
        const summary = await App._supabaseRefreshInFlight;
        if (!summary && App._summaryCalendarAvailable) throw Error('Riepilogo non disponibile');
        App._summaryCalendarAvailable = !!summary;
      } catch (error) {
        console.warn('[Supabase] riepilogo non disponibile:', error);
        UI.showToast('Riepilogo non disponibile. Riprova.', 'error');
        return;
      }
    }
    if (App._calendarIntent === intent) return Calendar.switchView(view);
  },

  async _openClientHistory(client) {
    const snapshot = SupabaseSync.dashboardSnapshot();
    const totals = snapshot.packages[client.id]?.metrics;
    if (!totals) return;
    UI.openModal(`<div class="modal-header">
      <div><h3>Quadro pacchetto</h3><p class="modal-subtitle">${App._escapeHtml(App._operatorLabel(client))}</p></div>
      <button type="button" class="modal-close" aria-label="Chiudi" onclick="UI.closeModal()">✕</button>
    </div>
    <div class="modal-body package-overview" id="calendar-client-history">
      <div class="package-overview-kpis">
        <div><span>Acquistate nel ciclo</span><strong>${totals.total || 'Da impostare'}</strong></div>
        <div><span>Fatte nel ciclo</span><strong>${totals.completed}</strong></div>
        <div><span>Assenze scalate</span><strong>${totals.chargedAbsences}</strong></div>
        <div><span>Residue</span><strong>${totals.remaining}</strong></div>
        <div><span>Fatte complessive</span><strong>${totals.lifetimeCompleted}</strong></div>
      </div>
      <h4>Storico sedute</h4>
      <p role="status" data-history-status></p>
      <table class="data-table" aria-label="Storico sedute">
        <thead><tr><th>Data</th><th>Ora</th><th>Servizio</th><th>PT</th><th>Stato</th></tr></thead>
        <tbody></tbody>
      </table>
      <button class="btn" data-history-more hidden>Carica altre sedute</button>
    </div>
    <div class="modal-footer"><button class="btn-ghost" onclick="UI.closeModal()">Chiudi</button>
      <button class="btn-primary" id="calendar-manage-package">${client.active === false ? 'Apri quadro completo' : 'Gestisci pacchetto'}</button></div>`);
    const panel = document.getElementById('calendar-client-history');
    const status = panel.querySelector('[data-history-status]');
    const more = panel.querySelector('[data-history-more]');
    const manage = document.getElementById('calendar-manage-package');
    let offset = 0;
    const shown = new Set();
    const stillOpen = () => panel.isConnected && document.getElementById('modal-overlay').classList.contains('open');
    if (manage) manage.onclick = () => App.withCalendarHistory(() => {
      if (stillOpen()) App.openPackageOverview(client.id);
    });
    const load = async () => {
      more.disabled = true;
      status.textContent = 'Caricamento sedute…';
      try {
        const page = await SupabaseSync.pullClientHistory(client.id, offset);
        if (!stillOpen()) return;
        const newRows = page.appointments.filter(appointment => !shown.has(appointment.id));
        panel.querySelector('tbody').insertAdjacentHTML('beforeend', newRows.map(appointment => {
          const label = Services.getService(appointment.serviceId)?.label || appointment.serviceId;
          const ownStatus = appointment.status === 'annullato' ? 'annullato' : PTSessionModel.status(appointment, client.id);
          const shownStatus = PTSessionModel.chargedAbsence(appointment, client.id)
            ? 'Non svolta · seduta scalata' : CONFIG.STATUS[ownStatus]?.label || ownStatus;
          return `<tr><td>${App._escapeHtml(App._fmtLongDate(appointment.date))}</td><td>${App._escapeHtml(appointment.startTime)}</td>
            <td>${App._escapeHtml(label)}</td><td>${App._escapeHtml(Services.operatorFullName(appointment.operatorId))}</td>
            <td>${App._escapeHtml(shownStatus)}</td></tr>`;
        }).join(''));
        newRows.forEach(appointment => shown.add(appointment.id));
        offset += page.appointments.length;
        status.textContent = offset ? '' : 'Nessuna seduta collegata.';
        more.hidden = !page.more;
        more.textContent = 'Carica altre sedute';
      } catch (error) {
        if (!stillOpen()) return;
        status.textContent = 'Storico sedute non disponibile.';
        more.hidden = false;
        more.textContent = 'Riprova';
      } finally { more.disabled = false; }
    };
    more.onclick = load;
    await load();
  },

  async refreshFromSupabase({ silent = true, force = false } = {}) {
    if (App._calendarHistoryInFlight) return App._calendarHistoryInFlight;
    if (!force && window.PTAvailabilityOverview?.shouldPauseAutoRefresh?.()) return;
    // Focus, visibility and the timer may arrive together: share a single read.
    if (App._supabaseRefreshInFlight) return App._supabaseRefreshInFlight;
    App._supabaseRefreshInFlight = (async () => {
      try {
        const result = App.isSummaryCalendar()
          ? await SupabaseSync.pullDashboard(App._dateStr(new Date()))
          : await SupabaseSync.pullAll();
        // Keep existing DOM, filters and scroll when the remote data are identical.
        const birthdaysChanged = typeof Birthdays !== 'undefined' ? await Birthdays.refresh(force) : false;
        if (force || birthdaysChanged || result?.changed !== false) Calendar.render();
        else Calendar.refreshClock?.();
        void Calendar.refreshStudioAgenda?.();
        if (!silent) UI.showToast('Calendario aggiornato da Supabase', 'success');
      } catch (err) {
        console.warn('[Supabase] refresh non riuscito:', err);
        if (!silent) UI.showToast('Aggiornamento Supabase non riuscito', 'error');
      }
    })();
    try { return await App._supabaseRefreshInFlight; }
    finally { App._supabaseRefreshInFlight = null; }
  },

  async syncLocalToSupabase() { return {success:false,error:'Sincronizzazione locale disabilitata'}; },

  // ── INIT ─────────────────────────────────────────────
  async init() {
    if (window.NeaceaStudioSession?.requested) await window.NeaceaStudioSession.ready;
    const params = new URLSearchParams(window.location.search);
    const ptMode = params.get('pt') === '1' || params.get('mode') === 'pt';
    const showDashboard = !params.get('view') || params.get('view') === 'dashboard';
    const panel = document.getElementById('view-dashboard');
    State.init();
    try {
      const options = { requireComplete: true };
      if (!ptMode && showDashboard) {
        options.dashboardDate = Calendar.getCurrentDateStr();
        options.onDashboard = data => Calendar.renderDashboard(data);
      }
      const compactView = showDashboard || params.get('view') === 'clients';
      const [summary] = await Promise.all([
        compactView && SupabaseSync.pullDashboard?.(Calendar.getCurrentDateStr()),
        window.CalendarFlex?.ready,
      ]);
      if (compactView) App._summaryCalendarAvailable = !!summary;
      if (!summary) await SupabaseSync.pullAll(options);
      if (!await App._initPortalPtMode()) throw Error('Sessione PT non valida');
      if (typeof Birthdays !== 'undefined') await Birthdays.refresh(true);
    } catch (error) {
      console.warn('[Supabase] avvio Calendario non riuscito:', error);
      if (panel) {
        panel.innerHTML = '<p role="alert">Impossibile completare il caricamento del Calendario.</p><button class="btn" data-calendar-retry>Riprova</button> <button class="btn" data-calendar-login>Accedi al Calendario</button>';
        panel.querySelector('[data-calendar-retry]').onclick = () => window.location.reload();
        panel.querySelector('[data-calendar-login]').onclick = () => window.CalendarAudit?.login();
      }
      return;
    }

    document.querySelectorAll('[data-view]').forEach(el => {
      el.addEventListener('click', e => { e.preventDefault(); void App.openCalendarView(el.dataset.view); });
    });

    document.getElementById('modal-overlay')?.addEventListener('click', e => {
      if (e.target === e.currentTarget) UI.closeModal();
    });

    const allowedViews = App.isPortalPtMode()
      ? ['dashboard', 'day', 'week', 'room', 'clients', 'situation']
      : ['dashboard', 'day', 'week', 'room', 'availability', 'clients', 'situation', 'operators', 'messaggi'];
    const initialView = allowedViews.includes(params.get('view'))
      ? params.get('view')
      : 'dashboard';
    Calendar.switchView(initialView);
    document.querySelector('.topbar-tabs')?.removeAttribute('inert');
    document.querySelector('.topbar-right')?.removeAttribute('inert');

    window.addEventListener('focus', () => App.refreshFromSupabase({ silent: true }));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) App.refreshFromSupabase({ silent: true });
    });
    setInterval(() => {
      if (!document.hidden) App.refreshFromSupabase({ silent: true });
    }, 30000);

    if (CONFIG.SHEETS.enabled) setTimeout(() => Sheets.fullSync(), 1500);
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());
