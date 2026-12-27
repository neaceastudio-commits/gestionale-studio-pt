// Logica servizi/calendario condivisa, basata sullo State locale.

const Services = (() => {
  function localDateStr(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function getService(id) {
    return CONFIG.SERVICES[id] || null;
  }

  function timeToMin(time) {
    const [h, m] = String(time || '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function minToTime(total) {
    const h = Math.floor(total / 60);
    const m = total % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  function effectiveEnd(appt, includeBuffer = true) {
    const svc = getService(appt.serviceId);
    const duration = Number(appt.durationMin || svc?.durationMin || 60);
    const buffer = includeBuffer ? Number(appt.bufferMin ?? svc?.bufferMin ?? CONFIG.defaultBufferMin ?? 0) : 0;
    return timeToMin(appt.startTime) + duration + buffer;
  }

  function overlaps(a, b, includeBuffer = true) {
    if (!a || !b) return false;
    if (a.date && b.date && a.date !== b.date) return false;
    const aStart = timeToMin(a.startTime);
    const bStart = timeToMin(b.startTime);
    return aStart < effectiveEnd(b, includeBuffer) && bStart < effectiveEnd(a, includeBuffer);
  }

  function getClient(id) {
    return State.getClients().find(c => c.id === id) || null;
  }

  function getOperator(id) {
    return State.getOperators().find(o => o.id === id) || null;
  }

  function getActiveClientIds(appt, findClient = getClient) {
    if (!Array.isArray(appt?.clientIds)) return [];
    return appt.clientIds.filter(id => {
      const client = findClient(id);
      return !!client && client.active !== false;
    });
  }

  function isAppointmentVisible(appt, findClient = getClient) {
    if (!appt) return false;
    const svc = getService(appt.serviceId);
    if (svc?.isBlock) return true;
    // Closed work and charged absences belong to the history, even after archiving.
    if (['fatto','noshow'].includes(appt.status)) return true;
    return getActiveClientIds(appt, findClient).length > 0;
  }

  function getVisibleAppointment(appt, findClient = getClient) {
    if (!isAppointmentVisible(appt, findClient)) return null;
    const svc = getService(appt.serviceId);
    if (svc?.isBlock || ['fatto','noshow'].includes(appt.status)) return appt;
    const activeClientIds = getActiveClientIds(appt, findClient);
    return activeClientIds.length === (appt.clientIds || []).length
      ? appt
      : { ...appt, clientIds: activeClientIds };
  }

  function appointmentRoomLoad(appt, findClient = getClient) {
    const svc = getService(appt?.serviceId);
    if (!svc?.room) return 0;
    const configuredLoad = Number(svc.roomLoad || 0);
    if (svc.isGroup || Number(svc.maxClients || 1) > 1) {
      const count = appt.readOnly ? Number(appt.participantCount) : getActiveClientIds(appt, findClient).length;
      return Math.min(configuredLoad || count, count);
    }
    return configuredLoad;
  }

  function clientFullName(id) {
    const c = getClient(id);
    return c ? `${c.nome} ${c.cognome}`.trim() : id || '-';
  }

  function clientConflictLabel(id) {
    const c = getClient(id);
    if (c) {
      const name = `${c.nome} ${c.cognome}`.trim() || id || '-';
      return c.active === false ? `${name} (non attivo)` : name;
    }
    return `cliente non attivo/non caricato (${id || '-'})`;
  }

  function operatorFullName(id) {
    const o = getOperator(id);
    return o ? `${o.nome} ${o.cognome}`.trim() : '-';
  }

  function packageTypes(client) {
    if (Array.isArray(client.packageTypes)) return client.packageTypes;
    if (Array.isArray(client.package_types)) return client.package_types;
    if (client.packageType) return [client.packageType];
    return [];
  }

  function getCompatibleClients(serviceId) {
    const compatiblePkgs = Object.entries(CONFIG.PACKAGE_SERVICE_MAP)
      .filter(([, services]) => services.includes(serviceId))
      .map(([pkg]) => pkg);

    return State.getClients()
      .filter(c => c.active !== false)
      .map(c => {
        const pkgs = packageTypes(c);
        const compatible = compatiblePkgs.length === 0 || pkgs.some(p => compatiblePkgs.includes(p));
        return { ...c, _pkgs: pkgs, compatible };
      })
      .sort((a, b) => Number(b.compatible) - Number(a.compatible) || `${a.cognome} ${a.nome}`.localeCompare(`${b.cognome} ${b.nome}`));
  }

  function clientCanUseService(client, serviceId) {
    const compatiblePkgs = Object.entries(CONFIG.PACKAGE_SERVICE_MAP)
      .filter(([, services]) => services.includes(serviceId))
      .map(([pkg]) => pkg);
    if (!compatiblePkgs.length) return true;
    return packageTypes(client).some(pkg => compatiblePkgs.includes(pkg));
  }

  function serviceUsesPackageSessions(serviceOrId) {
    const svc = typeof serviceOrId === 'string' ? getService(serviceOrId) : serviceOrId;
    return !!svc && !svc.isBlock && !svc.isNutri && !svc.isValuation;
  }

  function extractAppointmentPackageCycle(appt) {
    const notes = String(appt?.notes || '');
    const explicit = notes.match(/\[CICLO-PACCHETTO\s+(\d{4}-\d{2}-\d{2})\]/i);
    if (explicit) return explicit[1];
    const renewals = [...notes.matchAll(/Rinnovo pacchetto da\s+(\d{4}-\d{2}-\d{2})/gi)];
    return renewals.length ? renewals[renewals.length - 1][1] : '';
  }

  function extractAppointmentPackageCycleId(appt) {
    return typeof PackageLedger !== 'undefined'
      ? PackageLedger.appointmentCycleId(appt?.notes)
      : (String(appt?.notes || '').match(/\[CICLO-PACCHETTO-ID\s+([a-zA-Z0-9_-]+)\]/i)?.[1] || '');
  }

  function indexPackageAppointments(appointments) {
    const byClient = new Map();
    for (const appointment of appointments) {
      if (!Array.isArray(appointment.clientIds) || !serviceUsesPackageSessions(appointment.serviceId)) continue;
      for (const id of new Set(appointment.clientIds)) {
        const entries = byClient.get(id);
        if (entries) entries.push(appointment);
        else byClient.set(id, [appointment]);
      }
    }
    return byClient;
  }

  function getPackageCycleContext(client, appointments) {
    if (!client?.id) return { start: '', id: '', legacy: true, persisted: false, inferredFromAppointment: false };
    const ledger = typeof PackageLedger !== 'undefined' ? PackageLedger.parse(client) : null;
    const currentLedgerCycle = ledger && !ledger.parseError ? PackageLedger.currentCycle(ledger) : null;
    const persistedStart = String(client.packageCycleStart || client.package_cycle_start || '').slice(0, 10);
    const appointmentStarts = (appointments ?? State.getAppointments())
      .filter(a => Array.isArray(a.clientIds) && a.clientIds.includes(client.id))
      .filter(a => serviceUsesPackageSessions(a.serviceId))
      .filter(a => !String(a.notes||'').includes('[RINNOVO-PREVISTO '))
      .map(extractAppointmentPackageCycle)
      .filter(Boolean)
      .sort();
    const inferredStart = appointmentStarts[appointmentStarts.length - 1] || '';
    const acquisitionStart = String(
      client.acquisitionStart || client.dataInizio || client.data_inizio || client.packageStart || ''
    ).slice(0, 10);
    return {
      start: currentLedgerCycle?.startDate || persistedStart || inferredStart || acquisitionStart,
      id: currentLedgerCycle?.id || '',
      legacy: currentLedgerCycle ? currentLedgerCycle.legacy === true : true,
      sessionAdjustment: (currentLedgerCycle?.sessionAdjustments || []).reduce((sum, entry) =>
        sum + (Number.isInteger(entry.sessions) && entry.sessions >= 0 ? entry.sessions : 0), 0),
      persisted: !!persistedStart,
      inferredFromAppointment: !persistedStart && !!inferredStart,
    };
  }

  function appointmentInCurrentPackageCycle(appt, client, cycleContext) {
    if (!appt || !client) return false;
    if(String(appt.notes||'').includes('[RINNOVO-PREVISTO ')) return false;
    const context = cycleContext ?? getPackageCycleContext(client);
    const participant = globalThis.PTSessionModel?.cycle(appt, client.id);
    if (participant) {
      if (context.id && participant.cycleId) return participant.cycleId === context.id;
      if (context.id && !context.legacy) return false;
      return !context.start || participant.start === context.start;
    }
    const appointmentCycle = extractAppointmentPackageCycle(appt);
    const appointmentCycleId = extractAppointmentPackageCycleId(appt);
    if (context.id && appointmentCycleId) return appointmentCycleId === context.id;
    // I cicli creati dal nuovo registro usano sempre un ID: una vecchia
    // seduta senza ID non puo' entrare per errore nel nuovo rinnovo.
    if (context.id && !context.legacy) return false;
    // Il collegamento esplicito al ciclo corrente sopravvive a un anticipo.
    // Per le sedute storiche senza collegamento corrente resta la regola per data.
    if (appointmentCycle && appointmentCycle === context.start) return true;
    if (context.persisted) return !context.start || String(appt.date || '') >= context.start;
    if (appointmentCycle) return !context.start || appointmentCycle === context.start;
    return !context.start || String(appt.date || '') >= context.start;
  }

  function getClientPackageAppointments(client, options = {}, appointments) {
    if (!client?.id) return [];
    const excludeAppointmentId = options.excludeAppointmentId || null;
    const includeCancelled = options.includeCancelled === true;
    return (appointments ?? State.getAppointments()).filter(a =>
      a.id !== excludeAppointmentId &&
      (includeCancelled || a.status !== 'annullato') &&
      Array.isArray(a.clientIds) &&
      a.clientIds.includes(client.id) &&
      serviceUsesPackageSessions(a.serviceId)
    );
  }

  function getClientSessionMetrics(client, excludeAppointmentId = null, appointments, existingCycleContext) {
    if (!client) {
      return { total: 0, rawTotal: 0, completed: 0, lifetimeCompleted: 0, previousCompleted: 0, scheduled: 0, remaining: 0, toSchedule: 0 };
    }

    const today = localDateStr(new Date());
    const rawTotal = Number(client.sessionsTotal ?? client.sessions_total ?? 0);
    const storedRemaining = Number(client.sessionsRemaining ?? client.sessions_remaining ?? 0);
    const history = appointments ?? State.getAppointments();
    const packageAppts = getClientPackageAppointments(client, { excludeAppointmentId }, history);
    const cycleContext = existingCycleContext ?? getPackageCycleContext(client, history);
    const currentAppts = packageAppts.filter(a => appointmentInCurrentPackageCycle(a, client, cycleContext));
    const participantStatus = a => globalThis.PTSessionModel?.status(a, client.id) || a.status;
    const completed = currentAppts.filter(a => participantStatus(a) === 'fatto').length;
    const chargedAbsences = currentAppts.filter(a => globalThis.PTSessionModel?.chargedAbsence(a, client.id)).length;
    const sessionAdjustment = cycleContext.sessionAdjustment || 0;
    const consumed = completed + chargedAbsences + sessionAdjustment;
    const scheduled = currentAppts.filter(a => participantStatus(a) === 'prenotato' && a.date >= today).length;
    const noShow = currentAppts.filter(a => participantStatus(a) === 'noshow').length;
    const lifetimeCompleted = packageAppts.filter(a => participantStatus(a) === 'fatto').length;
    const previousCompleted = Math.max(0, lifetimeCompleted - completed);
    let total = rawTotal;

    // I rinnovi creati dalle versioni precedenti sommavano il nuovo pacchetto
    // al totale storico. Finché il ciclo non viene confermato, ricaviamo il
    // totale corrente da residuo + fatte del ciclo e lo arrotondiamo solo per
    // i vecchi pacchetti chiaramente multipli di quattro.
    if (cycleContext.inferredFromAppointment && previousCompleted > 0 && rawTotal > 0) {
      const inferred = Math.max(consumed + scheduled, storedRemaining + consumed);
      let normalized = inferred;
      if (rawTotal % 4 === 0 && inferred > 0 && inferred < rawTotal && inferred % 4 !== 0) {
        normalized = Math.ceil(inferred / 4) * 4;
      }
      if (normalized > 0) total = Math.min(rawTotal, normalized);
    }

    const plannedTotal = consumed + scheduled;
    const remaining = total > 0 ? Math.max(0, total - consumed) : storedRemaining;
    const toSchedule = total > 0 ? Math.max(0, total - consumed - scheduled) : 0;
    const overPlanned = total > 0 ? Math.max(0, plannedTotal - total) : 0;

    return {
      total,
      rawTotal,
      completed,
      consumed,
      chargedAbsences,
      sessionAdjustment,
      lifetimeCompleted,
      previousCompleted,
      scheduled,
      noShow,
      plannedTotal,
      remaining,
      toSchedule,
      overPlanned,
      storedRemaining,
      computedRemaining: remaining,
      cycleStart: cycleContext.start,
      cyclePersisted: cycleContext.persisted,
      needsCycleSetup: cycleContext.inferredFromAppointment && !cycleContext.persisted,
    };
  }

  function opHasRole(op, svc) {
    if (!svc?.requiredRoles?.length) return true;
    const roles = Array.isArray(op.roles) ? op.roles : String(op.roles || '').split(',').map(r => r.trim());
    return svc.requiredRoles.some(r => roles.includes(r));
  }

  // Ogni elemento interseca già la proposta. Se due di loro si intersecano,
  // in quella frazione della fascia il trainer avrebbe tre sedute.
  function canShareTrainer(serviceId, conflicts) {
    return serviceId === 'pt11' && conflicts.length > 0 &&
      conflicts.every((a, i) => a.serviceId === 'pt11' &&
        !conflicts.slice(i + 1).some(b => overlaps(a, b, false)));
  }

  function getAvailableOperatorsForSlot(serviceId, date, startTime, durationMin, bufferMin, excludeId = null) {
    const svc = getService(serviceId);
    const tmp = { serviceId, date, startTime, durationMin, bufferMin };
    return State.getOperators().filter(o => o.active !== false).map(op => {
      const hasRole = opHasRole(op, svc);
      const conflicts = State.getAppointments().filter(a =>
        a.id !== excludeId &&
        a.status !== 'annullato' &&
        isAppointmentVisible(a) &&
        a.operatorId === op.id &&
        a.date === date &&
        overlaps(tmp, a, false)
      );
      const secondIndividual = canShareTrainer(serviceId, conflicts);
      return { ...op, hasRole, available: conflicts.length === 0 || secondIndividual, secondIndividual, conflicts };
    });
  }

  function autoAssignOperator(serviceId, date, startTime, durationMin, bufferMin, excludeId = null) {
    const ops = getAvailableOperatorsForSlot(serviceId, date, startTime, durationMin, bufferMin, excludeId);
    const best = ops.find(o => o.hasRole && o.available && !o.secondIndividual);
    return best ? best.id : null;
  }

  function getAppointmentsForDate(date, appointments = State.getAppointments(), findClient = getClient) {
    return appointments
      .filter(a => a.date === date && (typeof App === 'undefined' || !App.isPortalPtMode?.() || App.canViewAppointment(a)))
      .map(a => getVisibleAppointment(a, findClient))
      .filter(Boolean);
  }

  function weekdayName(dateStr) {
    const names = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
    const d = new Date(String(dateStr || '') + 'T00:00:00');
    return Number.isNaN(d.getTime()) ? '' : names[d.getDay()];
  }

  function getRoomMax(roomId) {
    return CONFIG.ROOMS[roomId]?.max || 0;
  }

  function getRoomLoadAt(date, startTime, durationMin, roomId, excludeId = null, agenda = State.getAppointments()) {
    const slot = { date, startTime, durationMin, bufferMin: 0 };
    const start = timeToMin(startTime);
    const end = start + Number(durationMin || 60);
    const appointments = agenda
      .filter(a => a.id !== excludeId && a.date === date && a.status !== 'annullato' && (a.readOnly || isAppointmentVisible(a)))
      .filter(a => getService(a.serviceId)?.room === roomId && overlaps(slot, a, false));
    const boundaries = [start, ...appointments.map(a => timeToMin(a.startTime)).filter(t => t > start && t < end)];
    return Math.max(0, ...boundaries.map(t => appointments
      .filter(a => timeToMin(a.startTime) <= t && t < effectiveEnd(a, false))
      .reduce((sum, a) => sum + appointmentRoomLoad(a), 0)));
  }

  function canBookAppointment(appt, options = {}) {
    const errors = [], warnings = [];
    const flex = typeof window !== 'undefined' && window.CalendarFlex?.enabled;
    const planning = flex ? warnings : errors;
    if (flex && (!Number.isInteger(Number(appt.durationMin)) || appt.durationMin < 15 || appt.durationMin > 240 || appt.durationMin % 15)) errors.push('Durata: multipli di 15 minuti, da 15 a 240');
    let operatorConflicts = [];
    let operatorOverrideEligible = false;
    const svc = getService(appt.serviceId);
    if (!svc) errors.push('Servizio non valido');

    if (svc && !svc.isBlock && (!appt.clientIds || !appt.clientIds.length)) {
      errors.push('Seleziona almeno un cliente');
    }
    if (appt.serviceId === 'pt12' && appt.status !== 'annullato' && (appt.clientIds?.length !== 2 || new Set(appt.clientIds).size !== 2)) errors.push('PT 1:2 richiede due clienti distinti nella stessa seduta');
    if (svc?.maxClients && appt.clientIds?.length > svc.maxClients) {
      errors.push(`Massimo ${svc.maxClients} clienti`);
    }

    // A cancellation releases a slot; it does not require available sessions
    // or room/trainer capacity. Keep basic shape checks and server authorization.
    if (appt.status === 'annullato') return { ok: errors.length === 0, errors, warnings, operatorConflicts, operatorOverrideEligible };

    const before = appt.id ? State.getAppointments().find(a => a.id === appt.id) : null;
    const sameReservation = before?.status === 'prenotato' && appt.status === 'prenotato' &&
      before.serviceId === appt.serviceId &&
      JSON.stringify([...(before.clientIds || [])].sort()) === JSON.stringify([...(appt.clientIds || [])].sort()) &&
      extractAppointmentPackageCycleId(before) === extractAppointmentPackageCycleId(appt) &&
      extractAppointmentPackageCycle(before) === extractAppointmentPackageCycle(appt) &&
      !!globalThis.PTSessionModel?.provisional(before) === !!globalThis.PTSessionModel?.provisional(appt) &&
      (appt.clientIds || []).every(id => {
        const c = getClient(id);
        const oldLink = globalThis.PTSessionModel?.cycle(before, id), newLink = globalThis.PTSessionModel?.cycle(appt, id);
        return JSON.stringify(oldLink || null) === JSON.stringify(newLink || null) &&
          appointmentInCurrentPackageCycle(before, c) === appointmentInCurrentPackageCycle(appt, c);
      });

    const appts = State.getAppointments().filter(a =>
      a.id !== appt.id &&
      a.date === appt.date &&
      a.status !== 'annullato' &&
      isAppointmentVisible(a)
    );

    if (appt.operatorId) {
      const op = getOperator(appt.operatorId);
      if (op && !opHasRole(op, svc)) errors.push('Operatore senza ruolo compatibile');
      operatorConflicts = appts.filter(a => a.operatorId === appt.operatorId && overlaps(appt, a, false));
      if (canShareTrainer(appt.serviceId, operatorConflicts)) {
        warnings.push('Due PT individuali con lo stesso trainer. Le prenotazioni restano separate.');
      } else if (operatorConflicts.length && (svc?.room === 'pt' || operatorConflicts.some(a => getService(a.serviceId)?.room === 'pt'))) {
        errors.push('Trainer non disponibile per questa combinazione di sedute.');
      } else if (operatorConflicts.length) {
        const conflictSummary = operatorConflicts.map(operatorConflict => {
          const conflictClients = (operatorConflict.clientIds || []).map(clientConflictLabel).join(', ') || 'nessun cliente';
          return `${String(operatorConflict.startTime || '').slice(0, 5)} con ${conflictClients}`;
        }).join(' · ');
        warnings.push(`${operatorFullName(appt.operatorId)} occupato alle ${conflictSummary}`);
      }
    }

    const clientConflictId = (appt.clientIds || []).find(cid =>
      appts.some(a => (a.clientIds || []).includes(cid) && overlaps(appt, a, false))
    );
    if (clientConflictId) {
      const involvingPt = svc?.room === 'pt' || appts.some(a => getService(a.serviceId)?.room === 'pt' &&
        (a.clientIds || []).some(id => appt.clientIds.includes(id)) && overlaps(appt, a, false));
      (involvingPt ? errors : warnings).push(`${clientFullName(clientConflictId)} ha gia un appuntamento alle ${String(appt.startTime || '').slice(0, 5)}`);
    }

    const incompatibleClient = (appt.clientIds || []).map(getClient).find(c =>
      c && svc && !svc.isBlock && !clientCanUseService(c, appt.serviceId)
    );
    if (incompatibleClient) {
      errors.push(`${clientFullName(incompatibleClient.id)} non ha un pacchetto compatibile con ${svc.label}`);
    }

    if (serviceUsesPackageSessions(svc)) {
      const apptDay = weekdayName(appt.date);
      if (options.strictPackageDays) {
        const dayMismatch = (appt.clientIds || []).map(getClient).find(c => {
          const days = c?.giorniSettimana || c?.giorni_settimana || [];
          return Array.isArray(days) && days.length && !days.includes(apptDay);
        });
        if (dayMismatch) planning.push(`${clientFullName(dayMismatch.id)} non ha ${apptDay} nella pianificazione reale del pacchetto`);
      }

      const noSessionsClient = (appt.clientIds || []).map(getClient).find(c => {
        const metrics = getClientSessionMetrics(c, appt.id || null);
        return !sameReservation && metrics.total > 0 && metrics.remaining <= 0;
      });
      if (noSessionsClient) errors.push(`${clientFullName(noSessionsClient.id)} non ha sessioni rimanenti`);

      const fullyPlannedClient = (appt.clientIds || []).map(getClient).find(c => {
        const metrics = getClientSessionMetrics(c, appt.id || null);
        return !appt.id && metrics.total > 0 && appt.status !== 'fatto' && metrics.toSchedule <= 0;
      });
      if (fullyPlannedClient) errors.push(`${clientFullName(fullyPlannedClient.id)} ha gia tutte le sedute programmate`);
    }

    if (svc?.room) {
      const current = getRoomLoadAt(appt.date, appt.startTime, appt.durationMin, svc.room, appt.id);
      const add = appointmentRoomLoad(appt);
      const max = getRoomMax(svc.room);
      if (current + add > max) (svc.room === 'pt' ? errors : warnings).push(`${CONFIG.ROOMS[svc.room]?.label || 'Sala'} piena`);
    }

    if (flex) {
      const start = timeToMin(appt.startTime), end = start + Number(appt.durationMin);
      if (start < timeToMin(CONFIG.workHours.start) || end > timeToMin(CONFIG.workHours.end)) warnings.push('Fuori orario di apertura');
      if (appt.operatorId && window.PTAvailabilityOverview?.getDeclaredSlots) {
        const dayKey = ['sun','mon','tue','wed','thu','fri','sat'][new Date(appt.date+'T12:00:00').getDay()];
        const ranges = window.PTAvailabilityOverview.getDeclaredSlots(appt.operatorId,dayKey).map(s=>String(s).split('-').map(timeToMin)).sort((a,b)=>a[0]-b[0]);
        let covered=start; for(const [lo,hi] of ranges){if(lo<=covered&&hi>covered)covered=hi;}
        if(covered<end)warnings.push('Fuori disponibilità PT dichiarata');
      }
      if(appts.some(a=>(a.operatorId===appt.operatorId || (a.clientIds||[]).some(id=>(appt.clientIds||[]).includes(id))) && overlaps(appt,a,true) && !overlaps(appt,a,false)))warnings.push('Buffer tra appuntamenti non rispettato');
      operatorOverrideEligible=false;
    }
    return { ok: errors.length === 0, errors, warnings, operatorConflicts, operatorOverrideEligible };
  }

  function hasForcedPt11Overlap(appt) {
    return /\[FORZA-PT11\]/.test(String(appt?.notes || ''));
  }

  function addAppointment(data) {
    const appointments = State.getAppointments();
    const now = Date.now();
    const appt = { id: State.genId('a'), createdAt: now, updatedAt: now, ...data };
    appointments.push(appt);
    State.saveAppointments(appointments);
    return appt;
  }

  function updateAppointment(id, patch) {
    const appointments = State.getAppointments();
    const idx = appointments.findIndex(a => a.id === id);
    if (idx < 0) return null;
    appointments[idx] = { ...appointments[idx], ...patch, updatedAt: Date.now() };
    State.saveAppointments(appointments);
    return appointments[idx];
  }

  function deleteAppointment(id) {
    State.saveAppointments(State.getAppointments().filter(a => a.id !== id));
  }

  function addCircuitParticipant(apptId, clientId) {
    const appt = State.getAppointments().find(a => a.id === apptId);
    const svc = appt && getService(appt.serviceId);
    if (!appt || !svc?.isGroup) return { ok: false, error: 'Appuntamento non valido' };
    if (appt.clientIds.includes(clientId)) return { ok: false, error: 'Cliente gia presente' };
    if (appt.clientIds.length >= svc.maxClients) return { ok: false, error: 'Circuit al completo' };
    const draft = { ...appt, clientIds: [...appt.clientIds, clientId] };
    const validation = canBookAppointment(draft);
    return validation.ok ? { ok: true, draft } : { ok: false, error: validation.errors[0] };
  }

  function removeCircuitParticipant(apptId, clientId) {
    const appt = State.getAppointments().find(a => a.id === apptId);
    if (!appt) return;
    updateAppointment(apptId, { clientIds: appt.clientIds.filter(id => id !== clientId) });
  }

  function getSaturationTimeline(date, agenda) {
    const start = timeToMin(CONFIG.workHours.start);
    const end = timeToMin(CONFIG.workHours.end);
    const step = 60;
    const rows = [];
    for (let t = start; t < end; t += step) {
      const time = minToTime(t);
      const rooms = {};
      Object.values(CONFIG.ROOMS).forEach(room => {
        const load = getRoomLoadAt(date, time, step, room.id, null, agenda);
        rooms[room.id] = { load, max: room.max, pct: room.max ? Math.min(100, Math.round(load / room.max * 100)) : 0 };
      });
      rows.push({ time, label: `${time}-${minToTime(t + step)}`, rooms });
    }
    return rows;
  }

  function getKPIForDate(date, appointments = getAppointmentsForDate(date), findClient = getClient) {
    const appts = appointments.filter(a => a.status !== 'annullato');
    const now = new Date();
    const nowMin = localDateStr(now) === date ? now.getHours() * 60 + now.getMinutes() : -1;
    return {
      totalAppts: appts.length,
      inSalaNow: nowMin < 0 ? 0 : appts.reduce((sum, a) => {
        const svc = getService(a.serviceId);
        const inNow = timeToMin(a.startTime) <= nowMin && nowMin < timeToMin(a.startTime) + Number(a.durationMin || svc?.durationMin || 60);
        return inNow && svc?.room === 'pt' ? sum + appointmentRoomLoad(a, findClient) : sum;
      }, 0),
      nutriAppts: appts.filter(a => getService(a.serviceId)?.isNutri).length,
      valAppts: appts.filter(a => getService(a.serviceId)?.isValuation).length,
      circuitiCount: appts.filter(a => getService(a.serviceId)?.isGroup).length,
      circuitFreeSlots: appts.reduce((sum, a) => {
        const svc = getService(a.serviceId);
        return svc?.isGroup ? sum + Math.max(0, svc.maxClients - (a.clientIds?.length || 0)) : sum;
      }, 0),
      occupiedOps: new Set(appts.map(a => a.operatorId).filter(Boolean)).size,
    };
  }

  return {
    getService,
    timeToMin,
    minToTime,
    effectiveEnd,
    overlaps,
    getClient,
    getOperator,
    getActiveClientIds,
    isAppointmentVisible,
    getVisibleAppointment,
    clientFullName,
    clientConflictLabel,
    operatorFullName,
    clientCanUseService,
    serviceUsesPackageSessions,
    extractAppointmentPackageCycle,
    extractAppointmentPackageCycleId,
    indexPackageAppointments,
    getPackageCycleContext,
    appointmentInCurrentPackageCycle,
    getClientPackageAppointments,
    getClientSessionMetrics,
    getCompatibleClients,
    getAvailableOperatorsForSlot,
    autoAssignOperator,
    getAppointmentsForDate,
    getRoomMax,
    getRoomLoadAt,
    canBookAppointment,
    hasForcedPt11Overlap,
    addAppointment,
    updateAppointment,
    deleteAppointment,
    addCircuitParticipant,
    removeCircuitParticipant,
    getSaturationTimeline,
    getKPIForDate,
  };
})();
