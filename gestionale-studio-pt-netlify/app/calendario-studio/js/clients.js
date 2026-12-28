// =============================================
// NEACEA — clients.js
// Vista e gestione anagrafica clienti
// =============================================

const Clients = (() => {
  let viewMode = 'active';
  const alertCategories = {
    packages: 'Pacchetti e residui',
    schedule: 'Programmazione',
    renewals: 'Rinnovi',
    payments: 'Pagamenti',
  };
  function parseDate(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function fmtDate(dateStr) {
    const d = parseDate(dateStr);
    return d ? d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' }) : '—';
  }

  function todayStr() {
    return dateToStr(new Date());
  }

  function frequencyPerWeek(value) {
    const raw = String(value || '').toLowerCase();
    const n = parseInt((raw.match(/\d+/) || ['0'])[0], 10);
    if (n > 0) return n;
    if (raw.includes('bisettimanale')) return 0.5;
    if (raw.includes('mensile')) return 0.25;
    return null;
  }

  function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
  }

  function dateToStr(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function getPackageMetrics(client, appointments = State.getAppointments()) {
    const today = todayStr();
    const clientAppts = appointments
      .filter(a => Array.isArray(a.clientIds) && a.clientIds.includes(client.id))
      .filter(a => Services.serviceUsesPackageSessions(a.serviceId))
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));

    const cycleContext = Services.getPackageCycleContext(client, clientAppts);
    const serviceMetrics = Services.getClientSessionMetrics(client, null, clientAppts, cycleContext);
    const activeAppts = clientAppts
      .filter(a => a.status !== 'annullato')
      .filter(a => Services.appointmentInCurrentPackageCycle(a, client, cycleContext));
    return formatPackageMetrics(client, serviceMetrics, {
      next: activeAppts.find(a => a.date >= today && a.status === 'prenotato'),
      lastDone: [...activeAppts].reverse().find(a => a.status === 'fatto'),
      lastDoneLifetime: [...clientAppts].reverse().find(a => a.status === 'fatto'),
      lastPlanned: activeAppts.at(-1)?.date,
    });
  }

  function formatPackageMetrics(client, serviceMetrics, dates) {
    const completed = serviceMetrics.completed;
    const scheduled = serviceMetrics.scheduled;
    const noShow = serviceMetrics.noShow;
    const total = serviceMetrics.total;
    const pkgs = Array.isArray(client.packageTypes) ? client.packageTypes : (client.packageType ? [client.packageType] : []);
    const hasPackage = pkgs.length > 0;
    const storedRemaining = serviceMetrics.storedRemaining;
    const computedRemaining = serviceMetrics.computedRemaining;
    const residualMismatch = total > 0 && Math.abs(storedRemaining - computedRemaining) > 0;
    const remaining = serviceMetrics.remaining;
    const toSchedule = serviceMetrics.toSchedule;
    const plannedTotal = serviceMetrics.plannedTotal;
    const overPlanned = serviceMetrics.overPlanned;
    const ledger = typeof PackageLedger !== 'undefined' ? PackageLedger.parse(client) : { cycles: [] };
    const ledgerCurrent = !ledger.parseError && ledger.cycles.length ? PackageLedger.currentCycle(ledger) : null;
    const finance = typeof PackageLedger !== 'undefined'
      ? PackageLedger.cycleFinancial(ledgerCurrent || {
          amount: client.importo || 0,
          openingPaidAmount: String(client.statoPagamento || '').toLowerCase() === 'pagato' ? Number(client.importo || 0) : 0,
          payments: [],
        })
      : { total: Number(client.importo || 0), paid: 0, balance: Number(client.importo || 0), status: client.statoPagamento || 'Da pagare' };
    const pctDone = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
    const asDate = value => typeof value === 'string' ? { date: value } : value ?? undefined;
    const next = asDate(dates.next);
    const lastDone = asDate(dates.lastDone);
    const lastDoneLifetime = asDate(dates.lastDoneLifetime);
    const freq = frequencyPerWeek(client.packageFrequency);

    let projectedEnd = dates.lastPlanned || '';
    if (!projectedEnd && remaining > 0 && freq) {
      const start = parseDate(client.packageStart) || new Date();
      const weeks = Math.ceil(remaining / freq);
      projectedEnd = dateToStr(addDays(start, weeks * 7));
    }

    const alertDetails = [];
    const addAlert = (category, id, label, explanation, solution, action, actionLabel) =>
      alertDetails.push({ category, id, label, explanation, solution, action, actionLabel });
    if (hasPackage && total <= 0) addAlert('packages', 'missing-total', 'Sessioni totali mancanti',
      'Il cliente ha un pacchetto, ma non è indicato un numero valido di sedute acquistate. Il residuo non può essere verificato.',
      'Controlla il pacchetto acquistato e imposta le sessioni totali in “Modifica pacchetto”. Non usare le sedute dello storico come totale del ciclo attuale.', 'edit', 'Apri Modifica pacchetto');
    if (serviceMetrics.needsCycleSetup) addAlert('packages', 'cycle', 'Conferma il ciclo corrente',
      'È stato rilevato un rinnovo precedente, ma la separazione del ciclo corrente dallo storico deve ancora essere confermata.',
      'Nel quadro pacchetto verifica la data di inizio e le sedute acquistate, poi usa “Conferma separazione”. Se i dati non corrispondono al pacchetto acquistato, correggili prima di confermare.', 'lessons', 'Verifica il ciclo');
    if (residualMismatch) addAlert('packages', 'residual', `Residuo da riallineare: salvato ${storedRemaining}, corretto ${computedRemaining}`,
      `Il residuo salvato (${storedRemaining}) è diverso da quello calcolato dalle sedute e dalle rettifiche del ciclo (${computedRemaining}).`,
      'Verifica prima il ciclo, gli stati delle sedute e le eventuali assenze scalate o rettifiche nel quadro pacchetto. Se il conteggio è corretto, nella lista Clienti usa “Allinea residuo”.', 'lessons', 'Controlla sedute e residuo');
    if (total > 0 && remaining <= 2 && remaining > 0) addAlert('renewals', 'almost-finished', 'Pacchetto quasi finito',
      `Restano ${remaining} sedute da utilizzare nel ciclo corrente. È un promemoria per organizzare la prosecuzione.`,
      'Concorda con il cliente se proseguire. Controlla il rinnovo previsto nel quadro pacchetto oppure prepara il rinnovo da “Pagamenti e rinnovo”. Confermare il rinnovo non equivale a registrare un incasso.', 'finance', 'Apri pagamenti e rinnovo');
    if (toSchedule > 0) addAlert('schedule', 'to-schedule', `${toSchedule} da programmare`,
      `${toSchedule} sedute del residuo del ciclo non sono ancora coperte da prenotazioni.`,
      'Controlla prima se ci sono appuntamenti già in agenda fuori dal ciclo. Nel quadro pacchetto puoi includerli, quando consentito, oppure usare “Genera mancanti”. Per la coppia PT 1:2 verifica entrambi i partecipanti prima di programmare.', 'lessons', 'Apri la programmazione');
    if (overPlanned > 0) addAlert('schedule', 'over-planned', `${overPlanned} oltre pacchetto`,
      `Il conteggio delle sedute consumate e programmate supera di ${overPlanned} il totale acquistato nel ciclo.`,
      'Controlla le singole sedute, gli stati e il ciclo associato. Correggi eventuali duplicati o prenotazioni errate; se le sedute appartengono a un rinnovo, verifica il rinnovo prima di intervenire. Non aumentare il totale senza riscontro del pacchetto acquistato.', 'lessons', 'Verifica le singole sedute');
    if (remaining > 0 && !next) addAlert('schedule', 'no-next', 'Nessun prossimo appuntamento',
      'Ci sono sedute residue, ma nessuna prenotazione del ciclo corrente da oggi in avanti.',
      'Concorda la prossima data con il cliente e prenotala dal quadro pacchetto. Verifica anche eventuali lezioni rimaste “Prenotato” in date passate. Se il percorso è in pausa, l’avviso può restare come promemoria.', 'lessons', 'Controlla gli appuntamenti');
    if (total > 0 && completed >= total) addAlert('renewals', 'completed', 'Pacchetto completato',
      'Le sedute segnate come fatte nel ciclo hanno raggiunto il totale acquistato. È un’informazione sulla conclusione del pacchetto.',
      'Se il cliente prosegue, verifica il rinnovo previsto o prepara quello successivo. Se non prosegue, usa “Non rinnova” per conservarlo nello storico. Controlla separatamente gli eventuali pagamenti aperti.', 'finance', 'Apri pagamenti e rinnovo');
    if (!(typeof App !== 'undefined' && App.isPortalPtMode?.()) && finance.balance > 0) {
      addAlert('payments', 'payment', `Pagamento aperto: ${new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(finance.balance)}`,
        'Il valore del ciclo non risulta interamente coperto dagli incassi registrati o associati. L’avviso descrive il saldo presente nel gestionale.',
        'In “Pagamenti” controlla gli incassi del ciclo e il riscontro con Scadenze. Se il pagamento è già in Scadenze, associalo al ciclo; altrimenti registra soltanto l’incasso effettivamente ricevuto. Una fattura o la conferma di un rinnovo non attestano un pagamento.', 'finance', 'Verifica i pagamenti');
    }
    const alerts = alertDetails.map(alert => alert.label);

    return {
      total,
      hasPackage,
      completed,
      scheduled,
      plannedTotal,
      noShow,
      lifetimeCompleted: serviceMetrics.lifetimeCompleted,
      previousCompleted: serviceMetrics.previousCompleted,
      remaining,
      storedRemaining,
      computedRemaining,
      residualMismatch,
      toSchedule,
      overPlanned,
      pctDone,
      next,
      lastDone,
      lastDoneLifetime,
      projectedEnd,
      cycleStart: serviceMetrics.cycleStart,
      cyclePersisted: serviceMetrics.cyclePersisted,
      needsCycleSetup: serviceMetrics.needsCycleSetup,
      finance,
      alerts,
      alertDetails,
    };
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function clientDisplay(client) {
    const name = [client.nome, client.cognome].filter(Boolean).join(' ');
    return typeof App !== 'undefined' && typeof App._agendaPerson === 'function'
      ? App._agendaPerson(client.id, false, name) : escapeHtml(name);
  }

  function clientArgument(clientId) {
    return `decodeURIComponent('${encodeURIComponent(String(clientId)).replace(/'/g, '%27')}')`;
  }

  function alertButton(client, alert) {
    return `<button type="button" class="package-alert-button" onclick="event.stopPropagation();Clients.openAlerts(${clientArgument(client.id)},'${alert.id}')" aria-label="${escapeHtml(alert.label)}: spiegazione e possibili soluzioni">${escapeHtml(alert.label)} ⓘ</button>`;
  }

  function visibleAlertClients() {
    const clients = typeof App !== 'undefined' && App.visibleClients ? App.visibleClients(State.getClients()) : State.getClients();
    return clients.filter(client => client.active !== false);
  }

  function packageSummary(client) {
    const summaries = typeof SupabaseSync === 'undefined' ? null : SupabaseSync.dashboardSnapshot?.()?.packages;
    if (!summaries || !Object.hasOwn(summaries, client.id)) return null;
    const entry = summaries[client.id];
    return formatPackageMetrics(client, entry.metrics, entry.dates);
  }

  function collectPackageMetrics(clients) {
    if (typeof SupabaseSync !== 'undefined' && SupabaseSync.dashboardSnapshot?.()) {
      return clients.map(client => ({ client, metrics: packageSummary(client) }));
    }
    const appointmentsByClient = Services.indexPackageAppointments(State.getAppointments());
    return clients.map(client => ({ client, metrics: getPackageMetrics(client, appointmentsByClient.get(client.id) ?? []) }));
  }

  function alertClientCount(count) {
    return `${count} ${count === 1 ? 'cliente' : 'clienti'}`;
  }

  function openAlertSummary() {
    const items = collectPackageMetrics(visibleAlertClients()).filter(({ metrics }) => metrics?.alertDetails.length);
    const sections = Object.entries(alertCategories).map(([category, label]) => {
      const clients = items.map(({ client, metrics }) => ({
        client,
        alerts: metrics.alertDetails.filter(alert => alert.category === category),
      })).filter(({ alerts }) => alerts.length);
      if (!clients.length) return '';
      return `<section class="package-alert-category" aria-label="${label}">
        <div class="package-alert-category-header"><h4>${label}</h4><small>${alertClientCount(clients.length)}</small></div>
        <ul class="package-alert-category-clients" role="list">
          ${clients.map(({ client, alerts }) => `<li><strong class="package-alert-client">${clientDisplay(client)}</strong><div class="package-alert-tags">${alerts.map(alert => alertButton(client, alert)).join('')}</div></li>`).join('')}
        </ul>
      </section>`;
    }).join('');
    UI.openModal(`<div class="modal-header"><h3>Alert gestione</h3><button class="modal-close" aria-label="Chiudi" onclick="UI.closeModal()">×</button></div>
      <div class="modal-body package-alert-guide">${sections
        ? `<p>${alertClientCount(items.length)} con avvisi. Seleziona un alert per leggere le possibili azioni.</p>${sections}`
        : '<p>Nessun pacchetto richiede attenzione.</p>'}</div>`);
  }

  function openAlerts(clientId, alertId = '') {
    const client = visibleAlertClients().find(client => client.id === clientId);
    if (!client || !App.guardPackageManagement(clientId)) return;
    const details = (packageSummary(client) ?? getPackageMetrics(client)).alertDetails.filter(alert => !alertId || alert.id === alertId);
    const ptMode = App.isPortalPtMode();
    UI.openModal(`<div class="modal-header"><div><h3>Spiegazioni e soluzioni</h3><p class="modal-subtitle">${escapeHtml(`${client.nome} ${client.cognome}`)}</p></div><button class="modal-close" aria-label="Chiudi" onclick="UI.closeModal()">×</button></div>
      <div class="modal-body package-alert-guide"><p>Gli avvisi si aggiornano in base ai dati registrati. Alcuni sono promemoria e non richiedono una correzione.</p>
      ${details.map(alert => `<section><h4>${escapeHtml(alert.label)}</h4><p><strong>Cosa significa</strong><br>${escapeHtml(alert.explanation)}</p><p><strong>Cosa puoi fare</strong><br>${escapeHtml(alert.solution)}</p>
        ${ptMode && alert.action === 'finance'
          ? '<p>Per gestire rinnovi, pagamenti o archiviazione rivolgiti alla Direzione.</p>'
          : `<button type="button" class="btn" onclick="Clients.openAlertAction(${clientArgument(client.id)},'${alert.id}')">${escapeHtml(alert.actionLabel)}</button>`}
        ${ptMode && alert.id === 'residual' ? '<p>Chiedi alla Direzione l’eventuale riallineamento del residuo.</p>' : ''}</section>`).join('') || '<p>Questo avviso non è più presente. Ricontrolla la situazione aggiornata del cliente.</p>'}</div>
      <div class="modal-footer"><button class="btn-ghost" onclick="UI.closeModal()">Chiudi</button></div>`);
  }

  function openAlertAction(clientId, alertId) {
    const client = visibleAlertClients().find(client => client.id === clientId);
    if (!client || !App.guardPackageManagement(clientId)) return;
    const alert = (packageSummary(client) ?? getPackageMetrics(client)).alertDetails.find(alert => alert.id === alertId);
    if (!alert) return openAlerts(clientId);
    if (alert.action === 'finance' && !App.guardStudioManagement()) return;
    if (alert.action === 'edit') App.openEditPackage(clientId);
    else if (alert.action === 'finance') App._openPackageFinance(clientId);
    else App.openPackageOverview(clientId);
  }

  function historyStatus(client) {
    const status = String(client?.statoAbbonamento || client?.stato_abbonamento || '').trim();
    if (!status || (client?.active === false && status.toLowerCase() === 'attivo')) return 'Archiviato';
    return status;
  }

  function historyDate(client) {
    const notes = String(client?.notes || '');
    const matches = [...notes.matchAll(/\[(?:NON RINNOVA|CLIENTE ELIMINATO)\s+(\d{4}-\d{2}-\d{2})\]/gi)];
    return matches.length ? matches[matches.length - 1][1] : '';
  }

  function setView(mode) {
    viewMode = mode === 'history' ? 'history' : 'active';
    render();
  }

  function renderManagementSummary(entries) {
    const activePackages = entries.filter(x => x.metrics.hasPackage);
    const sessionsLeft = activePackages.reduce((sum, x) => sum + x.metrics.remaining, 0);
    const toSchedule = activePackages.reduce((sum, x) => sum + x.metrics.toSchedule, 0);
    const alerts = entries.filter(x => x.metrics.alerts.length);
    const finance = typeof PackageLedger !== 'undefined'
      ? PackageLedger.summary(entries.map(({ client }) => client))
      : { expected: 0, collected: 0, outstanding: 0 };
    const money = value => new Intl.NumberFormat('it-IT', {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
    }).format(Number(value || 0));
    const showFinance = !(typeof App !== 'undefined' && App.isPortalPtMode?.());

    return `
      <div class="client-management-grid">
        <div class="client-kpi">
          <span>Pacchetti attivi</span>
          <strong>${activePackages.length}</strong>
        </div>
        <div class="client-kpi">
          <span>Sessioni residue</span>
          <strong>${sessionsLeft}</strong>
        </div>
        <div class="client-kpi">
          <span>Da programmare</span>
          <strong>${toSchedule}</strong>
        </div>
        <button type="button" class="client-kpi client-alert-summary ${alerts.length ? 'client-kpi-alert' : ''}" onclick="Clients.openAlertSummary()" aria-label="Alert gestione: ${alerts.length} clienti, apri spiegazioni e soluzioni">
          <span>Alert gestione</span>
          <strong>${alerts.length}</strong>
          <small>Clienti con avvisi · vedi dettagli</small>
        </button>
      </div>
      ${showFinance ? `
      <details class="client-finance-disclosure">
        <summary>Guadagni e pagamenti</summary>
        <div class="client-finance-grid">
        <div class="client-kpi">
          <span>Valore cicli</span>
          <strong>${money(finance.expected)}</strong>
        </div>
        <div class="client-kpi">
          <span>Incassato</span>
          <strong>${money(finance.collected)}</strong>
        </div>
        <div class="client-kpi ${finance.outstanding > 0 ? 'client-kpi-alert' : ''}">
          <span>Da incassare</span>
          <strong>${money(finance.outstanding)}</strong>
        </div>
        </div>
      </details>` : ''}`;
  }

  function csvCell(value) {
    return `"${String(value ?? '').replace(/"/g, '""')}"`;
  }

  function exportPackagePayments(clientId = '') {
    if (typeof App !== 'undefined' && App.guardStudioManagement && !App.guardStudioManagement()) return;
    const clients = State.getClients().filter(client => !clientId || client.id === clientId);
    const rows = [];
    clients.forEach(client => {
      let ledger;
      try {
        ledger = PackageLedger.ensure(client, {
          total: Number(client.sessionsTotal || 0),
          cycleStart: client.packageCycleStart || client.packageStart || '',
        });
      } catch (_) {
        return;
      }
      ledger.cycles.forEach((cycle, cycleIndex) => {
        const finance = PackageLedger.cycleFinancial(cycle);
        const payments = Array.isArray(cycle.payments) && cycle.payments.length ? cycle.payments : [null];
        payments.forEach(payment => rows.push([
          `${client.nome || ''} ${client.cognome || ''}`.trim(),
          client.id,
          cycleIndex + 1,
          cycle.voidedAt ? 'Rinnovo annullato' : (cycle.source === 'renewal' ? 'Rinnovo' : 'Importato'),
          cycle.id,
          cycle.startDate || '',
          cycle.createdAt || '',
          cycle.closedAt || '',
          cycle.voidedAt || '',
          cycle.voidReason || '',
          Number(cycle.sessionsTotal || 0),
          cycle.sessionsCompletedAtClose ?? '',
          cycle.frequency || '',
          Array.isArray(cycle.days) ? cycle.days.join(', ') : '',
          cycle.time || '',
          cycle.operatorId || '',
          finance.total.toFixed(2),
          finance.paid.toFixed(2),
          finance.balance.toFixed(2),
          cycle.voidedAt ? 'Annullato' : finance.status,
          payment?.id || '',
          payment?.kind || '',
          payment?.date || '',
          payment ? (
            payment.kind === 'storno'
              ? -Math.abs(Number(payment.amount || 0))
              : Number(payment.amount || 0)
          ).toFixed(2) : '',
          payment?.method || '',
          payment?.note || cycle.note || '',
        ]));
      });
    });
    const headers = [
      'Cliente', 'ID cliente', 'N. ciclo', 'Tipo ciclo', 'ID ciclo', 'Data inizio',
      'Creato il', 'Chiuso il', 'Annullato il', 'Motivo annullamento', 'Sedute acquistate', 'Sedute fatte alla chiusura',
      'Frequenza', 'Giorni', 'Orario', 'ID PT ciclo',
      'Valore ciclo', 'Incassato ciclo', 'Saldo ciclo', 'Stato pagamento',
      'ID movimento', 'Tipo movimento', 'Data movimento', 'Importo movimento', 'Metodo', 'Nota',
    ];
    const csv = '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(';')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `neacea-rinnovi-pagamenti-${clientId || 'tutti'}-${todayStr()}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    UI.showToast(`${rows.length} righe esportate`, 'success');
  }

  function renderHistorySummary(entries) {
    const notRenewed = entries.filter(({ client }) => historyStatus(client) === 'Non rinnova').length;
    const otherArchived = entries.length - notRenewed;
    const completed = entries.reduce((sum, item) => sum + item.metrics.lifetimeCompleted, 0);
    return `
      <div class="client-management-grid client-history-summary">
        <div class="client-kpi"><span>Clienti nello storico</span><strong>${entries.length}</strong></div>
        <div class="client-kpi"><span>Non rinnovano</span><strong>${notRenewed}</strong></div>
        <div class="client-kpi"><span>Altri archiviati</span><strong>${otherArchived}</strong></div>
        <div class="client-kpi"><span>Lezioni conservate</span><strong>${completed}</strong></div>
      </div>`;
  }

  function renderDashboardAlerts(limit = 6) {
    const items = collectPackageMetrics(visibleAlertClients())
      .filter(x => x.metrics.alerts.length)
      .sort((a, b) => b.metrics.alerts.length - a.metrics.alerts.length || a.metrics.remaining - b.metrics.remaining)
      .slice(0, limit);

    if (!items.length) {
      return '<p class="empty-state">Nessun pacchetto richiede attenzione</p>';
    }

    return items.map(({ client, metrics }) => `
      <div class="package-alert-row" onclick="Calendar.switchView('clients')">
        <div>
          <div class="package-alert-name">${clientDisplay(client)}</div>
          <div class="package-alert-meta">
            Ciclo: ${metrics.completed}/${metrics.total || '—'} fatte · ${metrics.remaining} residue · ${metrics.lifetimeCompleted} complessive
          </div>
        </div>
        <div class="package-alert-tags">
          ${metrics.alertDetails.slice(0, 2).map(alert => alertButton(client, alert)).join('')}
          <button type="button" class="btn-ghost btn-sm" onclick="event.stopPropagation();Clients.openAlerts(${clientArgument(client.id)})">Spiegazioni e soluzioni (${metrics.alerts.length})</button>
        </div>
      </div>
    `).join('');
  }

  let clientSearch = '';

  function filterClientRows(panel) {
    const normalize = value => String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('it-IT');
    const query = normalize(clientSearch.trim()).split(/\s+/).filter(Boolean);
    let matches = 0;
    panel.querySelectorAll('[data-client-search-row]').forEach(row => {
      const searchable = normalize(row.querySelector('[data-client-name]').textContent + ' ' + row.cells[1].textContent);
      row.hidden = !query.every(word => searchable.includes(word));
      if (!row.hidden) matches++;
    });
    const empty = panel.querySelector('#calendarClientSearchEmpty');
    empty.hidden = matches > 0;
    empty.textContent = query.length ? 'Nessun cliente corrisponde alla ricerca.' : 'Nessun cliente in questa vista.';
  }

  function render() {
    const panel = document.getElementById('view-clients');
    if (!panel) return;
    const oldSearch = document.getElementById('calendarClientSearch');
    const selection = oldSearch && document.activeElement === oldSearch
      ? [oldSearch.selectionStart, oldSearch.selectionEnd] : null;
    const ptMode = typeof App !== 'undefined' && App.isPortalPtMode?.();
    const allClients = typeof App !== 'undefined' && App.visibleClients
      ? App.visibleClients(State.getClients())
      : State.getClients();
    const listed = allClients.filter(CalendarClientDirectory.listed);
    const activeClients = listed.filter(CalendarClientDirectory.active);
    const historyClients = listed.filter(client => !CalendarClientDirectory.active(client));
    const showingHistory = viewMode === 'history';
    const clients = collectPackageMetrics(showingHistory ? historyClients : activeClients);

    panel.innerHTML = `
      <div class="view-header">
        <div>
          <div class="eyebrow">${ptMode ? 'Pacchetti assegnati' : 'Anagrafica'}</div>
          <div class="page-title">${showingHistory ? 'Storico <em>clienti</em>' : (ptMode ? 'I miei <em>clienti</em>' : 'Clienti <em>attivi</em>')}</div>
        </div>
        <div class="client-header-actions">
          ${ptMode ? '' : '<a class="btn" href="consenso/registro.html">Registro consensi PT</a>'}
          ${ptMode ? '' : '<button class="btn" onclick="Clients.exportPackagePayments()">Esporta rinnovi e pagamenti</button>'}
          <div class="client-view-tabs" role="group" aria-label="Vista clienti">
            <button class="client-view-tab ${showingHistory ? '' : 'active'}" onclick="Clients.setView('active')">Attivi <span>${activeClients.length}</span></button>
            <button class="client-view-tab ${showingHistory ? 'active' : ''}" onclick="Clients.setView('history')">Storico <span>${historyClients.length}</span></button>
          </div>
        </div>
      </div>
      ${showingHistory ? renderHistorySummary(clients) : renderManagementSummary(clients)}
      <div class="card client-table-card">
        <div class="calendar-client-search">
          <label for="calendarClientSearch">Cerca cliente</label>
          <input class="form-input" id="calendarClientSearch" type="search" autocomplete="off" placeholder="Nome, email o telefono">
        </div>
        <p id="calendarClientSearchEmpty" class="empty-state" role="status" hidden>Nessun cliente corrisponde alla ricerca.</p>
        <div class="calendar-client-results">
        <table class="data-table client-data-table" role="table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Contatti</th>
              <th>Pacchetto</th>
              <th>Frequenza</th>
              <th>Sessioni</th>
              <th>Gestione</th>
              <th>Azioni</th>
            </tr>
          </thead>
          <tbody>
            ${clients.map(({ client: c, metrics }) => {
              const pkgs = Array.isArray(c.packageTypes) ? c.packageTypes : (c.packageType ? [c.packageType] : []);
              const services = [...new Set(pkgs.flatMap(p => CONFIG.PACKAGE_SERVICE_MAP[p]||[]))]
                .map(id => CONFIG.SERVICES[id])
                .filter(Boolean);
              const svcColor = services[0]?.color || '#94A3B8';
              const remainingPct = metrics.total ? Math.round((metrics.remaining / metrics.total) * 100) : 0;
              return `
              <tr data-client-search-row role="row" class="${showingHistory ? 'row-inactive row-history' : ''}" onclick="${showingHistory || ptMode || (typeof App !== 'undefined' && App.isSummaryCalendar?.()) ? `App.openPackageOverview('${c.id}')` : `App.openEditClient('${c.id}')`}">
                <td>
                  <div class="op-name-cell">
                    <span class="op-avatar" style="background:${svcColor}">${escapeHtml((String(c.nome || '').charAt(0) + String(c.cognome || '').charAt(0)).toLocaleUpperCase('it-IT'))}</span>
                    <div>
                      <div data-client-name style="font-weight:600">${clientDisplay(c)}</div>
                      ${showingHistory?'':`<a class="btn-ghost btn-sm" onclick="event.stopPropagation()" href="https://pt.neacea.com/integratori/#sale=p%3A${encodeURIComponent(c.id)}" target="_blank" rel="noopener noreferrer">Integratori</a>`}
                    </div>
                  </div>
                </td>
                <td class="text-muted" style="font-size:0.8rem">
                  ${c.email ? `<div>${c.email}</div>` : ''}
                  ${c.telefono ? `<div>${c.telefono}</div>` : ''}
                </td>
                <td>
                  ${pkgs.length
                    ? pkgs.map(p => `<span class="role-tag" style="font-size:10px">${p}</span>`).join(' ')
                    : '<span class="text-muted">—</span>'}
                </td>
                <td class="text-muted" style="font-size:0.8rem">${c.packageFrequency || '—'}</td>
                <td>
                  ${metrics.total ? `
                    <div class="sessions-cell">
                      <span class="sessions-count ${metrics.remaining <= 2 ? 'sessions-low' : ''}">${metrics.remaining}/${metrics.total}</span>
                      <div class="sessions-bar-wrap">
                        <div class="sessions-bar" style="width:${remainingPct}%;background:${remainingPct < 20 ? '#DC2626' : remainingPct < 50 ? '#F59E0B' : '#16A34A'}"></div>
                      </div>
                      <span class="session-mini">${metrics.completed} fatte nel ciclo · ${metrics.lifetimeCompleted} complessive</span>
                    </div>` : (metrics.hasPackage ? `
                    <div class="sessions-cell sessions-missing">
                      <span class="sessions-count sessions-low">Da impostare</span>
                      <span class="session-mini">${metrics.completed} fatte nel ciclo · ${metrics.lifetimeCompleted} complessive</span>
                    </div>` : '<span class="text-muted">—</span>')}
                </td>
                <td>
                  ${showingHistory ? `
                  <div class="client-history-status" onclick="event.stopPropagation();App.openPackageOverview('${c.id}')">
                    <span class="client-history-badge">${historyStatus(c)}</span>
                    <strong>${metrics.lifetimeCompleted} lezioni complessive</strong>
                    <div class="text-muted">Ultima svolta: ${fmtDate(metrics.lastDoneLifetime?.date)}</div>
                    <div class="text-muted">Spostato nello storico: ${fmtDate(historyDate(c))}</div>
                  </div>` : `
                  <div class="package-status" onclick="event.stopPropagation();App.openPackageOverview('${c.id}')">
                    <div>${metrics.scheduled} programmate · ${metrics.toSchedule} da pianificare</div>
                    <div class="text-muted">Ciclo corrente: ${fmtDate(metrics.cycleStart)} · storico precedente: ${metrics.previousCompleted} fatte</div>
                    ${metrics.overPlanned ? `<div class="text-muted" style="font-size:0.72rem;color:#DC2626">In calendario: ${metrics.plannedTotal}/${metrics.total} · ${metrics.overPlanned} lezioni oltre pacchetto</div>` : ''}
                    <div class="text-muted">Prossima: ${fmtDate(metrics.next?.date)} · Fine stimata: ${fmtDate(metrics.projectedEnd)}</div>
                    ${metrics.needsCycleSetup ? `
                      <div class="text-muted" style="font-size:0.72rem;color:#B45309">
                        Rinnovo precedente rilevato: conferma una volta il pacchetto corrente per separarlo definitivamente dallo storico.
                      </div>
                      <button class="btn-icon-sm" title="Conferma il ciclo corrente" onclick="event.stopPropagation();App._confirmCurrentPackageCycle('${c.id}')">
                        Conferma ciclo
                      </button>` : ''}
                    ${metrics.residualMismatch ? `
                      <div class="text-muted" style="font-size:0.72rem">
                        Residuo salvato nel cliente: ${metrics.storedRemaining} · residuo corretto dagli appuntamenti fatti: ${metrics.computedRemaining}
                      </div>
                      <button class="btn-icon-sm" title="Aggiorna il residuo del cliente al valore corretto" onclick="event.stopPropagation();Clients.alignResidual('${c.id}')">
                        Allinea residuo
                      </button>` : ''}
                    ${metrics.alerts.length ? `<div class="package-alerts">${metrics.alertDetails.map(alert => alertButton(c, alert)).join('')}</div>` : ''}
                  </div>`}
                </td>
                <td>
                  <div class="person-actions" onclick="event.stopPropagation()">
                    <button class="btn" title="Quadro pacchetto" onclick="event.stopPropagation();App.openPackageOverview('${c.id}')">Pacchetto</button>
                    ${!showingHistory?`<button class="btn" type="button" title="Apri la prossima seduta del ciclo" data-next="${escapeHtml(metrics.next?.id||'')}" data-date="${escapeHtml(metrics.next?.date||'')}" onclick="event.stopPropagation();if(this.dataset.next)App.openDetail(this.dataset.next);else Calendar.switchView('day',this.dataset.date)" ${metrics.next?.date?'':'disabled'}>Prossima${metrics.next?.date?'':' · assente'}</button>
                    ${typeof App!=="undefined"&&App.canManageStudioData?.()?`<button type="button" class="btn" onclick="ExpectedRenewals.open(false,'${c.id}')">Rinnovo</button>`:''}`:''}
                    <details><summary>Altre azioni</summary>
                     ${showingHistory?'':`<button class="btn" type="button" onclick="event.stopPropagation();App.openNewAppointment(null,'${c.id}')" title="Nuovo appuntamento">Nuovo appuntamento</button>`}
                     <button class="btn" title="Consenso informato" onclick="event.stopPropagation();window.open('consenso/?cliente=${encodeURIComponent(c.id)}','_blank')">Consenso informato</button>
                     ${ptMode?'':showingHistory?`<button class="btn" title="Riattiva cliente" onclick="event.stopPropagation();Clients.reactivate('${c.id}')">Riattiva cliente</button>`:`
                     <button class="btn" title="Modifica anagrafica" onclick="event.stopPropagation();App.openEditClient('${c.id}')">Modifica anagrafica</button><button class="btn" title="Trasferisci cliente a un altro PT" onclick="event.stopPropagation();App.openTransferClient('${c.id}')">Trasferisci a un PT</button>
                     <div class="risk-actions"><button class="btn archive" title="Sospendi pacchetto: conserva le lezioni residue" onclick="event.stopPropagation();Clients.suspend('${c.id}')">Sospendi pacchetto</button><button class="btn archive" title="Non rinnova: interrompi il prossimo pacchetto" onclick="event.stopPropagation();Clients.markNotRenewing('${c.id}')">Non rinnova</button><button class="btn danger" title="Elimina cliente" onclick="event.stopPropagation();Clients.confirmDelete('${c.id}')">Elimina cliente</button></div>`}
                    </details>
                  </div>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
        </div>
      </div>
    `;
    const search = document.getElementById('calendarClientSearch');
    if (!search) return;
    search.value = clientSearch;
    search.addEventListener('input', () => {
      clientSearch = search.value;
      filterClientRows(panel);
    });
    filterClientRows(panel);
    if (selection) {
      search.focus({ preventScroll: true });
      search.setSelectionRange(...selection);
    }
  }

  async function moveToHistory(clientId, options) {
    if (typeof App !== 'undefined' && App.isSummaryCalendar?.()) return App.withCalendarHistory(() => moveToHistory(clientId, options));
    if (typeof App !== 'undefined' && App.guardStudioManagement && !App.guardStudioManagement()) return;
    if (typeof App !== 'undefined' && App.guardPortalEdit && !App.guardPortalEdit('client', clientId)) return;
    const clients = State.getClients();
    const idx = clients.findIndex(c => c.id === clientId);
    if (idx === -1) return;

    const client = clients[idx];
    const name = `${client.nome || ''} ${client.cognome || ''}`.trim() || 'questo cliente';
    const today = todayStr();
    const appointments = State.getAppointments();
    const futureAppointments = appointments.filter(appt =>
      appt.date >= today &&
      appt.status === 'prenotato' &&
      Array.isArray(appt.clientIds) &&
      appt.clientIds.includes(clientId)
    );
    const affectedLabel = futureAppointments.length === 1
      ? '1 prenotazione futura sarà annullata o aggiornata'
      : `${futureAppointments.length} prenotazioni future saranno annullate o aggiornate`;
    const ok = confirm(options.status==='Non rinnova' ? `${options.question} ${name}?\n\nSaranno liberate soltanto le prenotazioni del rinnovo. Le sedute e i recuperi ancora dovuti del pacchetto attuale restano in agenda, con giorni e orari già concordati. Presenze e pagamenti restano invariati.` : `${options.question} ${name}?\n\n${affectedLabel}, senza creare recuperi automatici. Pacchetto, pagamenti e lezioni residue saranno conservati e recuperabili alla riattivazione. Le sedute future PT 1:2 saranno annullate per la coppia, senza consumare lezioni. Negli altri gruppi verrà rimosso solo questo cliente. Le sedute già chiuse e le ore maturate dai PT resteranno nello storico e nel riepilogo ore.`);
    if (!ok) return;

    const archivedClient = {
      active: false,
      statoAbbonamento: options.status,
      expectedAppointments: futureAppointments,
    };
    const clientSync = await SupabaseSync.archiveClient(client, archivedClient);
    if (clientSync?.error) {
      UI.showToast(clientSync.error, 'error');
      return;
    }

    State.saveClients(State.getClients().map(item => item.id === clientId ? clientSync : item));
    viewMode = clientSync.active === false ? 'history' : 'active';
    UI.closeModal();
    render();
    const suffix = futureAppointments.length ? ` · ${futureAppointments.length} prenotazioni aggiornate` : '';
    UI.showToast(options.status==='Non rinnova'?`${name}: rinnovo interrotto, residui conservati in agenda`:`${name} spostato nello storico${suffix}`, 'success');
  }

  function suspend(clientId) {
    return moveToHistory(clientId, {question:'Sospendere il pacchetto di',status:'Ibernato'});
  }

  function markNotRenewing(clientId) {
    return moveToHistory(clientId, {
      question: 'Confermi che non rinnova',
      marker: 'NON RINNOVA',
      status: 'Non rinnova',
    });
  }

  async function reactivate(clientId) {
    if (typeof App !== 'undefined' && App.isSummaryCalendar?.()) return App.withCalendarHistory(() => reactivate(clientId));
    if (typeof App !== 'undefined' && App.guardStudioManagement && !App.guardStudioManagement()) return;
    if (typeof App !== 'undefined' && App.guardPortalEdit && !App.guardPortalEdit('client', clientId)) return;
    const clients = State.getClients();
    const idx = clients.findIndex(c => c.id === clientId);
    if (idx === -1) return;
    const client = clients[idx];
    if ((client.packageTypes || []).includes('PT 1:2')) {
      if (typeof ClientReactivation === 'undefined') return UI.showToast('Ricarica il Calendario per scegliere la coppia da riattivare', 'error');
      return ClientReactivation.open(clientId);
    }
    const name = `${client.nome || ''} ${client.cognome || ''}`.trim() || 'questo cliente';
    if (!confirm(`Riattivare ${name} con lo stesso pacchetto e le lezioni residue?\n\nStorico, ore svolte e pagamenti resteranno invariati. Le prenotazioni annullate non verranno ricreate: potrai riprogrammare le lezioni residue.`)) return;
    const result = await SupabaseSync.reactivateClient(client);
    if (result?.error) {
      UI.showToast('Cliente non riattivato: ' + result.error, 'error');
      return;
    }
    State.saveClients(State.getClients().map(item => item.id === clientId ? result : item));
    viewMode = 'active';
    UI.closeModal();
    render();
    UI.showToast(`${name} riattivato con lo stesso pacchetto e le lezioni residue`, 'success');
    App.openPackageOverview(clientId);
  }

  function toggleActive(clientId) {
    const client = State.getClients().find(item => item.id === clientId);
    return client?.active === false ? reactivate(clientId) : markNotRenewing(clientId);
  }

  async function confirmDelete(clientId) {
    if (typeof App !== 'undefined' && App.guardStudioManagement && !App.guardStudioManagement()) return;
    if (typeof App !== 'undefined' && App.guardPortalEdit && !App.guardPortalEdit('client', clientId)) return;
    return moveToHistory(clientId, {
      question: 'Eliminare dal calendario',
      marker: 'CLIENTE ELIMINATO',
      status: 'Eliminato',
    });
  }

  function alignResidual(clientId) {
    if (typeof App !== 'undefined' && App.isSummaryCalendar?.()) return App.withCalendarHistory(() => alignResidual(clientId));
    if (typeof App !== 'undefined' && App.guardPackageManagement && !App.guardPackageManagement(clientId)) return;
    const clients = State.getClients();
    const idx = clients.findIndex(c => c.id === clientId);
    if (idx === -1) return;

    const metrics = getPackageMetrics(clients[idx]);
    clients[idx] = {
      ...clients[idx],
      sessionsRemaining: metrics.computedRemaining,
      sessions_remaining: metrics.computedRemaining,
      notes: typeof App !== 'undefined' && App._withPtAudit
        ? App._withPtAudit(clients[idx].notes, 'residuo pacchetto allineato')
        : clients[idx].notes,
    };
    State.saveClients(clients);
    SupabaseSync.pushClient(clients[idx]);
    if (CONFIG.SHEETS.enabled) Sheets.pushClient(clients[idx]);
    render();
    UI.showToast('Residuo allineato al calendario', 'success');
  }

  return {
    render,
    setView,
    toggleActive,
    markNotRenewing,
    suspend,
    reactivate,
    confirmDelete,
    alignResidual,
    getPackageMetrics,
    historyStatus,
    renderDashboardAlerts,
    openAlertSummary,
    openAlerts,
    openAlertAction,
    exportPackagePayments,
  };
})();
