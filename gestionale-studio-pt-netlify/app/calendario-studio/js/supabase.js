// Sincronizzazione Supabase per calendario, clienti e operatori.

const SUPABASE_URL = 'https://cdywqyqqmjhgkzwrrixc.supabase.co';
const SUPABASE_KEY = 'sb_publishable_x55VTWLsaSYprArqVIluDQ_oUg3RO24';

const SupabaseSync = (() => {
  let dashboard = null;
  function url(table, query = '') {
    return SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/' + table + query;
  }

  async function request(table, { method = 'GET', query = '', body = null, headers = {} } = {}) {
    if(method==='GET' && typeof window!=='undefined' && window.NeaceaPrivateData?.supports(table)) {try{return await window.NeaceaPrivateData.read(table,query);}catch(e){return {error:e.message,status:401};}}
    if (method !== 'GET' && typeof window !== 'undefined' && window.CalendarAudit && ['appointments','clients','operators','operator_availability','rpc/calendar_save_appointment'].includes(table)) {
      return window.CalendarAudit.write(table, { method, query, body });
    }
    if (method !== 'GET' && table === 'operator_availability') return {error:'Gateway audit non disponibile: disponibilità non salvata'};
    const endpoint = url(table, query);
    const r = await fetch(url(table, query), {
      method,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + SUPABASE_KEY,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      const error = await r.text();
      console.warn('[SupabaseSync] richiesta non riuscita', { table, method, query, status: r.status, error });
      return { error, status: r.status, table, method, query, endpoint };
    }
    if (r.status === 204) return null;
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  // Conserva la decorrenza anche negli schemi storici senza data_conferma.
  function cycleStartFromNotes(notes) {
    return String(notes || '').match(/\[CICLO-PACCHETTO\s+(\d{4}-\d{2}-\d{2})\]/i)?.[1] || '';
  }

  function clientNotesWithCycle(c) {
    const notes = String(c.notes || '');
    const start = c.packageCycleStart ?? c.package_cycle_start ?? cycleStartFromNotes(notes);
    const clean = notes.replace(/\n?\[CICLO-PACCHETTO\s+\d{4}-\d{2}-\d{2}\]/gi, '').trim();
    return [clean, start ? `[CICLO-PACCHETTO ${String(start).slice(0, 10)}]` : ''].filter(Boolean).join('\n');
  }

  function clientFromDb(r) {
    return {
      id: r.id,
      nome: r.nome || '',
      cognome: r.cognome || '',
      email: r.email || '',
      telefono: r.telefono || '',
      nascita: r.nascita || null,
      sesso: r.sesso || '',
      codiceFiscale: r.codice_fiscale || '',
      documento: r.documento || '',
      indirizzo: r.indirizzo || '',
      contattoEmergenza: r.contatto_emergenza || '',
      serverUpdatedAt: r.updated_at || null,
      clientGroup: ['regular','occasional'].includes(r.client_group) ? r.client_group : null,
      ptPartnerId: r.pt_partner_id || null,
      orarioPreferito: r.orario_preferito || '',
      packageTypes: Array.isArray(r.package_types) ? r.package_types : [],
      packageFrequency: r.package_frequency || r.sessioni_pref || '',
      sessionsTotal: r.sessions_total || 0,
      sessionsRemaining: r.sessions_remaining || 0,
      giorniSettimana: Array.isArray(r.giorni_settimana) ? r.giorni_settimana : [],
      packageStart: r.package_start || r.data_inizio || '',
      packageCycleStart: cycleStartFromNotes(r.notes) || r.data_conferma || '',
      acquisitionStart: r.data_inizio || '',
      notes: r.notes || '',
      ptAssegnato: r.pt_assegnato || null,
      tipoServizio: r.tipo_servizio || '',
      tipoAbbonamento: r.tipo_abbonamento || '',
      statoAbbonamento: r.stato_abbonamento || '',
      statoPagamento: r.stato_pagamento || '',
      importo: r.importo || 0,
      obiettivo: r.obiettivo || '',
      professione: r.professione || '',
      come: r.come || '',
      motivazione: r.motivazione || null,
      active: r.active !== false,
    };
  }

  function clientToDb(c) {
    return {
      id: c.id,
      nome: c.nome || '',
      cognome: c.cognome || '',
      email: c.email || '',
      telefono: c.telefono || '',
      nascita: c.nascita || null,
      sesso: c.sesso || '',
      codice_fiscale: c.codiceFiscale || c.codice_fiscale || '',
      documento: c.documento || '',
      indirizzo: c.indirizzo || '',
      contatto_emergenza: c.contattoEmergenza || c.contatto_emergenza || '',
      pt_partner_id: c.ptPartnerId || null,
      package_types: Array.isArray(c.packageTypes) ? c.packageTypes : [],
      package_frequency: c.packageFrequency || '',
      sessions_total: parseInt(c.sessionsTotal) || 0,
      sessions_remaining: parseInt(c.sessionsRemaining) || 0,
      giorni_settimana: Array.isArray(c.giorniSettimana) ? c.giorniSettimana : [],
      package_start: c.packageStart || null,
      data_conferma: c.packageCycleStart || c.package_cycle_start || null,
      notes: clientNotesWithCycle(c),
      ...(c.ptAssegnato !== undefined || c.pt_assegnato !== undefined
        ? { pt_assegnato: c.ptAssegnato || c.pt_assegnato || null }
        : {}),
      tipo_servizio: c.tipoServizio || c.tipo_servizio || '',
      tipo_abbonamento: c.tipoAbbonamento || c.tipo_abbonamento || '',
      stato_abbonamento: c.statoAbbonamento || c.stato_abbonamento || '',
      stato_pagamento: c.statoPagamento || c.stato_pagamento || '',
      importo: Number(c.importo || 0),
      obiettivo: c.obiettivo || '',
      professione: c.professione || '',
      come: c.come || '',
      motivazione: c.motivazione ? parseInt(c.motivazione, 10) : null,
      active: c.active !== false,
      updated_at: new Date().toISOString(),
    };
  }

  function operatorFromDb(r) {
    return {
      id: r.id,
      nome: r.nome || '',
      cognome: r.cognome || '',
      email: r.email || '',
      nascita: r.nascita || null,
      roles: Array.isArray(r.roles) ? r.roles : [],
      color: r.color || '#2563EB',
      active: r.active !== false,
    };
  }

  function appointmentFromDb(r) {
    return {
      id: r.id,
      serviceId: r.service_id,
      clientIds: Array.isArray(r.client_ids) ? r.client_ids : [],
      operatorId: r.operator_id || null,
      date: r.date,
      startTime: String(r.start_time || '').slice(0, 5),
      durationMin: r.duration_min || 60,
      bufferMin: r.buffer_min || 0,
      status: r.status || 'prenotato',
      notes: r.notes || '',
      createdAt: r.created_at ? new Date(r.created_at).getTime() : null,
      updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : null,
    };
  }

  const DAY_INDEX = { 'Domenica': 0, 'Lunedi': 1, 'Lunedì': 1, 'Martedi': 2, 'Martedì': 2, 'Mercoledi': 3, 'Mercoledì': 3, 'Giovedi': 4, 'Giovedì': 4, 'Venerdi': 5, 'Venerdì': 5, 'Sabato': 6 };

  function localDateStr(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function parseLocalDate(value) {
    const parts = String(value || localDateStr(new Date())).split('-').map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  }

  function serviceIdForClient(client) {
    const pkgs = Array.isArray(client.packageTypes) ? client.packageTypes : [];
    if (pkgs.includes('PT 1:1')) return 'pt11';
    if (pkgs.includes('PT 1:2')) return 'pt12';
    if (pkgs.includes('Circuit')) return 'circuit';
    if (pkgs.includes('Valutazioni') || pkgs.includes('Visbody')) return 'visbody';
    if (pkgs.includes('Baiobit')) return 'baiobit';
    return null;
  }

  function nextPackageDates(start, giorni, count) {
    const wanted = new Set((giorni || []).map(day => DAY_INDEX[day]).filter(day => day !== undefined));
    if (!wanted.size || !count) return [];
    const out = [];
    const d = parseLocalDate(start);
    for (let guard = 0; out.length < count && guard < 370; guard += 1) {
      if (wanted.has(d.getDay())) out.push(localDateStr(d));
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  async function ensurePackageAppointments(clients) {
    const current = State.getAppointments();
    const created = [];

    clients.forEach(client => {
      if (client.active === false) return;
      const pkgs = Array.isArray(client.packageTypes) ? client.packageTypes : [];
      const total = Number(client.sessionsTotal || 0);
      const days = Array.isArray(client.giorniSettimana) ? client.giorniSettimana : [];
      const trainingServiceId = serviceIdForClient(client);

      const existingTraining = current.filter(appt =>
        appt.status !== 'annullato' &&
        Array.isArray(appt.clientIds) &&
        appt.clientIds.includes(client.id) &&
        appt.serviceId === trainingServiceId
      );

      if (trainingServiceId && !pkgs.includes('PT 1:2') && total && days.length) {
        const missing = Math.max(0, total - existingTraining.length);
        const usedDates = new Set(existingTraining.map(appt => appt.date));
        const dates = nextPackageDates(client.packageStart, days, total + existingTraining.length)
          .filter(date => !usedDates.has(date))
          .slice(0, missing);
        const service = CONFIG.SERVICES[trainingServiceId] || CONFIG.SERVICES.pt11;

        dates.forEach(date => {
          created.push({
            id: State.genId('a'),
            serviceId: trainingServiceId,
            clientIds: [client.id],
            operatorId: client.ptAssegnato || null,
            date,
            startTime: '09:00',
            durationMin: service.durationMin || 60,
            bufferMin: service.bufferMin ?? CONFIG.defaultBufferMin ?? 10,
            status: 'prenotato',
            notes: 'Programmazione generata dal pacchetto',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        });
      }

      if (pkgs.includes('Nutrizione')) {
        const hasNutrition = current.concat(created).some(appt =>
          appt.status !== 'annullato' &&
          Array.isArray(appt.clientIds) &&
          appt.clientIds.includes(client.id) &&
          (appt.serviceId === 'nutrizione' || appt.serviceId === 'check')
        );
        if (!hasNutrition) {
          const service = CONFIG.SERVICES.nutrizione;
          created.push({
            id: State.genId('a'),
            serviceId: 'nutrizione',
            clientIds: [client.id],
            operatorId: null,
            date: client.packageStart || localDateStr(new Date()),
            startTime: '10:30',
            durationMin: service.durationMin || 60,
            bufferMin: service.bufferMin ?? CONFIG.defaultBufferMin ?? 10,
            status: 'prenotato',
            notes: 'Visita nutrizionale generata dal pacchetto',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      }
    });

    if (!created.length) return;
    State.saveAppointments([...current, ...created].sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`)));
    await Promise.all(created.map(pushAppointment));
  }

  function appointmentToDb(a) {
    return {
      id: a.id,
      service_id: a.serviceId,
      client_ids: a.clientIds || [],
      operator_id: a.operatorId || null,
      date: a.date,
      // PostgreSQL returns HH:MM:SS. Pair validation compares this field
      // before casting: HH:MM must not turn an attendance edit into a move.
      start_time: /^\d{2}:\d{2}$/.test(a.startTime) ? `${a.startTime}:00` : a.startTime,
      duration_min: parseInt(a.durationMin) || 60,
      buffer_min: parseInt(a.bufferMin) || 0,
      status: a.status || 'prenotato',
      notes: a.notes || '',
      updated_at: new Date().toISOString(),
    };
  }

  // Complete read-only snapshot; independent from the agenda's local cache.
  async function pullClientJourney() {
    async function allRows(table) {
      const rows=[];let cursor='';
      while(true) {
        const batch=await request(table,{query:'?select=*&order=id.asc&limit=500'+(cursor?'&id=gt.'+encodeURIComponent(cursor):'')});
        if(batch?.error || !Array.isArray(batch)) throw Error('Storico clienti non disponibile');
        if(!batch.length)return rows;
        const last=String(batch.at(-1).id||'');
        if(!last || last<=cursor) throw Error('Paginazione dello storico non confermata');
        rows.push(...batch);cursor=last;
      }
    }
    const [clients,appointments]=await Promise.all([allRows('clients'),allRows('appointments')]);
    return {clients:clients.map(clientFromDb),appointments:appointments.map(appointmentFromDb)};
  }

  async function readAll(table, query) {
    const rows = [], limit = 500;
    for (let offset = 0; ; offset += limit) {
      const page = await request(table, { query: query + `&limit=${limit}&offset=${offset}` });
      if (page?.error) return page;
      if (!Array.isArray(page)) return { error: 'Lettura completa non confermata: ' + table };
      rows.push(...page);
      if (page.length < limit) return rows;
    }
  }

  function applyRows(rows, convert, get, save) {
    if (!Array.isArray(rows)) return false;
    const next = rows.map(convert);
    if (get && JSON.stringify(get()) === JSON.stringify(next)) return false;
    save(next);
    return true;
  }

  async function packagePage(table, filter, limit, offset) {
    const query = new URLSearchParams({ ...filter, limit, offset });
    const result = await window.NeaceaPrivateData.read(table, '?' + query);
    if (Array.isArray(result)) return null;
    if (result?.version !== 1 || !Array.isArray(result.rows)) throw Error('Risposta pacchetti non valida.');
    return result.rows;
  }

  async function pullDashboard(day) {
    if (typeof window === 'undefined' || !window.NeaceaPrivateData?.read) return null;
    const packagesRead = (async () => {
      let firstPage;
      try {
        firstPage = await packagePage('calendar_package_summaries', { day }, 500, 0);
      } catch (error) {
        if (!dashboard && error.message === 'read_not_supported') return null;
        throw error;
      }
      if (firstPage === null && !dashboard) return null;
      if (!firstPage) throw Error('Riepilogo pacchetti non disponibile.');
      const rows = [...firstPage];
      for (let offset = 500, previous = firstPage; previous.length === 500; offset += 500) {
        previous = await packagePage('calendar_package_summaries', { day }, 500, offset);
        if (!previous) throw Error('Riepilogo pacchetti incompleto.');
        rows.push(...previous);
      }
      return rows;
    })();
    const [allPackages, operators, appointments] = await Promise.all([
      packagesRead,
      readAll('operators', '?select=*&active=eq.true&order=cognome.asc,nome.asc,id.asc'),
      readAll('appointments', '?select=*&order=date.asc,start_time.asc,id.asc&date=eq.' + day),
    ]);
    if (allPackages === null) return null;
    if (![operators, appointments].every(Array.isArray)) throw Error('Agenda non disponibile.');
    if (allPackages.some(entry => !entry.client?.id || !Number.isFinite(entry.metrics?.total) || !entry.dates)) {
      throw Error('Riepilogo pacchetti non valido.');
    }
    const clients = allPackages.map(entry => entry.client)
      .sort((a,b) => Number(b.active !== false) - Number(a.active !== false) ||
        String(a.cognome || '').localeCompare(String(b.cognome || ''), 'it') ||
        String(a.nome || '').localeCompare(String(b.nome || ''), 'it') || a.id.localeCompare(b.id));
    const next = {
      date: day,
      clients: clients.map(clientFromDb),
      operators: operators.map(operatorFromDb),
      appointments: appointments.map(appointmentFromDb),
      packages: Object.fromEntries(allPackages.map(({client, metrics, dates}) => [client.id, {metrics, dates}])),
    };
    const changed = JSON.stringify(next) !== JSON.stringify(dashboard);
    if (changed) {
      applyRows(clients, clientFromDb, State.getClients, State.saveClients);
      applyRows(operators, operatorFromDb, State.getOperators, State.saveOperators);
      State.showAgenda(next.appointments);
      dashboard = next;
    }
    return { changed };
  }

  async function pullClientHistory(clientId, offset = 0) {
    const pageSize = 50;
    const rows = await packagePage('calendar_client_history', { client: clientId }, pageSize + 1, offset);
    if (!rows) throw Error('Storico cliente non disponibile.');
    return { appointments: rows.slice(0, pageSize).map(appointmentFromDb), more: rows.length > pageSize };
  }

  async function pullAll({ dashboardDate, onDashboard, requireComplete = false } = {}) {
    const clientsRead = readAll('clients', '?select=*&order=active.desc,cognome.asc,nome.asc,id.asc');
    const operatorsRead = readAll('operators', '?select=*&active=eq.true&order=cognome.asc,nome.asc,id.asc');
    const appointmentQuery = '?select=*&order=date.asc,start_time.asc,id.asc';
    const appointmentsRead = readAll('appointments', appointmentQuery);
    let loading = true;
    if (onDashboard && /^\d{4}-\d{2}-\d{2}$/.test(dashboardDate)) {
      // The day is for display only. Keep the complete history as the source for actions and package totals.
      const todayRead = readAll('appointments', appointmentQuery + '&date=eq.' + dashboardDate);
      void Promise.all([clientsRead, operatorsRead, todayRead]).then(([clients, operators, appointments]) => {
        if (!loading || ![clients, operators, appointments].every(Array.isArray)) return;
        onDashboard({
          date: dashboardDate,
          clients: clients.map(clientFromDb),
          operators: operators.map(operatorFromDb),
          appointments: appointments.map(appointmentFromDb),
        });
      }).catch(error => console.warn('[Supabase] agenda iniziale non disponibile:', error));
    }
    const [clients, operators, appointments] = await Promise.all([clientsRead, operatorsRead, appointmentsRead])
      .finally(() => { loading = false; });
    if (requireComplete || dashboard) {
      const incomplete = [clients, operators, appointments].find(rows => !Array.isArray(rows));
      if (incomplete) throw Error(incomplete.error || 'Lettura iniziale non completata.');
    }
    const wasDashboard = dashboard !== null;
    if (wasDashboard) {
      State.showAgenda(null);
      dashboard = null;
    }
    const results = [
      applyRows(clients, clientFromDb, State.getClients, State.saveClients),
      applyRows(operators, operatorFromDb, State.getOperators, State.saveOperators),
      applyRows(appointments, appointmentFromDb, State.getAppointments, State.saveAppointments),
    ];
    const changed = wasDashboard || results.some(Boolean);
    localStorage.setItem('neacea_last_sync', new Date().toISOString());
    return { changed };
  }

  async function reactivatePair(plan) {
    const result=await CalendarAudit.call('reactivate_pair',plan);
    if(result?.error)return result;
    const ids=[plan.clientId,plan.partnerId];
    if(result?.mode!=='reactivate_pair'||result.requestId!==plan.requestId||!Array.isArray(result.clients)||result.clients.length!==2
      || ids.some(id=>!result.clients.some(c=>c.id===id&&c.active===true&&c.pt_partner_id===ids.find(x=>x!==id)&&c.package_types?.includes('PT 1:2'))))return {error:'Riattivazione non confermata: aggiorna il Calendario.'};
    for(const id of ids){
      const rows=await request('clients',{query:'?select=*&id=eq.'+encodeURIComponent(id)});
      if(!Array.isArray(rows)||rows.length!==1||rows[0].active!==true||rows[0].pt_partner_id!==ids.find(x=>x!==id)||!rows[0].package_types?.includes('PT 1:2'))return {error:'Rilettura della coppia non confermata: riprova con la stessa selezione.'};
    }
    return result;
  }

  async function savePackageSchedule(plan, preview = false) {
    if (!window.CalendarAudit?.call) return {error:'Rientra dal Portale con una sessione verificata'};
    const result = await CalendarAudit.call('package_schedule', {...plan, preview,
      expectedAppointments: plan.expectedAppointments.map(a => { const row=appointmentToDb(a); delete row.updated_at; return row; })});
    if (result?.error) return result;
    const original = new Map(plan.expectedAppointments.map(a => [a.id,a]));
    if (result?.requestId !== plan.requestId || result.preview !== preview || !Array.isArray(result.appointments)
      || result.appointments.length !== original.size || new Set(result.appointments.map(a=>a.id)).size !== original.size
      || !Array.isArray(result.clients) || result.clients.length !== plan.clients.length
      || plan.clients.some(c=>!result.clients.some(x=>x.id===c.id))
      || result.appointments.some(a=>{
        const b=original.get(a.id);return !b || a.status!==b.status || a.service_id!==b.serviceId
          || a.operator_id!==b.operatorId || a.duration_min!==b.durationMin
          || JSON.stringify(a.client_ids)!==JSON.stringify(b.clientIds) || a.notes!==(b.notes||'')
          || !/^\d{4}-\d{2}-\d{2}$/.test(a.date||'') || !/^\d{2}:\d{2}/.test(a.start_time||'');
      })) return {error:'Conferma incompleta: aggiorna il Calendario prima di riprovare.'};
    const appointments=result.appointments.map(appointmentFromDb), clients=result.clients.map(clientFromDb);
    if (!preview) {
      const saved=new Map(appointments.map(a=>[a.id,a]));
      State.saveAppointments(State.getAppointments().map(a=>saved.get(a.id)||a));
      const confirmed=new Map(clients.map(c=>[c.id,c]));
      State.saveClients(State.getClients().map(c=>confirmed.get(c.id)||c));
    }
    return {appointments,clients,warnings:result.warnings||[],requestId:result.requestId};
  }

  async function regeneratePtSchedule(plan, preview) {
    const result = await CalendarAudit.call('regenerate_pt_schedule', { ...plan, preview });
    if (result?.error) return result;
    if (result?.requestId !== plan.requestId || result.preview !== preview ||
      !/^[0-9a-f]{32}$/.test(result.previewToken || '') || (!preview && result.previewToken !== plan.previewToken) ||
      !Array.isArray(result.appointments) || !result.appointments.length ||
      !Array.isArray(result.replaced) || !Array.isArray(result.warnings) || !result.balances ||
      result.appointments.some(row => row.status !== 'prenotato' || !row.id || !row.client_ids?.includes(plan.clientId)) ||
      result.replaced.some(row => row.status !== (preview ? 'prenotato' : 'annullato') || !row.id)) {
      return {error:'Conferma incompleta: ricarica il Calendario prima di riprovare.'};
    }
    const appointments = result.appointments.map(appointmentFromDb);
    const replaced = result.replaced.map(appointmentFromDb);
    if (!preview) {
      const updated = new Map([...appointments, ...replaced].map(row => [row.id, row]));
      State.saveAppointments([...State.getAppointments().filter(row => !updated.has(row.id)), ...updated.values()]);
    }
    return { ...result, appointments, replaced };
  }

  async function joinPairSessions(plan, preview) {
    const expectedAppointments=plan.expectedAppointments.map(a=>{const row=appointmentToDb(a);delete row.updated_at;return row;});
    const result=await CalendarAudit.call('join_pair_sessions',{requestId:plan.requestId,clients:plan.clients,expectedAppointments,preview});
    if(result?.error)return result;
    const ids=plan.clients.map(c=>c.id);
    if(result?.mode!=='join_pair_sessions'||result.requestId!==plan.requestId||result.preview!==preview||result.appointments?.length!==expectedAppointments.length||result.clients?.length!==2||ids.some(id=>!result.clients.some(c=>c.id===id))||expectedAppointments.some(old=>!result.appointments.some(a=>a.id===old.id&&a.service_id==='pt12'&&a.status==='prenotato'&&a.date===old.date&&a.start_time.slice(0,5)===old.start_time.slice(0,5)&&a.operator_id===old.operator_id&&a.client_ids?.length===2&&ids.every(id=>a.client_ids.includes(id)))))return {error:'Conferma incompleta: ricarica per verificare le sedute condivise'};
    if(!preview){
      for(const old of expectedAppointments){const rows=await request('appointments',{query:'?select=*&id=eq.'+encodeURIComponent(old.id)});const saved=Array.isArray(rows)&&rows[0];const confirmed=result.appointments.find(a=>a.id===old.id);if(!saved||JSON.stringify(saved)!==JSON.stringify(confirmed)){
        // JSON property order is not part of the database row identity.
        if(!saved||Object.keys(confirmed).some(k=>JSON.stringify(saved[k])!==JSON.stringify(confirmed[k])))return {error:'Rilettura delle sedute non confermata: riprova senza cambiare selezione'};
      }}
    }
    return result;
  }

  async function correctPtSessions(changes) {
    if (!window.CalendarAudit?.call) return { error: 'Rientra dal Portale con una sessione verificata' };
    const result = await CalendarAudit.call('correct_pt_sessions', { changes });
    if (result?.error) return result;
    const ids = changes.flatMap(change => [change.before.id, ...(change.partner ? [change.partner.id] : [])]);
    if (!Array.isArray(result?.appointments) || result.appointments.length !== ids.length
      || ids.some(id => !result.appointments.some(a => a.id === id))) {
      return { error: 'Risposta incompleta: ricarica il calendario per verificare il salvataggio' };
    }
    const confirmed = changes.every(change => {
      const a = result.appointments.find(row => row.id === change.before.id);
      const expectedIds = [...change.before.client_ids, ...(change.partner?.client_ids || [])];
      const b = change.partner && result.appointments.find(row => row.id === change.partner.id);
      return a.service_id === change.serviceId && a.status === change.before.status
        && JSON.stringify(a.client_ids) === JSON.stringify(expectedIds)
        && (!change.partner || b?.status === 'annullato');
    });
    if (!confirmed) return { error: 'Correzione non confermata dal server: ricarica il calendario' };
    const saved = new Map(result.appointments.map(a => [a.id, appointmentFromDb(a)]));
    State.saveAppointments(State.getAppointments().map(a => saved.get(a.id) || a));
    return result;
  }

  function pairRenewalPatch(client) {
    const row = clientToDb(client);
    const keys = ['id','notes','package_frequency','giorni_settimana','package_start','data_conferma','sessions_total','sessions_remaining','importo','stato_pagamento','tipo_servizio'];
    return Object.fromEntries(keys.map(key => [key, row[key]]));
  }
  async function renewPtPair(plan) {
    const result = await CalendarAudit.call('renew_pt_pair', plan);
    if (result?.error) throw new Error(result.error);
    if (result?.requestId !== plan.requestId || result?.appointments?.length !== plan.appointments.length || result?.clients?.length !== 2 || plan.clients.some(c => !result.clients.some(r => r.id === c.id))) throw new Error('Conferma incompleta: ricarica per verificare il rinnovo');
    const saved = new Map(result.appointments.map(a => [a.id, appointmentFromDb(a)]));
    State.saveAppointments([...State.getAppointments().filter(a => !saved.has(a.id)), ...saved.values()]);
    const clients = new Map(result.clients.map(c => [c.id, clientFromDb(c)]));
    State.saveClients(State.getClients().map(c => clients.get(c.id) || c));
    return result;
  }

  async function planPairSolo(plan) {
    const result=await CalendarAudit.call('plan_pair_solo',plan);
    if(result?.error)throw new Error(result.error);
    if(result?.mode!=='pair_solo'||result.requestId!==plan.requestId||result.appointments?.length!==plan.appointments.length||result.clients?.length!==1||result.clients[0].id!==plan.clients[0].id||plan.appointments.some(a=>!result.appointments.some(r=>r.id===a.id&&r.service_id==='pt11'&&r.client_ids?.length===1&&r.client_ids[0]===plan.clients[0].id)))throw new Error('Conferma incompleta: ricarica per verificare i recuperi');
    const saved=new Map(result.appointments.map(a=>[a.id,appointmentFromDb(a)]));
    State.saveAppointments([...State.getAppointments().filter(a=>!saved.has(a.id)),...saved.values()]);
    const client=clientFromDb(result.clients[0]);
    State.saveClients(State.getClients().map(c=>c.id===client.id?client:c));
    return result;
  }

  function previewRecovery(before) {
    return CalendarAudit.call('preview_recovery', {expected: appointmentToDb(before)});
  }

  async function saveAppointmentAtomic(appt, before = null, confirmation) {
    const automaticRecovery = before && appt.status === 'annullato' && ['pt11','pt12','circuit'].includes(before.serviceId);
    const result = automaticRecovery ? await CalendarAudit.call('cancel_and_recover', {expected: appointmentToDb(before), confirmation}) : await request('rpc/calendar_save_appointment', {
      method: 'POST', body: { p_appointment: appointmentToDb(appt), p_expected: before ? appointmentToDb(before) : null },
    });
    if (result?.error) return result;
    const row = result?.appointment;
    const expectedClients = [...new Set([...(before?.clientIds || []), ...(appt.clientIds || [])])];
    if (!row || row.id !== appt.id || row.status !== appt.status || !Array.isArray(result.clients)
      || expectedClients.some(id => !result.clients.some(c => c.id === id))) {
      return { error: 'Conferma del salvataggio incompleta. Ricarica il calendario prima di riprovare.' };
    }
    if (automaticRecovery && (!result.recovery?.id || !['prenotato','fatto','noshow','annullato'].includes(result.recovery.status)
      || result.recovery.service_id !== before.serviceId || JSON.stringify(result.recovery.client_ids) !== JSON.stringify(before.clientIds)
      || !result.recovery.date || !result.recovery.start_time || !result.recovery.notes?.includes('[RECUPERO-DA ' + before.id + ']'))) {
      return {error:'Conferma del recupero incompleta. Ricarica il Calendario prima di riprovare.'};
    }
    if (automaticRecovery && confirmation && !confirmation.existing &&
      (result.recovery.date !== confirmation.date || result.recovery.start_time !== confirmation.time ||
       confirmation.moves.some(m => !result.renewal_appointments?.some(a =>
         a.id === m.id && a.date === m.date && a.start_time === m.time && a.status === 'prenotato')))) {
      return {error:'Date del recupero non confermate. Ricarica il Calendario.'};
    }
    const saved = appointmentFromDb(row);
    const recovery = result.recovery ? appointmentFromDb(result.recovery) : null;
    const renewalRows = Array.isArray(result.renewal_appointments) ? result.renewal_appointments.map(appointmentFromDb) : [];
    const changed = new Map([...renewalRows, saved, ...(recovery ? [recovery] : [])].map(a => [a.id,a]));
    State.saveAppointments([...State.getAppointments().filter(a => !changed.has(a.id)), ...changed.values()]);
    const clients = new Map(result.clients.map(c => [c.id, clientFromDb(c)]));
    State.saveClients(State.getClients().map(c => clients.get(c.id) || c));
    if(result.renewalState==='activated' && typeof UI!=='undefined')UI.showToast('Rinnovo attivato. Le sedute sono nel ciclo corrente.','success');
    return { appointment: saved, recovery, planningWarnings: result.planning_warnings || result.warnings || [], clients: [...clients.values()] };
  }

  async function pushAppointment(appt) {
    if (!appt) return;
    return request('appointments', {
      method: 'POST',
      query: '?on_conflict=id',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: appointmentToDb(appt),
    });
  }

  function getMissingColumns(error) {
    const text = String(error || '');
    const found = new Set();
    let match;
    const patterns = [
      /Could not find the '([^']+)' column/gi,
      /column "([^"]+)" of relation "clients" does not exist/gi,
      /record "new" has no field "([^"]+)"/gi,
    ];
    patterns.forEach(pattern => {
      while ((match = pattern.exec(text))) found.add(match[1]);
    });
    return Array.from(found);
  }

  function isClientSchemaError(error) {
    const text = String(error || '').toLowerCase();
    return text.includes('column') || text.includes('schema cache') || text.includes('has no field');
  }

  function isUpsertConflictError(error) {
    const text = String(error || '').toLowerCase();
    return text.includes('on conflict') || text.includes('unique or exclusion constraint');
  }

  function stripClientColumns(body, columns) {
    const next = { ...body };
    columns.forEach(column => delete next[column]);
    return next;
  }

  function postClient(body) {
    return request('clients', {
      method: 'POST',
      query: '?on_conflict=id',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body,
    });
  }

  function patchClient(body) {
    if (!body.id) return { error: 'ID cliente mancante per aggiornamento compatibile' };
    return request('clients', {
      method: 'PATCH',
      query: '?id=eq.' + encodeURIComponent(body.id),
      headers: { Prefer: 'return=minimal' },
      body,
    });
  }

  async function updateClientPackageFinance(client) {
    if (!client?.id) return { error: 'ID cliente mancante per il registro incassi' };
    const result = await request('clients', {
      method: 'PATCH',
      query: '?id=eq.' + encodeURIComponent(client.id),
      headers: { Prefer: 'return=representation' },
      body: {
        notes: client.notes || '',
        stato_pagamento: client.statoPagamento || client.stato_pagamento || 'Da pagare',
        importo: Number(client.importo || 0),
        updated_at: new Date().toISOString(),
      },
    });
    if (result?.error) return result;
    if (!Array.isArray(result) || result.length !== 1) {
      return { error: 'Cliente non trovato durante il salvataggio del registro incassi', status: 404 };
    }
    return result[0];
  }

  async function confirmClientPackageCycle(client) {
    if (!client?.id || !client.packageCycleStart) return { error: 'Cliente o decorrenza del ciclo mancante' };
    const body = {
      data_conferma: client.packageCycleStart,
      notes: clientNotesWithCycle(client),
      sessions_total: Number(client.sessionsTotal),
      sessions_remaining: Number(client.sessionsRemaining),
    };
    const save = () => request('clients', {
      method: 'PATCH',
      query: '?id=eq.' + encodeURIComponent(client.id),
      headers: { Prefer: 'return=representation' },
      body,
    });
    let result = await save();
    if (result?.error && getMissingColumns(result.error).includes('data_conferma')) {
      delete body.data_conferma;
      result = await save();
    }
    if (result?.error) return result;
    const row = Array.isArray(result) && result.length === 1 ? result[0] : null;
    if (!row || row.id !== client.id || cycleStartFromNotes(row.notes) !== String(client.packageCycleStart).slice(0, 10)
      || Number(row.sessions_total) !== body.sessions_total || Number(row.sessions_remaining) !== body.sessions_remaining) {
      return { error: 'Il server non ha confermato il salvataggio del ciclo' };
    }
    return clientFromDb(row);
  }

  async function saveClientEdit(previous, candidate) {
    const intended=clientToDb(candidate), original=previous?clientToDb(previous):null;
    if(original && Object.keys(intended).every(key=>key==='updated_at'||JSON.stringify(intended[key])===JSON.stringify(original[key]))) {
      const existing=await request('clients',{query:'?select=*&id=eq.'+encodeURIComponent(candidate.id)});
      return existing?.length===1?clientFromDb(existing[0]):{error:'Cliente non confermato dal server'};
    }
    if ((candidate.packageTypes || []).includes('PT 1:2')) {
      if (!candidate.ptPartnerId) return {error:'Seleziona il secondo cliente per PT 1:2'};
      const result=await CalendarAudit.call('save_pair_client',{client:clientToDb(candidate),expectedUpdatedAt:previous?.serverUpdatedAt||null});
      if(result?.error)return result;
      await pullAll();
      const row=Array.isArray(result)&&result.find(r=>r.id===candidate.id);
      return row?clientFromDb(row):{error:'Associazione non confermata dal server'};
    }

    if (!window.CalendarAudit?.write) return { error: 'Sessione audit non disponibile: rientra dal Portale' };
    const next = clientToDb(candidate), old = previous ? clientToDb(previous) : null;
    let result;
    if (!old) result = await pushClient(candidate);
    else {
      const patch = { id: candidate.id };
      for (const [key, value] of Object.entries(next)) {
        if (key === 'updated_at' || JSON.stringify(value) === JSON.stringify(old[key])) continue;
        patch[key] = value;
      }
      // Omitting unchanged counters protects a concurrent Fatto from a stale form.
      if (Object.keys(patch).length > 1) result = await patchClient(patch);
      else result = await request('clients', { query: '?select=*&id=eq.' + encodeURIComponent(candidate.id) });
    }
    if (result?.error) return result;
    const row = Array.isArray(result) && result.length === 1 ? result[0] : null;
    if (!row || row.id !== candidate.id || JSON.stringify(row.package_types || []) !== JSON.stringify(next.package_types)) return { error: 'Il server non ha confermato il pacchetto: ricarica e riprova' };
    return clientFromDb(row);
  }

  async function archiveClient(client, archived) {
    return changeClientLifecycle(client,'archive',archived.statoAbbonamento,archived.expectedAppointments||[]);
  }

  async function reactivateClient(client) {
    return changeClientLifecycle(client,'reactivate','Attivo',[]);
  }

  async function changeClientLifecycle(client,action,status,appointments) {
    const result=await CalendarAudit.call('client_lifecycle',{clientId:client.id,action,status,
      expectedUpdatedAt:client.serverUpdatedAt,expectedAppointments:appointments.map(appointmentToDb)});
    if(result?.error)return result;
    if(result?.client?.id!==client.id||(status==='Non rinnova'?typeof result.client.active!=='boolean':result.client.active!==(action==='reactivate'))||result.client.stato_abbonamento!==status||!Array.isArray(result.appointments))return {error:'Stato cliente non confermato: ricarica e verifica prima di riprovare'};
    // Independent read confirms persistence; a lost response can be retried safely.
    const rows=await request('clients',{query:'?select=*&id=eq.'+encodeURIComponent(client.id)});
    const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
    if(!row||row.active!==result.client.active||row.stato_abbonamento!==status)return {error:'Rilettura cliente non confermata: ricarica e verifica prima di riprovare'};
    const updates=new Map(result.appointments.map(a=>[a.id,appointmentFromDb(a)]));
    State.saveAppointments(State.getAppointments().map(a=>updates.get(a.id)||a));
    return clientFromDb(row);
  }

  async function pushClient(client) {
    if (!client) return;
    let body = clientToDb(client);
    let res = await postClient(body);
    if (!res?.error) return res;

    // Each retry removes only columns explicitly rejected by this database.
    // A broad legacy fallback also removed valid trainer/package fields.
    while (isClientSchemaError(res?.error)) {
      const missingColumns = getMissingColumns(res.error).filter(column => Object.hasOwn(body, column));
      if (!missingColumns.length) return res;
      body = stripClientColumns(body, missingColumns);
      res = await postClient(body);
      if (!res?.error) return res;
    }

    if (isUpsertConflictError(res?.error) || res?.status === 400) {
      const patchRes = await patchClient(body);
      if (!patchRes?.error) return patchRes;
    }

    return res;
  }

  async function saveClientAssignment(previous, candidate) {
    if (!previous?.id || candidate?.id !== previous.id) return { error: 'Cliente non valido' };
    const patch = { id: previous.id, pt_assegnato: candidate.ptAssegnato, notes: candidate.notes || '' };
    const result = await patchClient(patch);
    if (result?.error && result.status >= 400 && result.status < 500) return result;
    const rows = await request('clients', { query: '?select=*&id=eq.' + encodeURIComponent(previous.id) });
    const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    if (!row || row.id !== previous.id || row.pt_assegnato !== patch.pt_assegnato || row.notes !== patch.notes) {
      return { error: rows?.error || 'Il server non ha confermato il nuovo PT: ricarica e verifica prima di riprovare', mayHaveSaved: true };
    }
    return clientFromDb(row);
  }

  async function saveClientGroup(client, group) {
    if (!client?.id || ![null,'regular','occasional'].includes(group)) return { error: 'Gruppo cliente non valido' };
    const result = await window.CalendarAudit?.call?.('client_group', { clientId: client.id, group, expectedGroup: client.clientGroup || null });
    if (!result || result.error) return result || { error: 'Rientra dal Portale con una sessione verificata' };
    const rows = await request('clients', { query: '?select=*&id=eq.' + encodeURIComponent(client.id) });
    const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    if (!row || row.id !== client.id || (row.client_group || null) !== group) return { error: rows?.error || 'Gruppo non confermato: ricarica per verificare il salvataggio' };
    return clientFromDb(row);
  }

  async function pushOperator(operator) {
    if (!operator) return;
    return request('operators', {
      method: 'POST',
      query: '?on_conflict=id',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        id: operator.id,
        nome: operator.nome || '',
        cognome: operator.cognome || '',
        email: operator.email || '',
        nascita: operator.nascita || null,
        roles: Array.isArray(operator.roles) ? operator.roles : [],
        color: operator.color || '#2563EB',
        active: operator.active !== false,
        updated_at: new Date().toISOString(),
      },
    });
  }

  async function deleteAppointment(id) {
    return request('appointments', {
      method: 'DELETE',
      query: '?id=eq.' + encodeURIComponent(id),
      headers: { Prefer: 'return=minimal' },
    });
  }

  function availabilityFromDb(rows) {
    const data = {};
    (Array.isArray(rows) ? rows : []).forEach(row => {
      const opKey = row.operator_id || row.operator_key || '';
      const day = row.day_key || '';
      if (!opKey || !day) return;
      data[opKey] = data[opKey] || {};
      data[opKey][day] = {
        slots: Array.isArray(row.slots) ? row.slots : [],
        updatedAt: row.updated_at || '',
      };
    });
    return data;
  }

  async function pullOperatorAvailability() {
    const rows = await request('operator_availability', {
      query: '?select=operator_id,day_key,slots,updated_at&order=operator_id.asc,day_key.asc',
    });
    if (rows?.error) return rows;
    return availabilityFromDb(rows);
  }

  async function pushOperatorAvailability(data) {
    // Re-read before an explicit save. If comparison fails, do not write blindly.
    const remote = await pullOperatorAvailability();
    if (remote?.error) return remote;
    const normalize = slots => [...new Set((Array.isArray(slots) ? slots : [])
      .map(slot => String(slot).trim()).filter(Boolean))].sort();
    const rows = [];
    Object.entries(data || {}).forEach(([operatorId, days]) => {
      Object.entries(days || {}).forEach(([dayKey, value]) => {
        const slots = normalize(value?.slots);
        if (JSON.stringify(slots) === JSON.stringify(normalize(remote?.[operatorId]?.[dayKey]?.slots))) return;
        rows.push({
          operator_id: operatorId,
          day_key: dayKey,
          slots,
          updated_at: new Date().toISOString(),
        });
      });
    });
    if (!rows.length) return null;
    return request('operator_availability', {
      method: 'POST',
      query: '?on_conflict=operator_id,day_key',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: rows,
    });
  }

  async function pushLocalSnapshot() { return {success:false,error:'Sincronizzazione locale disabilitata'}; }

  return { joinPairSessions, reactivatePair, savePackageSchedule, regeneratePtSchedule, clientWriteRevision: '20261227-agenda-rinnovi-v1', pullAll, pullDashboard, pullClientHistory, dashboardSnapshot: () => dashboard, pullClientJourney, pairRenewalPatch, renewPtPair, planPairSolo, correctPtSessions, saveClientEdit, saveClientAssignment, saveClientGroup, archiveClient, reactivateClient, previewRecovery, saveAppointmentAtomic, pushAppointment, pushClient, confirmClientPackageCycle, updateClientPackageFinance, pushOperator, pushLocalSnapshot, deleteAppointment, ensurePackageAppointments, pullOperatorAvailability, pushOperatorAvailability };
})();
