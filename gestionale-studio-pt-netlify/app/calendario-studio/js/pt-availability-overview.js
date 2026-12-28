// Disponibilita PT: configurazione staff + ricerca disponibilita reale.
(function () {
  const NS = 'pt-availability-overview';
  const STAFF_NS = 'pt-staff-availability-setup';
  const AVAILABILITY_KEY = 'neacea_pt_declared_availability_v4';
  const WEEK_DAYS = [
    ['mon', 'Lunedi'],
    ['tue', 'Martedi'],
    ['wed', 'Mercoledi'],
    ['thu', 'Giovedi'],
    ['fri', 'Venerdi'],
    ['sat', 'Sabato']
  ];
  const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const HOURLY_SLOTS = Array.from({ length: 14 }, (_, i) => {
    const start = 7 + i;
    const end = start + 1;
    return [`${String(start).padStart(2, '0')}:00-${String(end).padStart(2, '0')}:00`, `${String(start).padStart(2, '0')}:00`];
  });
  const SEARCH_WINDOWS = [
    ['07:00-21:00', 'Tutta la giornata'],
    ...HOURLY_SLOTS.map(([value]) => [value, value])
  ];
  let staffEditorOpen = false;
  let staffEditorDirty = false;
  let hoursSummaryOpen = false;
  let hoursSummaryMonth = '';
  let hoursReportOpen = false;
  let hoursReportOperator = '';
  let hoursReportStatus = 'earned';
  let weeklyOptionsOpen = false;
  let periodSearchOpen = false;
  let lastSearchHtml = '';
  let lastSearchFilters = null;
  let availabilityCache = null;
  let availabilitySyncStarted = false;
  let availabilityVerified = false;
  let pendingAvailabilityChanges = {};
  let availabilitySaveInFlight = false;

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function parseDate(value) {
    const parts = String(value || '').slice(0, 10).split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function dateStr(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
  }

  function currentDateValue() {
    return (typeof Calendar !== 'undefined' && Calendar.getCurrentDateStr ? Calendar.getCurrentDateStr() : '') || dateStr(new Date());
  }

  function fmtDate(value) {
    const d = parseDate(value);
    return d ? d.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' }) : '-';
  }

  function timeToMin(value) {
    if (typeof Services !== 'undefined' && Services.timeToMin) return Services.timeToMin(value);
    const [h, m] = String(value || '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function minToTime(value) {
    if (typeof Services !== 'undefined' && Services.minToTime) return Services.minToTime(value);
    return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  }

  function splitRange(range) {
    const parts = String(range || '').split('-');
    if (parts.length !== 2) return null;
    const start = timeToMin(parts[0]);
    const end = timeToMin(parts[1]);
    return end > start ? { start, end } : null;
  }

  function overlapRange(a, b) {
    const start = Math.max(a.start, b.start);
    const end = Math.min(a.end, b.end);
    return end > start ? { start, end } : null;
  }

  function operatorLabel(operator) {
    if (!operator) return '-';
    return `${operator.nome || ''} ${operator.cognome || ''}`.trim() || operator.email || operator.id || '-';
  }

  function operatorKey(operator) {
    return String(operator.id || operator.email || operatorLabel(operator));
  }

  function activeOperators() {
    return State.getOperators().filter(op => op.active !== false);
  }

  function loadLocalAvailability() {
    try { return JSON.parse(localStorage.getItem(AVAILABILITY_KEY) || '{}') || {}; }
    catch { return {}; }
  }

  function saveLocalAvailability(data) {
    localStorage.setItem(AVAILABILITY_KEY, JSON.stringify(data));
  }

  function normalizedSlots(slots) {
    return [...new Set((slots || []).map(s => String(s).trim()).filter(Boolean))].sort();
  }

  function loadAvailability() {
    if (!availabilityCache) availabilityCache = loadLocalAvailability();
    return availabilityCache;
  }

  function saveAvailability(data) {
    availabilityCache = data || {};
    saveLocalAvailability(availabilityCache);
  }

  function syncAvailable() {
    return typeof SupabaseSync !== 'undefined' &&
      typeof SupabaseSync.pullOperatorAvailability === 'function' &&
      typeof SupabaseSync.pushOperatorAvailability === 'function';
  }

  async function pushAvailabilityToSupabase(data, statusEl = null) {
    if (!syncAvailable()) return { skipped: true };
    try {
      const res = await SupabaseSync.pushOperatorAvailability(data || {});
      if (res?.error) throw new Error(res.error);
      if (statusEl) statusEl.textContent = 'Disponibilita salvata anche su Supabase.';
      return { success: true };
    } catch (err) {
      console.warn('[PTAvailabilityOverview] Supabase availability sync failed', err);
      if (statusEl) statusEl.textContent = 'Disponibilita salvata in locale. Supabase non raggiungibile.';
      return { success: false, error: err };
    }
  }

  async function startAvailabilitySync() {
    if (availabilitySyncStarted) return;
    availabilitySyncStarted = true;
    availabilityCache = loadLocalAvailability();
    if (!syncAvailable()) return;
    try {
      const remote = await SupabaseSync.pullOperatorAvailability();
      if (remote?.error) throw new Error(remote.error);
      // Remote state is authoritative, including an empty table. Local cache is
      // only an offline UI fallback; opening the page must never upload it.
      if (!staffEditorDirty && !availabilitySaveInFlight && !Object.keys(pendingAvailabilityChanges).length) {
        saveAvailability(remote || {});
        availabilityVerified = true;
        renderStaffIfActive();
        renderAvailabilityIfActive();
      }
    } catch (err) {
      console.warn('[PTAvailabilityOverview] Supabase availability init failed; local fallback active', err);
    }
  }

  function selectOptions(items, selected = '') {
    return items.map(([value, label]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
  }

  function serviceOptions() {
    return Object.values(CONFIG.SERVICES)
      .filter(s => !s.isBlock)
      .map(s => `<option value="${esc(s.id)}">${esc(s.label)}</option>`)
      .join('');
  }

  function operatorOptions(includeAll) {
    const prefix = includeAll ? '<option value="all">Tutti i PT</option>' : '';
    return prefix + activeOperators().map(op =>
      `<option value="${esc(operatorKey(op))}">${esc(operatorLabel(op))}${op.email ? ' · ' + esc(op.email) : ''}</option>`
    ).join('');
  }

  function defaultRangeEnd() {
    return dateStr(addDays(parseDate(currentDateValue()) || new Date(), 6));
  }

  function currentMonthValue() {
    const d = parseDate(currentDateValue()) || new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function monthLabel(value) {
    const [year, month] = String(value || currentMonthValue()).split('-').map(Number);
    if (!year || !month) return '-';
    return new Date(year, month - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  }

  function serviceLabel(serviceId) {
    const svc = typeof Services !== 'undefined' && Services.getService ? Services.getService(serviceId) : null;
    return svc?.label || CONFIG.SERVICES?.[serviceId]?.label || serviceId || 'Servizio';
  }

  function appointmentMinutes(appointment) {
    const svc = typeof Services !== 'undefined' && Services.getService ? Services.getService(appointment.serviceId) : null;
    return Number(appointment.durationMin || svc?.durationMin || 60);
  }

  function appointmentOperatorKey(appointment) {
    const op = typeof Services !== 'undefined' && Services.getOperator ? Services.getOperator(appointment.operatorId) : null;
    if (op) return operatorKey(op);
    return String(appointment.operatorId || '');
  }

  function buildHoursSummary(monthValue) {
    const month = monthValue || currentMonthValue();
    const operators = activeOperators();
    const rows = new Map();
    operators.forEach(op => rows.set(operatorKey(op), { op, totalMin: 0, services: new Map() }));
    State.getAppointments()
      .filter(a =>
        a.status !== 'annullato' && !['pt11','pt12'].includes(a.serviceId) &&
        String(a.date || '').slice(0, 7) === month &&
        a.operatorId &&
        (typeof Services === 'undefined' || !Services.isAppointmentVisible || Services.isAppointmentVisible(a))
      )
      .forEach(a => {
        const opKey = appointmentOperatorKey(a);
        if (!rows.has(opKey)) {
          const op = typeof Services !== 'undefined' && Services.getOperator ? Services.getOperator(a.operatorId) : null;
          rows.set(opKey, { op: op || { id: a.operatorId }, totalMin: 0, services: new Map() });
        }
        const row = rows.get(opKey);
        const serviceId = a.serviceId || 'servizio';
        const minutes = appointmentMinutes(a);
        row.totalMin += minutes;
        const item = row.services.get(serviceId) || { serviceId, minutes: 0, count: 0 };
        item.minutes += minutes;
        item.count += 1;
        row.services.set(serviceId, item);
      });
    const pt = PTSessionModel.summary(State.getAppointments(), month);
    for (const total of pt.totals) {
      const op = Services.getOperator(total.operator) || {id:total.operator};
      const key = operatorKey(op);
      const row = rows.get(key) || {op,totalMin:0,services:new Map()};
      row.pt = total;
      row.totalMin += total.earnedMin;
      rows.set(key,row);
    }
    // Explain the history contribution without using client status to filter hours.
    const clients=new Map(State.getClients().map(c=>[c.id,c]));
    const excluded=new Set(pt.issues.flatMap(i=>i.appointments.map(a=>a.id)));
    for(const a of State.getAppointments()){
      if(a.status!=='fatto'||PTSessionModel.provisional(a)||excluded.has(a.id)||!['pt11','pt12'].includes(a.serviceId)||String(a.date).slice(0,7)!==month)continue;
      const archived=(a.clientIds||[]).some(id=>{
        const c=clients.get(id);
        return (!c||c.active===false||/ibern|sospes/i.test(c.statoAbbonamento||''))&&PTSessionModel.status(a,id)==='fatto';
      });
      if(!archived)continue;
      const row=rows.get(appointmentOperatorKey(a));if(row)row.archivedWorkedMin=(row.archivedWorkedMin||0)+appointmentMinutes(a);
    }
    for (const issue of pt.issues) for (const a of issue.appointments) {
      const op = Services.getOperator(a.operatorId) || {id:a.operatorId};
      const key = operatorKey(op), row = rows.get(key) || {op,totalMin:0,services:new Map()};
      (row.issues ||= []).push(`${a.date} ${a.startTime}: ${issue.reason}`); rows.set(key,row);
    }
    return [...rows.values()]
      .filter(row => row.totalMin > 0 || row.pt?.plannedMin > 0 || row.issues?.length)
      .sort((a, b) => operatorLabel(a.op).localeCompare(operatorLabel(b.op), 'it'));
  }

  function fmtHours(minutes) {
    const value = Math.round((Number(minutes || 0) / 60) * 10) / 10;
    return `${String(value).replace('.', ',')} h`;
  }

  function openHoursSummary() {
    hoursSummaryMonth = hoursSummaryMonth || currentMonthValue();
    hoursSummaryOpen = true;
    hoursReportOpen = false;
    renderStaffIfActive();
    document.querySelector('.pt-hours-close')?.focus();
  }

  function closeHoursSummary() {
    const restore=hoursSummaryOpen;
    hoursSummaryOpen = false;
    hoursReportOpen = false;
    renderStaffIfActive();
    if(restore)document.querySelector('[onclick*="openHoursSummary"]')?.focus();
  }

  function changeHoursSummaryMonth(value) {
    hoursSummaryMonth = value || currentMonthValue();
    renderStaffIfActive();
  }

  function openHoursReport(operator = '') {
    hoursSummaryMonth = hoursSummaryMonth || currentMonthValue();
    hoursSummaryOpen = true;
    hoursReportOpen = true;
    hoursReportOperator = operator;
    hoursReportStatus = 'earned';
    renderStaffIfActive();
  }

  function changeHoursReportFilter(field, value) {
    if (field === 'operator') hoursReportOperator = value;
    if (field === 'status') hoursReportStatus = value;
    renderStaffIfActive();
  }

  function renderHoursReport(month) {
    const report = PTHoursReport.build(State.getAppointments(), State.getClients(), month);
    const operators = new Map(activeOperators().map(op => [operatorKey(op), op]));
    for (const row of report.rows) if (!operators.has(row.operator)) operators.set(row.operator, Services.getOperator(row.operator) || { id: row.operator });
    const selected = hoursReportOperator || [...operators.keys()].find(id => report.rows.some(row => row.operator === id)) || '';
    const total = report.totals.find(t => t.operator === selected);
    const rows = report.rows.filter(row => row.operator === selected && (hoursReportStatus === 'all' ||
      hoursReportStatus === 'earned' && row.earnedMin > 0 ||
      hoursReportStatus === 'prenotato' && row.appointment.status === 'prenotato' ||
      hoursReportStatus === 'noshow' && row.participants.some(p => p.status === 'noshow') ||
      hoursReportStatus === 'annullato' && row.appointment.status === 'annullato'));
    const days = new Map();
    for (const row of rows) { const list = days.get(row.appointment.date) || []; list.push(row); days.set(row.appointment.date, list); }
    const money = cents => new Intl.NumberFormat('it-IT', {style:'currency',currency:'EUR'}).format(cents / 100);
    const body = [...days].map(([date, list]) => {
      const earned = list.reduce((n,r) => n+r.earnedMin,0), cents = list.reduce((n,r) => n+r.cents,0);
      return `<tr class="pt-report-day"><th colspan="5" scope="rowgroup">${esc(fmtDate(date))} · ${list.length} sedute mostrate</th><td>${esc(fmtHours(earned))}</td><td>${esc(money(cents))}</td></tr>` + list.map(row => {
        const a = row.appointment;
        return `<tr data-report-appointment="${esc(a.id)}">
          <td>${esc(String(a.startTime || '').slice(0,5))}–${esc(minToTime(timeToMin(a.startTime)+appointmentMinutes(a)))}</td>
          <td>${row.participants.map(p => `<div class="pt-report-person">${esc(p.name)}${p.archived ? '<small>Archiviato / sospeso</small>' : ''}</div>`).join('')}</td>
          <td>${row.participants.map(p => `<div class="pt-report-person" title="${esc(p.lesson.hint)}">${esc(p.lesson.label)}</div>`).join('')}</td>
          <td>${esc(serviceLabel(a.serviceId))}<small>${esc(appointmentMinutes(a))} min</small></td>
          <td>${esc(PTSessionModel.statusLabel(a,CONFIG.STATUS))}${row.provisional ? '<small>Orario provvisorio · esclusa</small>' : ''}${row.issue ? `<small class="pt-report-warning">${esc(row.issue)} · esclusa</small>` : ''}${a.serviceId === 'pt12' ? row.participants.map(p => `<small>${esc(p.name)}: ${p.status === 'fatto' ? 'presente' : p.status === 'noshow' ? 'assente, scalata' : esc(p.status)}</small>`).join('') : ''}</td>
          <td>${esc(fmtHours(row.earnedMin))}</td><td>${esc(money(row.cents))}</td>
        </tr>`;
      }).join('');
    }).join('');
    return `<div class="pt-report-filters">
      <label>PT<select aria-label="PT del resoconto" onchange="PTAvailabilityOverview.changeHoursReportFilter('operator',this.value)">${[...operators].map(([id,op]) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(operatorLabel(op))}</option>`).join('')}</select></label>
      <label>Sedute<select aria-label="Sedute del resoconto" onchange="PTAvailabilityOverview.changeHoursReportFilter('status',this.value)">${selectOptions([['earned','Remunerate'],['all','Tutte le sedute'],['prenotato','Prenotate'],['noshow','Con assenze'],['annullato','Annullate']],hoursReportStatus)}</select></label>
    </div>
    <div class="pt-report-totals"><strong>${esc(operatorLabel(operators.get(selected)))}</strong><span>Totale mese: <b>${esc(fmtHours(total?.earnedMin))}</b> remunerate · ${esc(money(total?.cents || 0))}</span><small>PT 1:1 ${esc(fmtHours(total?.pt11))} · PT 1:2 ${esc(fmtHours(total?.pt12))} · Ancora prenotate ${esc(fmtHours(total?.plannedMin))} · Effettivamente svolte ${esc(fmtHours(total?.workedMin))}</small><span>Compenso teorico a fine mese${report.rows.some(row => row.operator === selected && row.issue) ? ' parziale' : ''}: <b>${esc(money(total?.projectedCents || 0))}</b></span><small>Già maturato ${esc(money(total?.cents || 0))} + lezioni ancora prenotate ${esc(money(total?.plannedCents || 0))}. Da confermare a fine mese in base alle sedute svolte o scalate.</small></div>
    <p class="pt-help">Una riga per seduta: le coppie contano una sola volta. N. lezione: numero salvato nel pacchetto; # indica l’ordine delle lezioni registrate nel ciclo; — se non disponibile. I totali giornalieri riguardano le righe mostrate, il totale mese comprende tutte le sedute remunerate.</p>
    <div class="pt-table-wrap"><table class="pt-report-table"><caption>Resoconto giornaliero · ${esc(monthLabel(month))}</caption><thead><tr><th>Orario</th><th>Cliente</th><th>N. lezione</th><th>Servizio</th><th>Stato / presenza</th><th>Ore remunerate</th><th>Maturato</th></tr></thead><tbody>${body || '<tr><td colspan="7">Nessuna seduta per il filtro selezionato.</td></tr>'}</tbody></table></div>`;
  }

  function toggleStaffAvailability() {
    if (staffEditorOpen && staffEditorDirty && !confirm('Ci sono disponibilita non salvate. Chiudere senza salvare?')) return;
    staffEditorOpen = !staffEditorOpen;
    if (!staffEditorOpen) staffEditorDirty = false;
    renderStaffIfActive();
  }

  function markStaffAvailabilityDirty() {
    staffEditorDirty = true;
    const msg = document.getElementById('pt-staff-save-result');
    if (msg) msg.textContent = 'Modifiche non salvate.';
  }

  function shouldPauseAutoRefresh() {
    return staffEditorOpen || staffEditorDirty;
  }

  async function saveStaffAvailability() {
    if (availabilitySaveInFlight) return;
    const data = loadAvailability();
    document.querySelectorAll('[data-pt-staff-day]').forEach(dayWrap => {
      const opKey = dayWrap.getAttribute('data-operator-key');
      const day = dayWrap.getAttribute('data-day');
      if (!opKey || !day) return;
      const slots = normalizedSlots([...dayWrap.querySelectorAll('[data-pt-hour-slot]:checked')].map(input => input.value));
      const before = normalizedSlots(savedSlotsForDay(data[opKey]?.[day] || {}));
      if (JSON.stringify(slots) !== JSON.stringify(before)) {
        pendingAvailabilityChanges[opKey] = pendingAvailabilityChanges[opKey] || {};
        pendingAvailabilityChanges[opKey][day] = { slots };
      }
      data[opKey] = data[opKey] || {};
      data[opKey][day] = { slots };
    });
    saveAvailability(data);
    staffEditorOpen = true;
    staffEditorDirty = false;
    renderStaffIfActive();
    renderAvailabilityIfActive();
    const msg = document.getElementById('pt-staff-save-result');
    if (msg) msg.textContent = 'Disponibilita salvata.';
    if (!Object.keys(pendingAvailabilityChanges).length) {
      if (msg) msg.textContent = 'Nessuna modifica alla disponibilita.';
      return;
    }
    availabilitySaveInFlight = true;
    try {
      const result = await pushAvailabilityToSupabase(pendingAvailabilityChanges, msg);
      if (result.success) pendingAvailabilityChanges = {};
    } finally {
      availabilitySaveInFlight = false;
    }
  }

  function savedSlotsForDay(saved) {
    if (Array.isArray(saved?.slots)) return saved.slots;
    const ranges = [saved?.a, saved?.b].map(splitRange).filter(Boolean);
    const slots = new Set();
    ranges.forEach(range => {
      HOURLY_SLOTS.forEach(([value]) => {
        const slot = splitRange(value);
        if (slot && slot.start >= range.start && slot.end <= range.end) slots.add(value);
      });
    });
    return [...slots];
  }

  function renderHourSlots(opKey, day, saved) {
    const selected = new Set(savedSlotsForDay(saved));
    return `<div class="pt-hour-grid" data-pt-staff-day="1" data-operator-key="${esc(opKey)}" data-day="${esc(day)}">
      ${HOURLY_SLOTS.map(([value, label]) => `<label class="pt-hour-pill">
        <input type="checkbox" data-pt-hour-slot="1" value="${esc(value)}" ${selected.has(value) ? 'checked' : ''} onchange="PTAvailabilityOverview.markStaffAvailabilityDirty()">
        <span>${esc(label)}</span>
      </label>`).join('')}
    </div>`;
  }

  function renderStaffRows() {
    const data = loadAvailability();
    const operators = activeOperators();
    if (!operators.length) return '<tr><td colspan="7" class="pt-muted">Nessun PT/staff attivo trovato.</td></tr>';
    return operators.map(op => {
      const opKey = operatorKey(op);
      const days = WEEK_DAYS.map(([day, label]) => {
        const saved = data[opKey]?.[day] || { slots: [] };
        return `<td>
          <div class="pt-day-slot-title">${esc(label)}</div>
          ${renderHourSlots(opKey, day, saved)}
        </td>`;
      }).join('');
      return `<tr><th><strong>${esc(operatorLabel(op))}</strong><small>${esc(op.email || '')}</small></th>${days}</tr>`;
    }).join('');
  }

  function renderHoursSummaryDrawer() {
    if (!hoursSummaryOpen) return '';
    const month = hoursSummaryMonth || currentMonthValue();
    const rows = buildHoursSummary(month);
    const body = rows.length ? rows.map(row => {
      const services = [...row.services.values()].sort((a, b) => b.minutes - a.minutes).map(item => `
        <div class="pt-hours-service">
          <span>${esc(serviceLabel(item.serviceId))}</span>
          <strong>${esc(fmtHours(item.minutes))}</strong>
          <small>${esc(item.count)} appunt.</small>
        </div>`).join('');
      return `<div class="pt-hours-card">
        <div class="pt-hours-person">
          <strong>${esc(operatorLabel(row.op))}</strong>
          <span>${row.pt ? 'Ore di seduta remunerate: ' + esc(fmtHours(row.pt.earnedMin)) : 'Agenda: ' + esc(fmtHours(row.totalMin))}</span>
        </div>
        ${row.pt ? `<p>PT 1:1 maturato: <strong>${esc(fmtHours(row.pt.pt11))}</strong> · 10 €/h</p><p>PT 1:2 maturato: <strong>${esc(fmtHours(row.pt.pt12))}</strong> · 15 €/h per coppia</p><p>Compenso PT maturato${row.issues?.length ? ' parziale' : ''}: <strong>${esc(new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(row.pt.cents/100))}</strong></p><p>Ore PT ancora prenotate: ${esc(fmtHours(row.pt.plannedMin))} · Ore effettivamente svolte (senza duplicare sovrapposizioni): ${esc(fmtHours(row.pt.workedMin))}</p><p>Compenso teorico a fine mese${row.issues?.length ? ' parziale' : ''}: <strong>${esc(new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(row.pt.projectedCents/100))}</strong></p><p class="pt-help">Già maturato + ${esc(new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(row.pt.plannedCents/100))} di lezioni ancora prenotate. Da confermare a fine mese in base alle sedute svolte o scalate.</p>` : ''}
        ${row.pt?.absenceEarnedMin ? `<p class="pt-hours-history">Di cui <strong>${esc(fmtHours(row.pt.absenceEarnedMin))}</strong> per assenze scalate, riconosciute al PT senza registrarle come svolte.</p>` : ''}
        ${row.archivedWorkedMin?`<p class="pt-hours-history">Sono incluse <strong>${esc(fmtHours(row.archivedWorkedMin))}</strong> di sedute svolte con clienti archiviati o sospesi.</p>`:''}
        ${services}
        ${row.pt ? `<button class="pt-action pt-action-secondary" onclick="PTAvailabilityOverview.openHoursReport('${esc(operatorKey(row.op))}')">Vedi lezioni giorno per giorno</button>` : ''}
        ${row.issues?.length ? `<p role="alert"><strong>Conteggio incompleto: ${row.issues.length} sedute da correggere, escluse dai totali.</strong></p><ul>${row.issues.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      </div>`;
    }).join('') : '<div class="pt-search-empty">Nessuna ora trovata per questo mese.</div>';
    return `<div class="pt-hours-overlay" onclick="PTAvailabilityOverview.closeHoursSummary()">
      <aside role="dialog" aria-modal="true" aria-label="Riepilogo ore" class="pt-hours-drawer ${hoursReportOpen ? 'pt-hours-report-drawer' : ''}" onclick="event.stopPropagation()">
        <div class="pt-hours-header">
          <div>
            <h3>${hoursReportOpen ? 'Resoconto giornaliero PT' : 'Riepilogo ore'}</h3>
            <span>${esc(monthLabel(month))}</span>
          </div>
          <button class="pt-hours-close" onclick="PTAvailabilityOverview.closeHoursSummary()" aria-label="Chiudi">×</button>
        </div>
        <label class="pt-hours-month">Mese<input type="month" value="${esc(month)}" onchange="PTAvailabilityOverview.changeHoursSummaryMonth(this.value)"></label>
        <div class="pt-compensation-rules">
          <table aria-label="Tariffe compensi PT"><thead><tr><th>Tipo di seduta</th><th>Compenso</th></tr></thead><tbody>
            <tr><td>PT 1:1 · individuale</td><td>10 €/h</td></tr>
            <tr><td>PT 1:2 · coppia</td><td>15 €/h per coppia</td></tr>
          </tbody></table>
          <dl><div><dt>Maturato</dt><dd>Sedute svolte e assenze scalate.</dd></div><div><dt>Teorico a fine mese</dt><dd>Maturato + lezioni ancora prenotate.</dd></div></dl>
          <p>Il teorico va confermato a fine mese. Gli importi non indicano pagamenti già effettuati.</p>
          <details><summary>Altre regole di conteggio</summary><ul>
            <li>Il compenso spetta al PT assegnato alla seduta. La coppia viene conteggiata una sola volta.</li>
            <li>Annullate e assenze non scalate non maturano compenso.</li>
            <li>Le sedute individuali remunerate contano anche se contemporanee; le ore effettivamente svolte non duplicano le sovrapposizioni.</li>
            <li>Le sedute chiuse restano nel conteggio anche per clienti archiviati o ibernati.</li>
            <li>Gli altri servizi mantengono il riepilogo delle ore in agenda.</li>
          </ul></details>
        </div>
        <button class="btn-primary" onclick="PTAvailabilityOverview.closeHoursSummary();PTTrainerPayments.open('${esc(month)}')">Pagamenti PT: registra e consulta</button>${hoursReportOpen ? renderHoursReport(month) : `<div class="pt-hours-list">${body}</div>`}
      </aside>
    </div>`;
  }

  function renderStaffIfActive() {
    const panel = document.getElementById('view-operators');
    if (!panel || !panel.classList.contains('active')) return;
    panel.querySelectorAll(`.${STAFF_NS}`).forEach(el => el.remove());
    const wrap = document.createElement('div');
    wrap.className = STAFF_NS;
    wrap.innerHTML = `
        <div class="pt-panel pt-staff-setup">
          <div class="pt-panel-title">
            <h3>Disponibilita PT</h3>
          <div class="pt-title-actions">
            <button class="pt-action pt-action-secondary" onclick="PTAvailabilityOverview.openHoursSummary()">Riepilogo ore</button>
            <button class="pt-action pt-action-secondary" onclick="PTAvailabilityOverview.openHoursReport()">Resoconto giornaliero</button>
            <button class="pt-action" onclick="PTAvailabilityOverview.toggleStaffAvailability()">${staffEditorOpen ? 'Chiudi disponibilita' : 'Apri disponibilita'}</button>
          </div>
        </div>
        <div id="pt-staff-availability-editor" ${staffEditorOpen ? '' : 'hidden'}>
          <p class="pt-help">Imposta le singole ore che ogni PT ti comunica. La ricerca in Disponibilita usera questi slot insieme agli appuntamenti gia prenotati.</p>
          <div class="pt-table-wrap">
            <table class="pt-staff-table">
              <thead><tr><th>PT</th>${WEEK_DAYS.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
              <tbody>${renderStaffRows()}</tbody>
            </table>
          </div>
          <div class="pt-staff-actions"><button class="pt-action" onclick="PTAvailabilityOverview.saveStaffAvailability()">Salva disponibilita</button><span id="pt-staff-save-result"></span></div>
        </div>
      </div>
      ${renderHoursSummaryDrawer()}`;
    panel.appendChild(wrap);
  }

  function declaredRangesFor(opKey, dayKey) {
    const saved = loadAvailability()[opKey]?.[dayKey] || {};
    const seen = new Set();
    return savedSlotsForDay(saved).map(splitRange).filter(range => {
      if (!range) return false;
      const key = `${range.start}-${range.end}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function hasRoleForService(operator, serviceId) {
    const svc = typeof Services !== 'undefined' && Services.getService ? Services.getService(serviceId) : null;
    if (!svc || !svc.roles || !svc.roles.length) return true;
    const roles = operator.roles || operator.role || [];
    const list = Array.isArray(roles) ? roles : [roles];
    return svc.roles.some(role => list.includes(role));
  }

  function isAvailableByCalendar(operator, serviceId, date, start, duration, buffer) {
    if (typeof Services !== 'undefined' && Services.getAvailableOperatorsForSlot) {
      const status = Services.getAvailableOperatorsForSlot(serviceId, date, minToTime(start), duration, buffer, null)
        .find(item => String(item.id) === String(operator.id));
      return !!status && status.hasRole !== false && status.available;
    }
    const end = start + duration + buffer;
    return !State.getAppointments().some(a => {
      if (a.status === 'annullato' || a.date !== date || String(a.operatorId) !== String(operator.id)) return false;
      if (typeof Services !== 'undefined' && Services.isAppointmentVisible && !Services.isAppointmentVisible(a)) return false;
      const svc = typeof Services !== 'undefined' && Services.getService ? Services.getService(a.serviceId) : null;
      const aStart = timeToMin(a.startTime);
      const aEnd = aStart + Number(a.durationMin || svc?.durationMin || 60);
      return start < aEnd && end > aStart;
    });
  }

  function runAvailabilitySearch() {
    const serviceId = document.getElementById('pt-search-service')?.value || 'pt11';
    const operatorChoice = document.getElementById('pt-search-operator')?.value || 'all';
    const fromValue = document.getElementById('pt-search-from')?.value || currentDateValue();
    const toValue = document.getElementById('pt-search-to')?.value || defaultRangeEnd();
    const windowValue = document.getElementById('pt-search-window')?.value || '07:00-21:00';
    const fromDate = parseDate(fromValue) || parseDate(currentDateValue()) || new Date();
    const toDate = parseDate(toValue) || addDays(fromDate, 6);
    const windowRange = splitRange(windowValue);
    const service = typeof Services !== 'undefined' && Services.getService ? Services.getService(serviceId) : null;
    const duration = Number(service?.durationMin || 60);
    const buffer = Number(service?.bufferMin ?? CONFIG.defaultBufferMin ?? 10);
    const periodDays = Math.floor((toDate - fromDate) / 86400000) + 1;
    const operators = activeOperators().filter(op => operatorChoice === 'all' || operatorKey(op) === operatorChoice);
    const results = [];
    const seenResults = new Set();
    lastSearchFilters = { serviceId, operatorChoice, fromValue, toValue, windowValue };
    if (periodDays <= 0) {
      lastSearchHtml = '<div class="pt-search-empty">La data finale deve essere uguale o successiva alla data iniziale.</div>';
      renderAvailabilityIfActive();
      return;
    }
    if (!windowRange) {
      lastSearchHtml = '<div class="pt-search-empty">Fascia oraria non valida.</div>';
      renderAvailabilityIfActive();
      return;
    }

    operators.forEach(op => {
      if (!hasRoleForService(op, serviceId)) return;
      const opKey = operatorKey(op);
      for (let i = 0; i < periodDays; i++) {
        const day = addDays(fromDate, i);
        const dayKey = DAY_KEYS[day.getDay()];
        const dayDate = dateStr(day);
        if (dayKey === 'sun') continue;
        declaredRangesFor(opKey, dayKey).forEach(range => {
          const overlap = overlapRange(range, windowRange);
          if (!overlap) return;
          for (let start = overlap.start; start + duration <= overlap.end; start += 30) {
            const resultKey = `${opKey}|${dayDate}|${start}`;
            if (seenResults.has(resultKey)) continue;
            if (isAvailableByCalendar(op, serviceId, dayDate, start, duration, buffer)) {
              seenResults.add(resultKey);
              results.push({ op, date: dayDate, start, end: start + duration });
              break;
            }
          }
        });
      }
    });

    lastSearchHtml = renderSearchResults(results.slice(0, 40));
    renderAvailabilityIfActive();
  }

  function renderSearchResults(results) {
    if (!results.length) return '<div class="pt-search-empty">Nessuna disponibilita trovata con questi filtri.</div>';
    return `<div class="pt-search-results">${results.map(item => `<div class="pt-search-result"><strong>${esc(operatorLabel(item.op))}</strong><span>${esc(fmtDate(item.date))} · ${esc(minToTime(item.start))}-${esc(minToTime(item.end))}</span></div>`).join('')}</div>`;
  }

  let weeklySearch = null;

  function evaluateRequest(row, clientId, serviceId) {
    const day = parseDate(row.date);
    const duration = Number(row.duration);
    if (!day || dateStr(day) !== row.date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time) || !Number.isInteger(duration) || duration < 15 || duration > 240 || duration % 15) {
      return { error: 'Scegli una data, un orario e una durata valida.', operators: [] };
    }
    const start = timeToMin(row.time), end = start + duration;
    if (end > 1440) return { error: 'La seduta deve terminare nello stesso giorno.', operators: [] };
    const service = Services.getService(serviceId);
    if (!service || service.isBlock) return { error: 'Scegli un servizio.', operators: [] };
    const appointments = State.getAppointments().filter(a => a.status !== 'annullato' && a.date === row.date);
    const intersects = a => start < timeToMin(a.startTime) + appointmentMinutes(a) && end > timeToMin(a.startTime);
    if (clientId && appointments.some(a => a.clientIds?.includes(clientId) && intersects(a))) {
      return { error: 'Il cliente ha già una seduta in questo orario.', operators: [] };
    }
    const roomFull = service.room && Services.getRoomLoadAt && Services.getRoomLoadAt(row.date, row.time, duration, service.room) + (service.roomLoad || 1) > Services.getRoomMax(service.room);
    const operators = activeOperators().filter(op => hasRoleForService(op, serviceId)).map(op => {
      const ranges = declaredRangesFor(operatorKey(op), DAY_KEYS[day.getDay()]).sort((a, b) => a.start - b.start);
      let covered = start;
      for (const range of ranges) if (range.start <= covered && range.end > covered) covered = range.end;
      const reason = covered < end ? 'Fuori disponibilità dichiarata'
        : appointments.some(a => String(a.operatorId) === String(op.id) && intersects(a)) ? 'Occupato'
        : roomFull ? 'Sala piena' : '';
      return { op, available: !reason, reason };
    });
    return { operators, capacity:typeof roomFull==='boolean'?(roomFull?'Sala piena':'Capienza sufficiente'):'Capienza non verificata' };
  }

  function weeklyState() {
    return weeklySearch ||= { clientId: '', serviceId: 'pt11', time: '10:00', from: dateStr(new Date()), duration: 60,
      days: Object.fromEntries(WEEK_DAYS.map(([key]) => [key, { selected: false, time: '10:00' }])) };
  }

  function evaluateWeeklyRequest(dayKey, time, from, duration, clientId, serviceId) {
    const first = parseDate(from);
    if (!first || dateStr(first) !== from || !DAY_KEYS.includes(dayKey)) return { error: 'Controlla la data di inizio.', dates: [], operators: [] };
    const offset = (DAY_KEYS.indexOf(dayKey) - first.getDay() + 7) % 7;
    const dates = Array.from({ length: 4 }, (_, index) => dateStr(addDays(first, offset + index * 7)));
    const checks = dates.map(date => evaluateRequest({ date, time, duration }, clientId, serviceId));
    const invalid = checks.find(check => check.error && !check.error.includes('già una seduta'));
    if (invalid) return { error: invalid.error, dates, operators: [] };
    const operators = activeOperators().filter(op => hasRoleForService(op, serviceId)).map(op => {
      const occurrences = checks.map((check, index) => {
        const item = check.operators.find(item => item.op.id === op.id);
        return { date: dates[index], capacity:check.capacity, available: !!item?.available, reason: check.error || item?.reason || 'Non disponibile' };
      });
      return { op, occurrences, free: occurrences.filter(item => item.available).length };
    });
    return { dates, operators };
  }

  function renderWeeklyResults() {
    const state = weeklyState();
    const selected = WEEK_DAYS.filter(([key]) => state.days[key].selected);
    if (!selected.length) return '<p class="pt-search-empty">Seleziona i giorni richiesti dal cliente. I PT disponibili compariranno qui.</p>';
    const results = selected.map(([key, label]) => ({ key, label, ...evaluateWeeklyRequest(key, state.days[key].time, state.from, state.duration, state.clientId, state.serviceId) }));
    const common = activeOperators().filter(op => results.every(result => result.operators.some(item => item.op.id === op.id && item.free === 4)));
    return `<p class="pt-weekly-summary">${common.length ? `Disponibili per tutti i giorni scelti, nelle 4 settimane: <strong>${common.map(op => esc(operatorLabel(op))).join(', ')}</strong>.` : 'Nessun PT è libero per tutti i giorni nelle 4 settimane. Qui sotto puoi confrontare PT diversi per ciascun giorno.'}</p>` + results.map(result => `<section class="pt-request-result"><h4>${esc(result.label)} alle ${esc(state.days[result.key].time)}</h4>
      ${result.error ? `<p>${esc(result.error)}</p>` : result.operators.length ? [...result.operators].sort((a,b) => b.free-a.free).map(({op,free,occurrences}) => `<div class="pt-request-person ${free === 4 ? 'is-available' : ''}"><span><strong>${esc(operatorLabel(op))}</strong><small>${free === 4 ? 'Disponibile · 4 settimane su 4' : free ? `Disponibile ${free} settimane su 4` : 'Non disponibile in questo orario'}</small>
        <details><summary>Vedi le 4 settimane</summary>${occurrences.map(item => `<div class="slot-proof"><b>${esc(fmtDate(item.date))}</b><span>${esc(item.capacity||'Sala non verificata')}</span><span>PT · ${item.available?'disponibile':esc(item.reason)}</span></div>`).join('')}</details></span></div>`).join('') : '<p>Nessun PT con il ruolo richiesto.</p>'}</section>`).join('');
  }

  function updateWeeklySearch() {
    const state = weeklyState();
    const serviceId = document.getElementById('pt-weekly-service').value;
    const duration = document.getElementById('pt-weekly-duration');
    if (serviceId !== state.serviceId) {
      duration.innerHTML = exactDurationOptions(serviceId).map(value => `<option value="${value}">${value} min</option>`).join('');
      duration.value = Services.getService(serviceId)?.durationMin || 60;
    }
    state.serviceId = serviceId;
    state.duration = Number(duration.value);
    state.clientId = document.getElementById('pt-weekly-client').value;
    state.from = document.getElementById('pt-weekly-from').value;
    state.time = document.getElementById('pt-weekly-time').value;
    document.querySelectorAll('[data-weekly-day]').forEach(el => {
      const selected = el.querySelector('input[type=checkbox]').checked;
      const time = el.querySelector('input[type=time]');
      state.days[el.dataset.weeklyDay] = { selected, time: time.value };
      time.disabled = !selected;
      el.classList.toggle('is-selected', selected);
    });
    document.getElementById('pt-weekly-results').innerHTML = renderWeeklyResults();
  }

  function applyWeeklyTime() {
    const value = document.getElementById('pt-weekly-time').value;
    // Set all days, including unselected days, so the next selection uses this time too.
    document.querySelectorAll('[data-weekly-day] input[type=time]').forEach(input => { input.value = value; });
    updateWeeklySearch();
  }

  function exactDurationOptions(serviceId) {
    const service = Services.getService(serviceId);
    return window.CalendarFlex?.enabled ? window.CalendarFlex.durations : (service?.durationOptions || [service?.durationMin || 60]);
  }

  function renderWeeklySearch() {
    const state = weeklyState();
    return `<div class="pt-panel pt-search-panel">
      <div class="pt-panel-title"><h3>Quali giorni e orari chiede il cliente?</h3></div>
      <p class="pt-help">Seleziona i giorni della settimana e scegli l’orario di ciascuno. Puoi cercare anche prima di creare la scheda cliente.</p>
      <div class="pt-exact-settings">
        <label>Servizio<select id="pt-weekly-service" onchange="PTAvailabilityOverview.updateWeeklySearch()">${serviceOptions().replace(`value="${esc(state.serviceId)}"`, `value="${esc(state.serviceId)}" selected`)}</select></label>
        <label>Durata<select id="pt-weekly-duration" onchange="PTAvailabilityOverview.updateWeeklySearch()">${exactDurationOptions(state.serviceId).map(value => `<option value="${value}" ${value === state.duration ? 'selected' : ''}>${value} min</option>`).join('')}</select></label>
      </div>
      <div class="pt-common-time"><label>Stesso orario per tutti<input id="pt-weekly-time" type="time" value="${esc(state.time)}" oninput="PTAvailabilityOverview.applyWeeklyTime()"></label><span>Puoi cambiare l’orario anche su un singolo giorno.</span></div>
      <div class="pt-weekday-choices">${WEEK_DAYS.map(([key,label]) => `<div class="pt-weekday-choice ${state.days[key].selected ? 'is-selected' : ''}" data-weekly-day="${key}"><label class="pt-weekday-toggle"><input type="checkbox" ${state.days[key].selected ? 'checked' : ''} onchange="PTAvailabilityOverview.updateWeeklySearch()">${esc(label)}</label><label>Orario ${esc(label)}<input type="time" value="${esc(state.days[key].time)}" ${state.days[key].selected ? '' : 'disabled'} oninput="PTAvailabilityOverview.updateWeeklySearch()"></label></div>`).join('')}</div>
      <details class="pt-weekly-options" ${weeklyOptionsOpen ? 'open' : ''}><summary>Inizio del percorso e cliente già registrato (facoltativi)</summary><div class="pt-exact-settings">
        <label>Controlla a partire dal<input type="date" id="pt-weekly-from" value="${esc(state.from)}" onchange="PTAvailabilityOverview.updateWeeklySearch()"></label>
        <label>Cliente già registrato<select id="pt-weekly-client" onchange="PTAvailabilityOverview.updateWeeklySearch()"><option value="">Primo colloquio / nessun cliente selezionato</option>${State.getClients().filter(c=>c.active!==false).map(c=>`<option value="${esc(c.id)}" ${state.clientId===c.id?'selected':''}>${esc(`${c.nome||''} ${c.cognome||''}`.trim())}</option>`).join('')}</select></label>
      </div></details>
      <p class="pt-help">Verifica delle prossime 4 ricorrenze di ogni giorno, dalla data di inizio: disponibilità dichiarate, appuntamenti e sala. La ricerca non prenota le sedute.</p>
      ${availabilityVerified ? '' : '<p class="pt-help" role="status">Disponibilità dichiarate dalla cache locale: aggiornamento dal server non ancora verificato.</p>'}
      <div id="pt-weekly-results" class="pt-exact-results" aria-live="polite">${renderWeeklyResults()}</div>
    </div>`;
  }

  function renderSearchBox() {
    const filters = lastSearchFilters || {
      serviceId: 'pt11',
      operatorChoice: 'all',
      fromValue: currentDateValue(),
      toValue: defaultRangeEnd(),
      windowValue: '07:00-21:00'
    };
    return `<div class="pt-panel pt-search-panel">
      <div class="pt-panel-title"><h3>Cerca disponibilita reale</h3><span>servizio, PT, periodo e fascia</span></div>
      <div class="pt-search-controls">
        <label>Servizio<select id="pt-search-service">${serviceOptions().replace(`value="${esc(filters.serviceId)}"`, `value="${esc(filters.serviceId)}" selected`)}</select></label>
        <label>PT<select id="pt-search-operator">${operatorOptions(true).replace(`value="${esc(filters.operatorChoice)}"`, `value="${esc(filters.operatorChoice)}" selected`)}</select></label>
        <label>Dal<input type="date" id="pt-search-from" value="${esc(filters.fromValue)}"></label>
        <label>Al<input type="date" id="pt-search-to" value="${esc(filters.toValue)}"></label>
        <label>Fascia oraria<select id="pt-search-window">${selectOptions(SEARCH_WINDOWS, filters.windowValue)}</select></label>
        <button class="pt-action" onclick="PTAvailabilityOverview.runAvailabilitySearch()">Cerca</button>
      </div>
      <div class="pt-search-output">${lastSearchHtml || '<div class="pt-search-empty">Imposta i filtri e cerca per vedere chi e quando e disponibile.</div>'}</div>
    </div>`;
  }

  function operatorForClient(client, operators) {
    const raw = client.ptAssegnato || client.pt_assegnato || client.operatorId || client.operator_id || '';
    if (!raw) return null;
    const normalized = String(raw).toLowerCase();
    return operators.find(op => String(op.id || '').toLowerCase() === normalized || String(op.email || '').toLowerCase() === normalized || operatorLabel(op).toLowerCase() === normalized) || null;
  }

  function packageTypes(client) {
    if (Array.isArray(client.packageTypes)) return client.packageTypes;
    if (Array.isArray(client.package_types)) return client.package_types;
    if (client.packageType) return [client.packageType];
    return [];
  }

  function packageStart(client) {
    return client.packageStart || client.package_start || client.dataInizio || client.data_inizio || '';
  }

  function frequencyPerWeek(value) {
    const raw = String(value || '').toLowerCase();
    const n = parseInt((raw.match(/\d+/) || ['0'])[0], 10);
    if (n > 0) return n;
    if (raw.includes('bisettimanale')) return 0.5;
    if (raw.includes('mensile')) return 0.25;
    return 1;
  }

  function packageEnd(client, metrics) {
    const explicit = client.packageEnd || client.package_end || client.dataFine || client.data_fine || '';
    if (explicit) return explicit;
    if (metrics?.projectedEnd) return metrics.projectedEnd;
    const start = parseDate(metrics?.cycleStart || packageStart(client));
    const total = Number(metrics?.total ?? client.sessionsTotal ?? client.sessions_total ?? 0);
    if (!start || !total) return '';
    return dateStr(addDays(start, Math.max(1, Math.ceil(total / frequencyPerWeek(client.packageFrequency || client.package_frequency))) * 7));
  }

  function metricsFor(client) {
    if (typeof Clients !== 'undefined' && Clients.getPackageMetrics) return Clients.getPackageMetrics(client);
    if (typeof Services !== 'undefined' && Services.getClientSessionMetrics) return Services.getClientSessionMetrics(client);
    return { total: Number(client.sessionsTotal || 0), remaining: Number(client.sessionsRemaining || 0), completed: 0, scheduled: 0, toSchedule: 0 };
  }

  function renewalStatus(client, metrics, end) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endDate = parseDate(end);
    const remaining = Number(metrics.remaining ?? 0);
    const total = Number(metrics.total ?? client.sessionsTotal ?? 0);
    if ((total > 0 && remaining <= 0) || (endDate && endDate < today)) return { key: 'danger', label: 'Da contattare' };
    if ((total > 0 && remaining <= 2) || (endDate && ((endDate - today) / 86400000) <= 14)) return { key: 'warn', label: 'Scade presto' };
    return { key: 'ok', label: 'In corso' };
  }

  function renderPackageRows() {
    const operators = activeOperators();
    const clients = State.getClients().filter(c => c.active !== false && packageTypes(c).length);
    if (!clients.length) return '<tr role="row"><td role="cell" colspan="8" class="pt-muted">Nessun pacchetto PT attivo trovato.</td></tr>';
    return clients.map(client => {
      const op = operatorForClient(client, operators);
      const metrics = metricsFor(client);
      const start = metrics.cycleStart || packageStart(client);
      const end = packageEnd(client, metrics);
      const status = renewalStatus(client, metrics, end);
      const total = Number(metrics.total ?? client.sessionsTotal ?? 0) || '-';
      const completed = Number(metrics.completed ?? 0);
      const remaining = metrics.remaining ?? client.sessionsRemaining ?? '-';
      const toSchedule = Number(metrics.toSchedule ?? 0);
      const name = `${client.nome || ''} ${client.cognome || ''}`.trim() || client.id;
      return `<tr role="row"><td role="cell"><strong>${esc(name)}</strong><small>${esc(client.email || '')}</small></td><td role="cell" data-label="PT">${esc(operatorLabel(op))}<small>${esc(op?.email || client.ptAssegnato || '-')}</small></td><td role="cell" data-label="Inizio">${esc(fmtDate(start))}</td><td role="cell" data-label="Fine stimata">${esc(fmtDate(end))}</td><td role="cell" data-label="Pacchetto">${esc(packageTypes(client).join(', ') || '-')}</td><td role="cell" data-label="Sedute">${esc(completed)}/${esc(total)} fatte nel ciclo<br><small>${esc(remaining)} residue · ${esc(toSchedule)} da pianificare · ${esc(metrics.lifetimeCompleted ?? completed)} complessive</small></td><td role="cell" data-label="Stato"><span class="pt-status ${status.key}">${status.label}</span></td><td role="cell" data-label="Follow-up">${status.key === 'danger' ? '<span class="pt-status danger">Cliente da contattare</span>' : '<span class="pt-status read">Monitorare</span>'}</td></tr>`;
    }).join('');
  }

  function renderBusyColumns() {
    const base = parseDate(currentDateValue()) || new Date();
    const offset = base.getDay() === 0 ? 6 : base.getDay() - 1;
    const monday = addDays(base, -offset);
    const days = Array.from({ length: 6 }, (_, i) => addDays(monday, i));
    const appointments = State.getAppointments().filter(a =>
      a.status !== 'annullato' &&
      (typeof Services === 'undefined' || !Services.isAppointmentVisible || Services.isAppointmentVisible(a))
    );
    return days.map(day => {
      const ds = dateStr(day);
      const items = appointments.filter(a => a.date === ds).sort((a, b) => String(a.startTime).localeCompare(String(b.startTime))).map(a => {
        const op = Services.getOperator(a.operatorId);
        const svc = Services.getService(a.serviceId);
        const clients = (Services.getActiveClientIds ? Services.getActiveClientIds(a) : (a.clientIds || []))
          .map(Services.clientFullName).join(', ') || 'Blocco agenda';
        const end = minToTime(timeToMin(a.startTime) + Number(a.durationMin || svc?.durationMin || 60));
        return `<div class="pt-event" style="border-left-color:${esc(svc?.color || '#1f6848')}"><strong>${esc(String(a.startTime || '').slice(0, 5))}-${esc(end)}</strong><span>${esc(operatorLabel(op))}</span><em>${esc(clients)}</em></div>`;
      }).join('') || '<div class="pt-empty">Nessun impegno</div>';
      return `<div class="pt-day"><h4>${day.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: '2-digit' })}</h4>${items}</div>`;
    }).join('');
  }

  function renderAvailabilityIfActive() {
    const panel = document.getElementById('view-availability');
    if (!panel || !panel.classList.contains('active')) return;
    const previous = panel.querySelector(`.${NS}`);
    if (previous?.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
    if (previous) {
      weeklyOptionsOpen = previous.querySelector('.pt-weekly-options')?.open || false;
      periodSearchOpen = previous.querySelector('.pt-period-search')?.open || false;
    }
    panel.querySelectorAll(`.${NS}`).forEach(el => el.remove());
    const wrap = document.createElement('div');
    wrap.className = NS;
    wrap.innerHTML = `${renderWeeklySearch()}<details class="pt-period-search" ${periodSearchOpen ? 'open' : ''}><summary>Ricerca libera per periodo e fascia oraria</summary>${renderSearchBox()}</details>
      <div class="pt-panel"><div class="pt-panel-title"><h3>Pacchetti e rinnovi</h3><span>quadro clienti</span></div><div class="pt-table-wrap"><table class="pt-package-table calendar-responsive-table" role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader">Cliente</th><th role="columnheader">PT</th><th role="columnheader">Inizio</th><th role="columnheader">Fine stimata</th><th role="columnheader">Pacchetto</th><th role="columnheader">Sedute</th><th role="columnheader">Stato</th><th role="columnheader">Follow-up</th></tr></thead><tbody role="rowgroup">${renderPackageRows()}</tbody></table></div></div>
      <div class="pt-panel"><div class="pt-panel-title"><h3>Orari impegnati della settimana</h3><span>appuntamenti reali</span></div><div class="pt-week-grid">${renderBusyColumns()}</div></div>`;
    panel.appendChild(wrap);
    wrap.querySelector('.pt-weekly-options')?.addEventListener('toggle', event => { weeklyOptionsOpen = event.target.open; });
    wrap.querySelector('.pt-period-search')?.addEventListener('toggle', event => { periodSearchOpen = event.target.open; });
  }

  function enhanceActiveView() {
    renderAvailabilityIfActive();
    renderStaffIfActive();
  }

  let enhanceTimer;
  function scheduleEnhance() {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(enhanceActiveView, 0);
  }

  function hookCalendar() {
    if (typeof Calendar === 'undefined' || Calendar.__ptAvailabilityHookedV4) return;
    const originalRender = Calendar.render;
    const originalSwitch = Calendar.switchView;
    Calendar.render = function () {
      const out = originalRender.apply(Calendar, arguments);
      enhanceActiveView();
      return out;
    };
    Calendar.switchView = function () {
      const out = originalSwitch.apply(Calendar, arguments);
      enhanceActiveView();
      return out;
    };
    Calendar.__ptAvailabilityHookedV4 = true;
  }

  window.PTAvailabilityOverview = { evaluateRequest, evaluateWeeklyRequest, updateWeeklySearch, applyWeeklyTime, getDeclaredSlots: (operatorId, dayKey) => savedSlotsForDay(loadAvailability()[operatorId]?.[dayKey] || {}), toggleStaffAvailability, markStaffAvailabilityDirty, shouldPauseAutoRefresh, saveStaffAvailability, runAvailabilitySearch, openHoursSummary, closeHoursSummary, changeHoursSummaryMonth, openHoursReport, changeHoursReportFilter };

  document.addEventListener('DOMContentLoaded', () => {
    hookCalendar();
    startAvailabilitySync();
    scheduleEnhance();
  });
})();
