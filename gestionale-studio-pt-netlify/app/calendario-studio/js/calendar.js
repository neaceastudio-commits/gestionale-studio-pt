// Data e ora civile italiana del Calendario, senza conversioni nel fuso del dispositivo.
function testoSpostamento(prima, dopo, fallback = '') {
  function leggi(s) {
    const d = s?.date, t = s?.startTime ?? s?.start_time ?? s?.time;
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
    return { day:valid ? d.split('-').reverse().join('/') : '',
      time:typeof t==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(t) ? t.slice(0,5) : '' };
  }
  const a=leggi(prima), b=leggi(dopo);
  if (fallback && !(a.day && b.day && a.day!==b.day || a.time && b.time && a.time!==b.time)) return fallback;
  const label = v => [a.day && a.day===b.day ? '' : v.day, v.time || 'orario non disponibile'].filter(Boolean).join(' ');
  return 'Prima '+label(a)+' → Ora '+label(b);
}

// =============================================
// NEACEA — calendar.js
// Viste: Dashboard, Giorno, Settimana, Sala
// =============================================

const Calendar = (() => {

  let currentDate = new Date();
  let currentView = 'dashboard';
  let availabilityServiceId = 'pt11';
  let dashboardDate = '';
  let studioAgenda = null;
  let fixedSchedule = null;
  const agendaViews = new Set(['dashboard', 'day', 'week', 'room']);
  const fixedScheduleViews = new Set(['dashboard', 'day', 'week']);

  function fmt(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }

  function todayStr() { return fmt(new Date()); }

  function forcedOverlapBadge(appt, compact = false) {
    if (!Services.hasForcedPt11Overlap(appt)) return '';
    return `<span class="forced-overlap-badge${compact ? ' is-compact' : ''}" title="Doppio PT 1:1 autorizzato e tracciato">⚠ ${compact ? '2x PT' : 'Doppio PT'}</span>`;
  }

  // Display only. The package ledger must still count sessions after activation.
  function calendarRenewalLabel(appt) {return App._agendaCycle(appt);}

  function renewalBadge(appt, allowEdit = true) {
    const label = calendarRenewalLabel(appt);
    if (!label) return '';
    const edit = allowEdit && App.canEditAppointment(appt)
      ? `<button type="button" class="btn-icon-sm" title="Modifica questa seduta" aria-label="Modifica seduta del rinnovo" onclick="event.stopPropagation();App._renderAppointmentModal('${appt.id}','${appt.date}')">✎</button>`
      : '';
    return `<span class="status-pill" style="${/da confermare/i.test(label)?'background:#fff0c4;color:#684300':'background:#d9f5ee;color:#06463c'}">${label}</span>${edit}`;
  }

  function italianDate(d) {
    return new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  }

  function weekDays(date) {
    const day = date.getDay() === 0 ? 6 : date.getDay() - 1; // monday=0
    const monday = new Date(date);
    monday.setDate(date.getDate() - day);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return d;
    });
  }

  function switchView(view, dateStr = null) {
    if (typeof App !== 'undefined' && App.isSummaryCalendar?.() &&
        !['dashboard', 'clients', 'messaggi'].includes(view)) {
      return App.withCalendarHistory(() => switchView(view, dateStr));
    }
    const viewChanged = currentView !== view;
    currentView = view;
    if (dateStr) currentDate = parseDate(dateStr);
    document.querySelectorAll('.view-panel').forEach(p => p.classList.remove('active'));
    const panel = document.getElementById(`view-${view}`);
    if (panel) panel.classList.add('active');

    document.querySelectorAll('.topbar-tab').forEach(l => {
      const active = l.dataset.view === view;
      l.classList.toggle('active', active);
      if (active) l.setAttribute('aria-current', 'page');
      else l.removeAttribute('aria-current');
    });

    render();
    if (viewChanged) window.scrollTo({ top: 0 });
  }

  function render() {
    switch (currentView) {
      case 'dashboard': renderDashboard(); break;
      case 'day': renderDay(); break;
      case 'week': renderWeek(); break;
      case 'room': renderRoom(); break;
      case 'availability': renderAvailability(); break;
      case 'operators': Operators.render(); break;
      case 'clients': Clients.render(); break;
      case 'situation': ClientJourney.render(); break;
    }
  }

  // ─────────────────────────────────────────────────────
  // DASHBOARD
  // ─────────────────────────────────────────────────────

  function loadStudioAgenda(agenda) {
    if (agenda.pending) return agenda.pending;
    agenda.pending = (async () => {
      const { firstDay, lastDay } = agenda;
      const result = await window.CalendarAudit?.call?.('studio_agenda', { firstDay, lastDay });
      const rows = Array.isArray(result?.appointments) ? result.appointments : null;
      const changed = !agenda.loaded || JSON.stringify(rows) !== JSON.stringify(agenda.rows);
      agenda.rows = rows;
      agenda.loaded = true;
      agenda.pending = null;
      if (changed && studioAgenda === agenda && agendaViews.has(currentView)) render();
    })();
    return agenda.pending;
  }

  function agendaForRange(firstDay, lastDay = firstDay) {
    const operatorId = typeof App !== 'undefined' && App.portalOperatorId?.();
    if (!operatorId) return null;
    if (studioAgenda?.operatorId !== operatorId || studioAgenda.firstDay !== firstDay || studioAgenda.lastDay !== lastDay) {
      studioAgenda = { operatorId, firstDay, lastDay, rows: null, loaded: false, pending: null };
      void loadStudioAgenda(studioAgenda);
    }
    return studioAgenda;
  }

  function refreshStudioAgenda() {
    void refreshFixedSchedule();
    if (studioAgenda && agendaViews.has(currentView) && studioAgenda.operatorId === App.portalOperatorId?.()) {
      return loadStudioAgenda(studioAgenda);
    }
  }

  function loadFixedSchedule(range) {
    if (range.pending) return range.pending;
    const { firstDay, lastDay } = range;
    range.pending = window.CalendarAudit.call('fixed_schedule_variations', { firstDay, lastDay }).then(result => {
      const rows = Array.isArray(result?.variations) ? result.variations : null;
      const changed = !range.loaded || JSON.stringify(rows) !== JSON.stringify(range.rows);
      range.rows = rows;
      range.loaded = true;
      range.pending = null;
      if (changed && fixedSchedule === range && fixedScheduleViews.has(currentView)) render();
    });
    return range.pending;
  }

  function fixedRange(firstDay, lastDay = firstDay) {
    const operatorId = window.CalendarAudit?.fixedScheduleOperatorId?.();
    if (!operatorId) {
      fixedSchedule = null;
      return null;
    }
    if (fixedSchedule?.operatorId !== operatorId || fixedSchedule.firstDay !== firstDay || fixedSchedule.lastDay !== lastDay) {
      fixedSchedule = { operatorId, firstDay, lastDay, rows: null, loaded: false, pending: null };
      void loadFixedSchedule(fixedSchedule);
    }
    return fixedSchedule;
  }

  function refreshFixedSchedule() {
    if (!fixedScheduleViews.has(currentView)) return;
    const operatorId = window.CalendarAudit?.fixedScheduleOperatorId?.();
    if (operatorId && fixedSchedule?.operatorId === operatorId) {
      return loadFixedSchedule(fixedSchedule);
    }
    if (operatorId) render();
  }

  function fixedScheduleStatus(range) {
    if (!range?.loaded || range.rows !== null) return '';
    return '<p class="empty-state" role="status">Avvisi orari fissi non disponibili. Riprova aggiornando il Calendario.</p>';
  }

  function fixedScheduleSummary(rows) {
    const groups = new Map();
    for (const row of rows) {
      // Only compare tokens within this response. Legacy responses stay separate.
      const key = Number.isSafeInteger(row.summaryGroup) && row.summaryGroup > 0
        ? JSON.stringify([row.date, row.time, row.summaryGroup]) : Symbol();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    const esc = App._escapeHtml;
    return Array.from(groups.values(), group => {
      const first = group[0];
      if (group.length === 1) return fixedScheduleRow(first);
      return `<details style="min-width:0">
        <summary style="cursor:pointer;min-height:44px;box-sizing:border-box;padding:12px;background:#fff3e4;color:#602604;border:1px solid #bd5b16;border-radius:6px;overflow-wrap:anywhere"><strong>${esc(first.time)} · ${esc(first.names.join(', '))}</strong> · ${group.length} variazioni</summary>
        <div style="display:grid;gap:6px;margin-top:6px">${group.map(row => fixedScheduleRow(row)).join('')}</div>
      </details>`;
    }).join('');
  }

  function fixedScheduleRow(row, grid = false) {
    const esc = App._escapeHtml;
    const next = row.destination;
    const trainer = Services.operatorFullName(row.operatorId);
    const labels = { cancelled: 'Seduta annullata', deleted: 'Seduta rimossa', reassigned: 'Spostata e assegnata a un altro PT' };
    const change = next
      ? `${testoSpostamento(row,next)}${next.status === 'fatto' ? ' · svolta' : ''}`
      : labels[row.kind];
    const label = `<strong>${esc(row.time)} · ${esc(row.names.join(', '))}</strong><span>${esc(change)}${trainer && trainer !== '-' ? ' · ' + esc(trainer) : ''}</span>`;
    if (grid || !next) return `<div class="fixed-schedule-row">${label}</div>`;
    return `<button type="button" class="fixed-schedule-row" data-fixed-schedule-appointment="${esc(next.id)}" data-fixed-schedule-date="${esc(next.date)}">${label}</button>`;
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-fixed-schedule-appointment]');
    if (!button) return;
    const appointment = State.getAppointments().find(item => item.id === button.dataset.fixedScheduleAppointment);
    if (appointment && App.canViewAppointment(appointment)) App.openDetail(appointment.id);
    else switchView('day', button.dataset.fixedScheduleDate);
  });

  function withStudioAppointments(appointments, date, agenda) {
    if (!agenda?.rows?.length) return appointments;
    const byId = new Map(appointments.map(appointment => [appointment.id, appointment]));
    for (const appointment of agenda.rows) {
      if (appointment.date === date) byId.set(appointment.id, { ...appointment, clientIds: [], readOnly: true });
    }
    return Array.from(byId.values());
  }

  function agendaLegend(agenda) {
    if (!agenda) return '';
    const status = !agenda.loaded ? 'Caricamento agenda Studio…' : !agenda.rows ? 'Agenda Studio non disponibile. Riprova aggiornando il Calendario.' : '';
    return `<div class="calendar-agenda-legend">
      <span class="calendar-agenda-access calendar-agenda-own">In gestione</span>
      <span class="calendar-agenda-access">Sola lettura</span>
      ${status ? `<span role="status">${status}</span>` : ''}
    </div>`;
  }

  function agendaBadge(appointment, agenda) {
    if (!agenda) return '';
    if (appointment.readOnly) return '<span class="calendar-agenda-access">Sola lettura</span>';
    return '<span class="calendar-agenda-access calendar-agenda-own">In gestione</span>';
  }

  function agendaEntryClass(appointment, agenda) {
    if (!agenda) return '';
    return appointment.readOnly ? 'calendar-agenda-readonly' : 'calendar-agenda-managed';
  }

  function agendaOperator(appointment) {
    const name = Services.operatorFullName(appointment.operatorId);
    return App._escapeHtml(name && name !== '-' ? name : appointment.operatorId ? 'Operatore' : 'Da assegnare');
  }

  function participantCount(appointment) {
    return appointment.readOnly ? Number(appointment.participantCount) : appointment.clientIds.length;
  }

  function refreshDashboardGreeting(operators) {
    const greeting = document.getElementById('dashboard-greeting');
    if (!greeting) return;
    const portalId = typeof App !== 'undefined' ? App.portalOperatorId?.() : '';
    const operatorId = portalId || window.CalendarAudit?.verifiedOperatorId?.();
    const operator = operatorId && (operators ?? State.getOperators()).find(item => item.id === operatorId);
    const name = operator?.nome?.trim() || '';
    greeting.querySelector('em').textContent = name;
    greeting.hidden = !name;
  }

  function renderDashboard(preview = null) {
    const panel = document.getElementById('view-dashboard');
    if (!panel) return;
    const today = preview?.date ?? todayStr();
    const tomorrow = parseDate(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const warningRange = preview ? null : fixedRange(today, fmt(tomorrow));
    const warnings = warningRange?.rows || [];
    dashboardDate = today;
    const clients = new Map((preview?.clients ?? State.getClients()).map(client => [client.id, client]));
    const operators = new Map((preview?.operators ?? State.getOperators()).map(operator => [operator.id, operator]));
    const findClient = id => clients.get(id);
    const fullName = (person, fallback) => person ? `${person.nome} ${person.cognome}`.trim() : fallback;
    const agenda = agendaForRange(today);
    const ownAppointments = Services.getAppointmentsForDate(today, preview?.appointments, findClient)
      .filter(a => a.status !== 'annullato');
    const appts = withStudioAppointments(ownAppointments, today, agenda)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    const kpi = Services.getKPIForDate(today, ownAppointments, findClient);

    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();

    panel.innerHTML = `
      <div class="view-header">
        <div>
          <div class="eyebrow">Neacea · Calendario</div>
          <div class="page-title">Buongiorno<span id="dashboard-greeting" hidden>, <em></em></span></div>
          <div class="page-sub">${italianDate(new Date())}</div>
        </div>
        <button class="btn-primary" ${preview ? 'disabled' : 'onclick="App.openNewAppointment()"'}>+ Appuntamento</button>
      </div>

      ${typeof Birthdays !== 'undefined' ? Birthdays.render(today) : ''}
      <div class="kpi-grid">
        <div class="kpi-card" style="--kpi-color:var(--blue)">
          <div class="kpi-label">${agenda ? 'I tuoi appuntamenti oggi' : 'Appuntamenti oggi'}</div>
          <div class="kpi-value">${kpi.totalAppts}</div>
          <div class="kpi-sub-text">sessioni programmate</div>
        </div>
        <div class="kpi-card" style="--kpi-color:var(--blue-light)">
          <div class="kpi-label">In Sala PT ora</div>
          <div class="kpi-value" id="dashboard-in-room">${kpi.inSalaNow}</div>
          <div class="kpi-sub-text">persone presenti</div>
        </div>
        <div class="kpi-card" style="--kpi-color:var(--green)">
          <div class="kpi-label">Nutrizione oggi</div>
          <div class="kpi-value">${kpi.nutriAppts}</div>
          <div class="kpi-sub-text">visite + check</div>
        </div>
        <div class="kpi-card" style="--kpi-color:var(--svc-visbody)">
          <div class="kpi-label">Valutazioni oggi</div>
          <div class="kpi-value">${kpi.valAppts}</div>
          <div class="kpi-sub-text">Visbody + Baiobit</div>
        </div>
        <div class="kpi-card" style="--kpi-color:var(--red)">
          <div class="kpi-label">Circuit Training</div>
          <div class="kpi-value">${kpi.circuitiCount}</div>
          <div class="kpi-sub-text">${kpi.circuitFreeSlots} posti liberi</div>
        </div>
        <div class="kpi-card" style="--kpi-color:var(--gold)">
          <div class="kpi-label">Operatori attivi</div>
          <div class="kpi-value">${kpi.occupiedOps}</div>
          <div class="kpi-sub-text">con sessioni oggi</div>
        </div>
      </div>

      ${warnings.length ? `<section class="card fixed-schedule-summary" aria-label="Variazioni rispetto agli orari fissi">
        <div class="card-header"><h2 class="card-title">Variazioni rispetto agli orari fissi</h2></div>
        ${[today, fmt(tomorrow)].map(date => {
          const rows = warnings.filter(row => row.date === date);
          return rows.length ? `<h3>${date === today ? 'Oggi' : 'Domani'}</h3>${fixedScheduleSummary(rows)}` : '';
        }).join('')}
      </section>` : fixedScheduleStatus(warningRange)}
      <div class="card dashboard-agenda">
        <div class="card-header">
          <span class="card-title">${agenda ? 'Agenda Studio di oggi' : 'Agenda di oggi'}</span>
          <button type="button" class="agenda-shortcut" onclick="Calendar.switchView('day','${today}')">Apri giorno →</button>
        </div>
        ${agendaLegend(agenda)}
        <div class="agenda-columns" aria-hidden="true"><span></span><span>Ora</span><span>Cliente e servizio</span><span>Operatore</span><span>Stato</span></div>
        <div class="appt-list">
          ${appts.length === 0 ? '<p class="empty-state">Nessun appuntamento oggi</p>' :
            appts.map(a => {
              const svc = Services.getService(a.serviceId);
              const startMin = Services.timeToMin(a.startTime);
              const isPast = startMin + a.durationMin < nowMin;
              const isNow = startMin <= nowMin && nowMin < startMin + a.durationMin;
              return `
                <div data-start-min="${startMin}" data-duration-min="${Number(a.durationMin)}" class="appt-row ${isPast ? 'appt-past' : ''} ${isNow ? 'appt-now' : ''} ${agendaEntryClass(a, agenda)}"
                     ${preview || a.readOnly ? '' : `tabindex="0" role="group" onclick="App.openDetail('${a.id}')"`}>
                  <div class="appt-color-bar" style="background:${svc?.color}"></div>
                  <div class="appt-time">
                    <span class="appt-start">${a.startTime}</span>
                    <span class="appt-dur">${a.durationMin}min</span>
                  </div>
                  <div class="appt-info">
                    <div class="appt-service" style="color:${svc?.color}">${svc?.label || 'Appuntamento'}</div>
                    <div class="appt-clients">${a.clientIds.map(id => App._agendaPerson(id,!!preview||a.readOnly,fullName(findClient(id), id || '-'))).join(', ')}</div>
                  </div>
                  <div class="appt-op">${a.readOnly ? App._escapeHtml(fullName(operators.get(a.operatorId), a.operatorId ? 'Operatore' : 'Da assegnare')) : fullName(operators.get(a.operatorId), '-')}</div>
                  <div class="appt-status">
                    ${agendaBadge(a, agenda)}
                    ${a.readOnly ? renewalBadge(a, false) : renewalBadge(a, !preview) + (PTSessionModel.provisional(a) ? '<span class="status-pill">Orario da confermare</span>' : forcedOverlapBadge(a))}
                    <span class="status-pill status-${a.readOnly ? App._escapeHtml(a.status) : a.status}">${a.readOnly ? App._escapeHtml(PTSessionModel.statusLabel(a,CONFIG.STATUS)) : PTSessionModel.statusLabel(a,CONFIG.STATUS)}</span>
                    ${svc?.isGroup ? `<span class="circuit-badge">${participantCount(a)}/${svc.maxClients}</span>` : ''}
                  </div>
                </div>`;
            }).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Gestione pacchetti clienti</span>
        </div>
        <div class="package-alert-list">
          ${preview
            ? '<p role="status" class="empty-state">Caricamento dello storico e dei pacchetti…</p>'
            : Clients.renderDashboardAlerts ? Clients.renderDashboardAlerts() : '<p class="empty-state">Indicatori clienti non disponibili</p>'}
        </div>
      </div>
    `;
    refreshDashboardGreeting(preview?.operators);
  }

  // ─────────────────────────────────────────────────────
  // VISTA GIORNO
  // ─────────────────────────────────────────────────────

  function renderDay() {
    const dateStr = fmt(currentDate);
    const warningRange = fixedRange(dateStr);
    const warnings = warningRange?.rows || [];
    const agenda = agendaForRange(dateStr);
    const appts = withStudioAppointments(Services.getAppointmentsForDate(dateStr), dateStr, agenda).filter(a => a.status !== 'annullato');
    const sat = Services.getSaturationTimeline(dateStr, agenda?.rows ? appts : undefined);
    const panel = document.getElementById('view-day');
    if (!panel) return;

    const startH = 7, endH = 21;
    const totalMin = (endH - startH) * 60;
    const pxPerMin = 1.1;

    function posStyle(appt) {
      const top = (Services.timeToMin(appt.startTime) - startH * 60) * pxPerMin;
      const height = Math.max(appt.durationMin * pxPerMin, 32);
      return `top:${top}px;height:${height}px`;
    }

    const sorted = [...appts].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const escape = value => App._escapeHtml(value || '');
    const mobileAppointments = sorted.map(appointment => {
      const service = Services.getService(appointment.serviceId);
      const clients = appointment.clientIds.map(id => Services.clientFullName(id)).join(', ');
      const status = PTSessionModel.provisional(appointment)
        ? 'Orario da confermare'
        : PTSessionModel.statusLabel(appointment, CONFIG.STATUS);
      const tag = 'div';
      const action = appointment.readOnly ? '' : `tabindex="0" role="group" data-day-appointment="${escape(appointment.id)}"`;
      return { time: appointment.startTime, markup: `<${tag} class="calendar-day-entry ${agendaEntryClass(appointment, agenda)}" ${action}>
        <span class="calendar-entry-time">${appointment.readOnly?escape(appointment.startTime.slice(0,5)):`<button type="button" class="agenda-time" aria-label="Dettaglio delle ${escape(appointment.startTime.slice(0,5))}">${escape(appointment.startTime.slice(0,5))}</button>`}<small>${Number(appointment.durationMin)} min</small></span>
        <span class="calendar-entry-info"><strong>${clients?appointment.clientIds.map(id=>App._agendaPerson(id,appointment.readOnly)).join(', '):escape(service?.label||'Appuntamento')}</strong>
          ${clients && service?.label ? `<span>${escape(service.label)}</span>` : ''}
          <span>${appointment.readOnly ? agendaOperator(appointment) : escape(Services.operatorFullName(appointment.operatorId))}</span>
          ${agendaBadge(appointment, agenda)}
          ${renewalBadge(appointment, false)}
          <span class="status-pill status-${escape(appointment.status)}">${escape(status)}</span>
        </span>
      </${tag}>` };
    }).concat(warnings.map(row => ({ time: row.time, markup: fixedScheduleRow(row) })))
      .sort((a, b) => a.time.localeCompare(b.time)).map(entry => entry.markup).join('');
    const clusters = [];
    let currentCluster = [];
    let clusterEnd = -1;
    sorted.forEach(appt => {
      const start = Services.timeToMin(appt.startTime);
      const end = start + Number(appt.durationMin || 60);
      if (currentCluster.length && start >= clusterEnd) {
        clusters.push(currentCluster);
        currentCluster = [];
        clusterEnd = -1;
      }
      currentCluster.push(appt);
      clusterEnd = Math.max(clusterEnd, end);
    });
    if (currentCluster.length) clusters.push(currentCluster);

    const layouts = [];
    clusters.forEach(cluster => {
      const columnEnds = [];
      const placed = cluster.map(appt => {
        const start = Services.timeToMin(appt.startTime);
        const end = start + Number(appt.durationMin || 60);
        let columnIndex = columnEnds.findIndex(columnEnd => start >= columnEnd);
        if (columnIndex < 0) columnIndex = columnEnds.length;
        columnEnds[columnIndex] = end;
        return { appt, columnIndex };
      });
      const totalColumns = Math.max(1, columnEnds.length);
      placed.forEach(item => layouts.push({ ...item, totalColumns }));
    });

    let eventsHtml = '';
    layouts.forEach(({ appt: a, columnIndex, totalColumns }) => {
      const gap = 4;
      const edge = 8;
      const fixedSpace = edge * 2 + (totalColumns - 1) * gap;
      const width = `calc((100% - ${fixedSpace}px) / ${totalColumns})`;
      const leftPercent = columnIndex * 100 / totalColumns;
      const leftPixels = edge + columnIndex * gap - columnIndex * fixedSpace / totalColumns;
      const left = `calc(${leftPercent}% + ${leftPixels}px)`;
      const svc = Services.getService(a.serviceId);
      eventsHtml += `
        <div data-minutes="${Number(a.durationMin)}" class="cal-event ${agendaEntryClass(a, agenda)}" style="${posStyle(a)};left:${left};width:${width};background:${svc?.colorLight};border-left:3px solid ${svc?.color};cursor:pointer"
             ${a.readOnly ? '' : `tabindex="0" role="group" onclick="App.openDetail('${a.id}')"`}>
          <div class="event-time">${escape(a.startTime)}</div>
          <div class="event-svc" style="color:${svc?.color}">${svc?.label || 'Appuntamento'}</div>
          <div class="event-client">${a.clientIds.map(id=>App._agendaPerson(id,a.readOnly)).join(', ')}</div>
          <div class="event-op">${a.readOnly ? agendaOperator(a) : Services.operatorFullName(a.operatorId)}</div>
          ${agendaBadge(a, agenda)}
          ${a.readOnly ? renewalBadge(a, false) : renewalBadge(a) + (PTSessionModel.provisional(a) ? '<span class="status-pill">Da confermare</span>' : forcedOverlapBadge(a, true))}
          ${!calendarRenewalLabel(a)&&!PTSessionModel.provisional(a)&&!svc?.isGroup?`<span class="status-pill">${App._escapeHtml(PTSessionModel.statusLabel(a,CONFIG.STATUS))}</span>`:''}
          ${svc?.isGroup ? `<div class="event-circuit">${participantCount(a)}/${svc.maxClients} posti</div>` : ''}
        </div>`;
    });

    const hoursHtml = Array.from({ length: endH - startH }, (_, i) => {
      const h = startH + i;
      const top = i * 60 * pxPerMin;
      return `<div class="hour-line" style="top:${top}px"><span>${String(h).padStart(2,'0')}:00</span></div>`;
    }).join('');
    const warningsByTime = new Map();
    for (const row of warnings) {
      const position = Services.timeToMin(row.time) - startH * 60;
      if (position < 0 || position >= totalMin) continue;
      const entries = warningsByTime.get(position) ?? [];
      entries.push(fixedScheduleRow(row, true));
      warningsByTime.set(position, entries);
    }
    const warningLines = [...warningsByTime].map(([position, entries]) =>
      `<div class="fixed-schedule-grid-row" style="top:${position * pxPerMin}px">${entries.join('')}</div>`).join('');

    const satHtml = sat.map(s => {
      const pt = s.rooms.pt || { load: 0, max: CONFIG.maxRoomCapacity, pct: 0 };
      const nutri = s.rooms.nutri || { load: 0, max: CONFIG.maxRoomNutri, pct: 0 };
      const color = pt.pct > 80 ? 'var(--red)' : pt.pct > 50 ? 'var(--gold)' : 'var(--green)';
      return `
      <div class="sat-slot">
        <span class="sat-label">${s.time}</span>
        <div class="sat-bar-wrap">
          <div class="sat-bar" style="width:${pt.pct}%;background:${color}"></div>
        </div>
        <span class="sat-pct">${pt.load}/${pt.max}${nutri.load > 0 ? ' <span style="color:var(--green);font-size:9px">N:' + nutri.load + '</span>' : ''}</span>
      </div>`;
    }).join('');

    panel.innerHTML = `
      <div class="view-header">
        <div class="nav-arrows">
          <button class="act-btn primary" aria-label="Giorno precedente" onclick="Calendar.prevDay()">‹</button>
          <h2 class="view-title">${italianDate(currentDate)}</h2>
          <button class="act-btn primary" aria-label="Giorno successivo" onclick="Calendar.nextDay()">›</button>
          <button class="act-btn primary" onclick="Calendar.goToday()">Oggi</button>
        </div>
        <button class="btn-primary" onclick="App.openNewAppointment('${dateStr}')">+ Appuntamento</button>
      </div>
      ${agendaLegend(agenda)}
      ${fixedScheduleStatus(warningRange)}
      ${typeof Birthdays !== 'undefined' ? Birthdays.render(dateStr) : ''}
      <div class="day-layout">
        <section class="calendar-day-agenda" aria-label="Appuntamenti del giorno">
          ${mobileAppointments || '<p class="empty-state">Nessun appuntamento in questa data</p>'}
        </section>
        <button type="button" class="btn-ghost day-grid-toggle" aria-expanded="false" aria-controls="calendarDayTimeline">Griglia oraria</button>
        <div class="day-timeline-wrap" id="calendarDayTimeline">
          <div class="day-timeline" style="height:${totalMin * pxPerMin}px">
            ${hoursHtml}
            ${eventsHtml}
            ${warningLines}
          </div>
        </div>
        <div class="day-sidebar">
          ${warnings.length ? `<section class="card fixed-schedule-summary" aria-label="Variazioni rispetto agli orari fissi">
            <div class="card-header"><h3 class="card-title">Variazioni orari fissi</h3></div>
            ${fixedScheduleSummary(warnings)}
          </section>` : ''}
          <details class="card">
            <summary class="card-header" style="cursor:pointer">Saturazione sala</summary>
            <div class="sat-list">${satHtml}</div>
          </details>
        </div>
      </div>
    `;
    panel.querySelectorAll('[data-day-appointment]').forEach(button => {
      button.addEventListener('click', () => App.openDetail(button.dataset.dayAppointment));
    });
    const gridToggle = panel.querySelector('.day-grid-toggle');
    gridToggle.addEventListener('click', () => {
      gridToggle.setAttribute('aria-expanded', gridToggle.getAttribute('aria-expanded') !== 'true');
    });
  }

  // ─────────────────────────────────────────────────────
  // VISTA SETTIMANA
  // ─────────────────────────────────────────────────────

  const weekDayLabel = new Intl.DateTimeFormat('it-IT', { weekday: 'short' });
  const weekDateLabel = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  function renderWeek() {
    const days = weekDays(currentDate);
    const panel = document.getElementById('view-week');
    if (!panel) return;
    const todayS = todayStr();
    const agenda = agendaForRange(fmt(days[0]), fmt(days[6]));
    const warningRange = fixedRange(fmt(days[0]), fmt(days[6]));

    const cols = days.map(d => {
      const dateStr = fmt(d);
      const appts = withStudioAppointments(Services.getAppointmentsForDate(dateStr), dateStr, agenda).filter(a => a.status !== 'annullato')
        .sort((a, b) => a.startTime.localeCompare(b.startTime));
      const isToday = dateStr === todayS;
      const dayName = weekDayLabel.format(d);
      const dayNum = d.getDate();

      return `
        <div class="week-col ${isToday ? 'week-today' : ''}">
          <div class="week-col-header" onclick="Calendar.switchView('day','${dateStr}')">
            <span class="week-dayname">${dayName}</span>
            <span class="week-daynum">${dayNum}</span>
          </div>
          <div class="week-events">
            ${typeof Birthdays !== 'undefined' ? Birthdays.render(dateStr, true) : ''}
            ${appts.map(a => {
                const svc = Services.getService(a.serviceId);
                return { time: a.startTime, markup: `
                  <div class="week-event ${agendaEntryClass(a, agenda)}" style="background:${svc?.colorLight};border-left:3px solid ${svc?.color}"
                       ${a.readOnly ? '' : `tabindex="0" role="group" onclick="App.openDetail('${a.id}')"`}>
                    <span class="week-event-time">${a.readOnly ? App._escapeHtml(a.startTime) : a.startTime}</span>
                    <span class="week-event-svc" style="color:${svc?.color}">${svc?.label || 'Appuntamento'}</span>
                    <span class="week-event-client">${a.clientIds.map(id=>App._agendaPerson(id,a.readOnly)).join(', ')}</span>
                    ${a.readOnly ? `<span class="week-event-client">${agendaOperator(a)}</span>` : ''}
                    ${agendaBadge(a, agenda)}
                    ${a.readOnly ? renewalBadge(a, false) : renewalBadge(a) + (PTSessionModel.provisional(a) ? '<span class="status-pill">Da confermare</span>' : forcedOverlapBadge(a, true))}
          ${!calendarRenewalLabel(a)&&!PTSessionModel.provisional(a)&&!svc?.isGroup?`<span class="status-pill">${App._escapeHtml(PTSessionModel.statusLabel(a,CONFIG.STATUS))}</span>`:''}
                    ${svc?.isGroup ? `<span class="circuit-mini">${participantCount(a)}/${svc.maxClients}</span>` : ''}
                  </div>` };
              }).concat((warningRange?.rows || []).filter(row => row.date === dateStr)
                .map(row => ({time: row.time, markup: fixedScheduleRow(row)})))
                .sort((a, b) => a.time.localeCompare(b.time)).map(entry => entry.markup).join('') || '<div class="week-empty">—</div>'}
            <button class="week-add-btn" onclick="App.openNewAppointment('${dateStr}')">+</button>
          </div>
        </div>`;
    }).join('');

    panel.innerHTML = `
      <div class="view-header">
        <div class="nav-arrows">
          <button class="act-btn primary" aria-label="Settimana precedente" onclick="Calendar.prevWeek()">‹</button>
          <h2 class="view-title">Settimana ${weekDateLabel.format(days[0])} – ${weekDateLabel.format(days[6])}</h2>
          <button class="act-btn primary" aria-label="Settimana successiva" onclick="Calendar.nextWeek()">›</button>
          <button class="act-btn primary" onclick="Calendar.goToday()">Oggi</button>
        </div>
        <button class="btn-primary" onclick="App.openNewAppointment()">+ Appuntamento</button>
      </div>
      ${agendaLegend(agenda)}
      ${fixedScheduleStatus(warningRange)}
      <div class="week-grid">${cols}</div>
    `;
  }

  // ─────────────────────────────────────────────────────
  // VISTA SALA / SATURAZIONE
  // ─────────────────────────────────────────────────────

  function escapeRoomName(a) { return App._escapeHtml(a.operatorId && Services.operatorFullName(a.operatorId) || 'Operatore da verificare'); }
  function renderRoom() {
    const dateStr = fmt(currentDate);
    const agenda = agendaForRange(dateStr);
    const allAppts = withStudioAppointments(Services.getAppointmentsForDate(dateStr), dateStr, agenda).filter(a => a.status !== 'annullato');
    const sat = Services.getSaturationTimeline(dateStr, agenda?.rows ? allAppts : undefined);
    const panel = document.getElementById('view-room');
    if (!panel) return;
    const rooms = Object.values(CONFIG.ROOMS);

    const roomHeaders = rooms.map(r =>
      `<th class="room-th" role="columnheader">${r.label}<span class="room-th-max"> max ${r.max}</span></th>`
    ).join('');

    const rows = sat.map(s => {
      const slot = { startTime: s.time, durationMin: 60, bufferMin: 0 };

      const roomCells = rooms.map(r => {
        const rd = s.rooms[r.id] || { load: 0, max: r.max, pct: 0 };
        const color = rd.pct >= 100 ? '#DC2626' : rd.pct > 60 ? '#F59E0B' : '#16A34A';
        const appts = allAppts.filter(a => {
          const svc = Services.getService(a.serviceId);
          return svc && svc.room === r.id && !svc.isBlock && Services.overlaps(slot, a, false);
        });
        return `<td class="room-cell" role="cell" data-label="${App._escapeHtml(r.label)}">
          <div class="room-cell-bar">
            <div class="room-bar-mini" style="width:${rd.pct}%;background:${color}"></div>
          </div>
          <div class="room-cell-load ${rd.pct >= 100 ? 'room-full' : ''}">${rd.load}/${r.max}</div>
          <div class="room-cell-svcs">
            ${appts.map(a => {
              const svc = Services.getService(a.serviceId);
              const action = a.readOnly ? `title="${agendaOperator(a)}"` : `tabindex="0" role="group" onclick="App.openDetail('${a.id}')" title="${a.clientIds.map(id=>Services.clientFullName(id)).join(', ')}"`;
              return `<span class="room-svc-tag ${agendaEntryClass(a, agenda)}" style="background:${svc?.colorLight};color:${svc?.color};border:1px solid ${svc?.color}44" ${action}>
                ${svc?.label}<small>${a.readOnly?agendaOperator(a):escapeRoomName(a)}</small>${svc?.isGroup ? ` ${participantCount(a)}/${svc.maxClients}` : ''}
                ${a.readOnly ? '' : Services.hasForcedPt11Overlap(a) ? ' ⚠ 2x PT' : ''}
                ${agendaBadge(a, agenda)}
                ${renewalBadge(a, false)}
              </span>`;
            }).join('')}
          </div>
        </td>`;
      }).join('');

      const blocks = allAppts.filter(a => {
        const svc = Services.getService(a.serviceId);
        return svc?.isBlock && Services.overlaps(slot, a, false);
      });
      const blockBadge = blocks.length
        ? `<span class="block-badge" title="${App._escapeHtml(blocks.map(b => Services.operatorFullName(b.operatorId) + ': ' + (b.notes||'blocco')).join(', '))}">🚫 ${blocks.length}</span>`
        : '';

      return `<tr class="room-row" role="row">
        <td class="room-time" role="cell">${s.time}<br><span class="room-time-end">${s.label.split('\u2013')[1] || ''}</span>${blockBadge}</td>
        ${roomCells}
      </tr>`;
    }).join('');

    panel.innerHTML = `
      <div class="view-header">
        <div class="nav-arrows">
          <button class="btn btn-ghost btn-sm" aria-label="Giorno precedente" onclick="Calendar.prevDay()">\u2039</button>
          <h2 class="view-title">Sale \u2014 ${italianDate(currentDate)}</h2>
          <button class="btn btn-ghost btn-sm" aria-label="Giorno successivo" onclick="Calendar.nextDay()">\u203a</button>
          <button class="btn btn-ghost btn-sm" onclick="Calendar.goToday()">Oggi</button>
        </div>
      </div>
      ${agendaLegend(agenda)}
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Saturazione per sala e fascia oraria</h3>
          <span class="card-subtitle">3 risorse indipendenti</span>
        </div>
        <div style="overflow-x:auto">
          <table class="room-table calendar-responsive-table" role="table">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">Orario</th>${roomHeaders}</tr></thead>
            <tbody role="rowgroup">${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function availabilityServiceOptions() {
    return Object.values(CONFIG.SERVICES)
      .filter(s => !s.isBlock)
      .map(s => `<option value="${s.id}" ${availabilityServiceId === s.id ? 'selected' : ''}>${s.label}</option>`)
      .join('');
  }

  function serviceCompatibleOperators(serviceId) {
    const svc = Services.getService(serviceId);
    return State.getOperators()
      .filter(op => op.active !== false)
      .filter(op => {
        if (!svc?.requiredRoles?.length) return true;
        const roles = Array.isArray(op.roles) ? op.roles : String(op.roles || '').split(',').map(r => r.trim());
        return svc.requiredRoles.some(role => roles.includes(role));
      });
  }

  function renderAvailability() {
    const panel = document.getElementById('view-availability');
    if (!panel) return;
    panel.innerHTML = '';
  }

  // ─────────────────────────────────────────────────────
  // NAVIGAZIONE
  // ─────────────────────────────────────────────────────

  function setAvailabilityService(serviceId) {
    availabilityServiceId = serviceId || 'pt11';
    renderAvailability();
  }

  function prevDay() { currentDate.setDate(currentDate.getDate() - 1); render(); }
  function nextDay() { currentDate.setDate(currentDate.getDate() + 1); render(); }
  function prevWeek() { currentDate.setDate(currentDate.getDate() - 7); render(); }
  function nextWeek() { currentDate.setDate(currentDate.getDate() + 7); render(); }
  function goToday() { currentDate = new Date(); render(); }

  // Update time-dependent indicators without rebuilding an unchanged agenda.
  function refreshClock() {
    if (currentView !== 'dashboard') return;
    if (dashboardDate !== todayStr()) { renderDashboard(); return; }
    const count = document.getElementById('dashboard-in-room');
    const value = String(Services.getKPIForDate(dashboardDate).inSalaNow);
    if (count && count.textContent !== value) count.textContent = value;
    const now = new Date(), minutes = now.getHours() * 60 + now.getMinutes();
    document.querySelectorAll('#view-dashboard .appt-row[data-start-min]').forEach(row => {
      const start = Number(row.dataset.startMin), end = start + Number(row.dataset.durationMin);
      row.classList.toggle('appt-past', end < minutes);
      row.classList.toggle('appt-now', start <= minutes && minutes < end);
    });
  }

  function getCurrentDateStr() { return fmt(currentDate); }

  return { renderDashboard, refreshDashboardGreeting, refreshStudioAgenda, refreshFixedSchedule, switchView, render, refreshClock, prevDay, nextDay, prevWeek, nextWeek, goToday, getCurrentDateStr, fmt, setAvailabilityService };
})();
