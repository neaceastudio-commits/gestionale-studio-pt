// =============================================
// NEACEA — calendar.js
// Viste: Dashboard, Giorno, Settimana, Sala
// =============================================

const Calendar = (() => {

  let currentDate = new Date();
  let currentView = 'dashboard';
  let availabilityServiceId = 'pt11';
  let dashboardDate = '';

  function fmt(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }

  function todayStr() { return fmt(new Date()); }

  function forcedOverlapBadge(appt, compact = false) {
    if (!Services.hasForcedPt11Overlap(appt)) return '';
    return `<span class="forced-overlap-badge${compact ? ' is-compact' : ''}" title="Doppio PT 1:1 autorizzato e tracciato">⚠ ${compact ? '2x PT' : 'Doppio PT'}</span>`;
  }

  function renewalBadge(appt, allowEdit = true) {
    const label = PTSessionModel.renewal(appt);
    if (!label) return '';
    const edit = allowEdit && App.canEditAppointment(appt)
      ? `<button type="button" class="btn-icon-sm" title="Modifica questa seduta" aria-label="Modifica seduta del rinnovo" onclick="event.stopPropagation();App._renderAppointmentModal('${appt.id}','${appt.date}')">✎</button>`
      : '';
    return `<span class="status-pill">${label}</span>${edit}`;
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

  function renderDashboard(preview = null) {
    const panel = document.getElementById('view-dashboard');
    if (!panel) return;
    const today = preview?.date ?? todayStr();
    dashboardDate = today;
    const clients = new Map((preview?.clients ?? State.getClients()).map(client => [client.id, client]));
    const operators = new Map((preview?.operators ?? State.getOperators()).map(operator => [operator.id, operator]));
    const findClient = id => clients.get(id);
    const fullName = (person, fallback) => person ? `${person.nome} ${person.cognome}`.trim() : fallback;
    const appts = Services.getAppointmentsForDate(today, preview?.appointments, findClient)
      .filter(a => a.status !== 'annullato')
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    const kpi = Services.getKPIForDate(today, appts, findClient);

    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();

    panel.innerHTML = `
      <div class="view-header">
        <div>
          <div class="eyebrow">Neacea · Calendario</div>
          <div class="page-title">Buongiorno, <em>Gianluca</em></div>
          <div class="page-sub">${italianDate(new Date())}</div>
        </div>
        <button class="btn-primary" ${preview ? 'disabled' : 'onclick="App.openNewAppointment()"'}>+ Appuntamento</button>
      </div>

      ${typeof Birthdays !== 'undefined' ? Birthdays.render(today) : ''}
      <div class="kpi-grid">
        <div class="kpi-card" style="--kpi-color:var(--blue)">
          <div class="kpi-label">Appuntamenti oggi</div>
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

      <div class="card dashboard-agenda">
        <div class="card-header">
          <span class="card-title">📋 Prossimi appuntamenti oggi</span>
        </div>
        <div class="appt-list">
          ${appts.length === 0 ? '<p class="empty-state">Nessun appuntamento oggi</p>' :
            appts.map(a => {
              const svc = Services.getService(a.serviceId);
              const startMin = Services.timeToMin(a.startTime);
              const isPast = startMin + a.durationMin < nowMin;
              const isNow = startMin <= nowMin && nowMin < startMin + a.durationMin;
              return `
                <div data-start-min="${startMin}" data-duration-min="${Number(a.durationMin)}" class="appt-row ${isPast ? 'appt-past' : ''} ${isNow ? 'appt-now' : ''}"
                     ${preview ? '' : `onclick="App.openDetail('${a.id}')"`}>
                  <div class="appt-color-bar" style="background:${svc?.color}"></div>
                  <div class="appt-time">
                    <span class="appt-start">${a.startTime}</span>
                    <span class="appt-dur">${a.durationMin}min</span>
                  </div>
                  <div class="appt-info">
                    <div class="appt-service" style="color:${svc?.color}">${svc?.label}</div>
                    <div class="appt-clients">${a.clientIds.map(id => fullName(findClient(id), id || '-')).join(', ')}</div>
                  </div>
                  <div class="appt-op">${fullName(operators.get(a.operatorId), '-')}</div>
                  <div class="appt-status">
                    ${renewalBadge(a, !preview)}${PTSessionModel.provisional(a)?'<span class="status-pill">Orario da confermare</span>':forcedOverlapBadge(a)}
                    <span class="status-pill status-${a.status}">${PTSessionModel.statusLabel(a,CONFIG.STATUS)}</span>
                    ${svc?.isGroup ? `<span class="circuit-badge">${a.clientIds.length}/${svc.maxClients}</span>` : ''}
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
  }

  // ─────────────────────────────────────────────────────
  // VISTA GIORNO
  // ─────────────────────────────────────────────────────

  function renderDay() {
    const dateStr = fmt(currentDate);
    const appts = Services.getAppointmentsForDate(dateStr).filter(a => a.status !== 'annullato');
    const sat = Services.getSaturationTimeline(dateStr);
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
      return `<button type="button" class="calendar-day-entry" data-day-appointment="${escape(appointment.id)}">
        <span class="calendar-entry-time"><strong>${escape(appointment.startTime.slice(0, 5))}</strong><small>${Number(appointment.durationMin)} min</small></span>
        <span class="calendar-entry-info"><strong>${escape(clients || service?.label || 'Appuntamento')}</strong>
          ${clients && service?.label ? `<span>${escape(service.label)}</span>` : ''}
          <span>${escape(Services.operatorFullName(appointment.operatorId))}</span>
          <span class="status-pill status-${escape(appointment.status)}">${escape(status)}</span>
        </span>
      </button>`;
    }).join('');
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
        <div class="cal-event" style="${posStyle(a)};left:${left};width:${width};background:${svc?.colorLight};border-left:3px solid ${svc?.color};cursor:pointer"
             onclick="App.openDetail('${a.id}')">
          <div class="event-time">${a.startTime}</div>
          <div class="event-svc" style="color:${svc?.color}">${svc?.label}</div>
          <div class="event-client">${a.clientIds.map(id => Services.clientFullName(id)).join(', ')}</div>
          <div class="event-op">${Services.operatorFullName(a.operatorId)}</div>
          ${renewalBadge(a)}${PTSessionModel.provisional(a)?'<span class="status-pill">Da confermare</span>':forcedOverlapBadge(a, true)}
          ${svc?.isGroup ? `<div class="event-circuit">${a.clientIds.length}/${svc.maxClients} posti</div>` : ''}
        </div>`;
    });

    const hoursHtml = Array.from({ length: endH - startH }, (_, i) => {
      const h = startH + i;
      const top = i * 60 * pxPerMin;
      return `<div class="hour-line" style="top:${top}px"><span>${String(h).padStart(2,'0')}:00</span></div>`;
    }).join('');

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
        <button class="btn-primary" onclick="App.openNewAppointment('${dateStr}')">+ Nuovo</button>
      </div>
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
          </div>
        </div>
        <div class="day-sidebar">
          <div class="card">
            <div class="card-header"><h4 class="card-title">Saturazione sala</h4></div>
            <div class="sat-list">${satHtml}</div>
          </div>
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

  function renderWeek() {
    const days = weekDays(currentDate);
    const panel = document.getElementById('view-week');
    if (!panel) return;
    const todayS = todayStr();

    const cols = days.map(d => {
      const dateStr = fmt(d);
      const appts = Services.getAppointmentsForDate(dateStr).filter(a => a.status !== 'annullato')
        .sort((a, b) => a.startTime.localeCompare(b.startTime));
      const isToday = dateStr === todayS;
      const dayName = new Intl.DateTimeFormat('it-IT', { weekday: 'short' }).format(d);
      const dayNum = d.getDate();

      return `
        <div class="week-col ${isToday ? 'week-today' : ''}">
          <div class="week-col-header" onclick="Calendar.switchView('day','${dateStr}')">
            <span class="week-dayname">${dayName}</span>
            <span class="week-daynum">${dayNum}</span>
          </div>
          <div class="week-events">
            ${typeof Birthdays !== 'undefined' ? Birthdays.render(dateStr, true) : ''}
            ${appts.length === 0 ? '<div class="week-empty">—</div>' :
              appts.map(a => {
                const svc = Services.getService(a.serviceId);
                return `
                  <div class="week-event" style="background:${svc?.colorLight};border-left:3px solid ${svc?.color}"
                       onclick="App.openDetail('${a.id}')">
                    <span class="week-event-time">${a.startTime}</span>
                    <span class="week-event-svc" style="color:${svc?.color}">${svc?.label}</span>
                    <span class="week-event-client">${a.clientIds.map(id => Services.clientFullName(id)).join(', ')}</span>
                    ${renewalBadge(a)}${PTSessionModel.provisional(a)?'<span class="status-pill">Da confermare</span>':forcedOverlapBadge(a, true)}
                    ${svc?.isGroup ? `<span class="circuit-mini">${a.clientIds.length}/${svc.maxClients}</span>` : ''}
                  </div>`;
              }).join('')}
            <button class="week-add-btn" onclick="App.openNewAppointment('${dateStr}')">+</button>
          </div>
        </div>`;
    }).join('');

    panel.innerHTML = `
      <div class="view-header">
        <div class="nav-arrows">
          <button class="act-btn primary" aria-label="Settimana precedente" onclick="Calendar.prevWeek()">‹</button>
          <h2 class="view-title">Settimana ${days[0].getDate()} – ${days[6].getDate()} ${new Intl.DateTimeFormat('it-IT',{month:'long'}).format(days[6])}</h2>
          <button class="act-btn primary" aria-label="Settimana successiva" onclick="Calendar.nextWeek()">›</button>
          <button class="act-btn primary" onclick="Calendar.goToday()">Oggi</button>
        </div>
        <button class="btn-primary" onclick="App.openNewAppointment()">+ Nuovo</button>
      </div>
      <div class="week-grid">${cols}</div>
    `;
  }

  // ─────────────────────────────────────────────────────
  // VISTA SALA / SATURAZIONE
  // ─────────────────────────────────────────────────────

  function renderRoom() {
    const dateStr = fmt(currentDate);
    const sat = Services.getSaturationTimeline(dateStr);
    const panel = document.getElementById('view-room');
    if (!panel) return;
    const rooms = Object.values(CONFIG.ROOMS);

    const roomHeaders = rooms.map(r =>
      `<th class="room-th" role="columnheader">${r.label}<span class="room-th-max"> max ${r.max}</span></th>`
    ).join('');

    const rows = sat.map(s => {
      const allAppts = Services.getAppointmentsForDate(dateStr).filter(a => a.status !== 'annullato');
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
              return `<span class="room-svc-tag" style="background:${svc?.colorLight};color:${svc?.color};border:1px solid ${svc?.color}44"
                           onclick="App.openDetail('${a.id}')" title="${a.clientIds.map(id=>Services.clientFullName(id)).join(', ')}">
                ${svc?.label}${svc?.isGroup ? ` ${a.clientIds.length}/${svc.maxClients}` : ''}
                ${Services.hasForcedPt11Overlap(a) ? ' ⚠ 2x PT' : ''}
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
        ? `<span class="block-badge" title="${blocks.map(b => Services.operatorFullName(b.operatorId) + ': ' + (b.notes||'blocco')).join(', ')}">🚫 ${blocks.length}</span>`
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

  return { renderDashboard, switchView, render, refreshClock, prevDay, nextDay, prevWeek, nextWeek, goToday, getCurrentDateStr, fmt, setAvailabilityService };
})();
