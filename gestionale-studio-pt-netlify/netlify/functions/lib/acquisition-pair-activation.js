'use strict';

const { createHash } = require('node:crypto');
const { SERVICE_META, normalizeSchedule, operatorCanWork, slotConflicts } = require('./package-calendar-planner');

const PAYMENTS = new Set(['Da pagare', 'Pagato', 'Parziale']);
const PACKAGES = new Set(['Mensile', 'Trimestrale', 'Semestrale', 'Annuale', 'Pacchetto 2', 'Pacchetto 10', 'Pacchetto 20', 'A sessione']);
const IDENTIFIER = /^[a-zA-Z0-9_-]{1,120}$/;
const REQUEST_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function failure(status, error, code) {
  return { status, body: { success: false, error, code } };
}

function normalizePair(input) {
  const { requestId, startDate, referentId, packageType } = input;
  const total = Number(input.total);
  const used = Number(input.used);
  const leads = Array.isArray(input.leads) ? input.leads.map(lead => ({
    id: String(lead?.id || ''),
    updatedAt: lead?.updatedAt || null,
    notes: String(lead?.notes || ''),
    amount: Number(lead?.amount),
    paymentStatus: lead?.paymentStatus,
  })) : [];
  const schedule = Array.isArray(input.schedule) ? input.schedule.map(slot => ({
    weekday: String(slot?.weekday || ''),
    time: String(slot?.time || ''),
    durationMin: Number(slot?.durationMin),
    operatorId: String(slot?.operatorId || ''),
  })) : [];
  if (!REQUEST_ID.test(requestId) || !IDENTIFIER.test(referentId || '') || !PACKAGES.has(packageType)) return null;
  if (!Number.isInteger(total) || total < 1 || total > 100 || !Number.isInteger(used) || used < 0 || used >= total) return null;
  if (leads.length !== 2 || leads[0].id === leads[1].id || leads.some(lead =>
    !IDENTIFIER.test(lead.id) || lead.notes.length > 50000 || !Number.isFinite(lead.amount) || lead.amount < 0 || lead.amount > 100000 || !PAYMENTS.has(lead.paymentStatus)
  )) return null;
  const days = schedule.map(slot => normalizeSchedule([slot])[0]);
  if (!days.length || days.some(slot => !slot || !Number.isInteger(slot.durationMin) || slot.durationMin < 15 || slot.durationMin > 240 || slot.durationMin % 15)) return null;
  if (new Set(days.map(day => day.weekday)).size !== days.length || schedule.some(slot => !IDENTIFIER.test(slot.operatorId))) return null;
  const numberedSchedule = schedule.map((slot, index) => ({ ...slot, ...days[index], label: slot.weekday }));
  const start = new Date(startDate + 'T12:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== startDate) return null;
  return { requestId, startDate, referentId, packageType, total, used, leads, schedule: numberedSchedule };
}

function activePt(operator) {
  const roles = [...(operator?.roles || []), ...(operator?.system_roles || []), ...(operator?.legacy_roles || [])];
  return operator?.active !== false && roles.some(role => /^(pt|personal_trainer|personal trainer)$/i.test(role));
}

function makePlan(command, snapshot) {
  const operators = new Map(snapshot.operators.map(operator => [operator.id, operator]));
  if (![command.referentId, ...command.schedule.map(slot => slot.operatorId)].every(id => activePt(operators.get(id)))) {
    return failure(409, 'Scegli un PT attivo come referente e per ogni giorno della serie.');
  }
  const slots = [];
  const warnings = [];
  const conflicts = [];
  const clientIds = command.leads.map(lead => 'acquisition-preview:' + lead.id);
  const clients = [...snapshot.clients, ...clientIds.map(id => ({ id, active: true }))];
  const byDay = new Map(command.schedule.map(slot => [slot.weekday, slot]));
  const date = new Date(command.startDate + 'T12:00:00Z');
  const required = command.total - command.used;

  while (slots.length < required) {
    const day = byDay.get(date.getUTCDay());
    if (day) {
      const slot = {
        date: date.toISOString().slice(0, 10),
        startTime: day.time,
        durationMin: day.durationMin,
        operatorId: day.operatorId,
      };
      const candidate = { ...slot, clientIds, serviceId: 'pt12' };
      const reasons = slotConflicts(candidate, snapshot.appointments, { clients }).map(conflict => conflict.type);
      if (!operatorCanWork(operators.get(slot.operatorId), candidate, snapshot.availability)) reasons.push('operator_unavailable');
      if (reasons.length) {
        const entry = { ...slot, reasons };
        if (snapshot.flexMode && !reasons.some(reason => reason === 'operator' || reason === 'client')) warnings.push(entry);
        else conflicts.push(entry);
      }
      slots.push(slot);
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return { slots, warnings, conflicts };
}

async function activatePair(input, session, supabaseRequest) {
  const command = normalizePair(input);
  if (!command) return failure(400, 'Indica due lead, il pacchetto, il PT referente e un PT per ogni giorno selezionato.');

  const dryRun = input.dryRun === true;
  const confirmation = input.confirmation;
  if (!dryRun && !Array.isArray(confirmation?.slots)) return failure(400, 'Mostra prima l’anteprima delle sedute.');
  const hash = createHash('sha256').update(JSON.stringify({ command, confirmation })).digest('hex');
  const commit = payload => supabaseRequest('rpc/acquisition_pair_activation', {
    method: 'POST',
    body: { p_actor_id: session.operatorId, p_request_id: command.requestId, p_command_hash: hash, p_command: payload },
  });
  if (!dryRun) {
    const receipt = await commit(null);
    if (receipt) return { status: 200, body: receipt };
  }

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (command.startDate < today) return failure(400, 'La serie deve partire da oggi o da una data futura.');
  const ids = command.leads.map(lead => lead.id);
  const [leads, snapshot] = await Promise.all([
    supabaseRequest('acquisizioni', { query: '?select=id,nome,cognome,servizi,stato,updated_at,impressioni&id=in.(' + ids.join(',') + ')' }),
    supabaseRequest('rpc/calendar_planning_snapshot', { method: 'POST', body: {} }),
  ]);
  if (!snapshot?.revision || typeof snapshot.flexMode !== 'boolean') return failure(503, 'Disponibilità del Calendario non verificata.');
  const leadRows = ids.map(id => leads.find(lead => lead.id === id));
  if (leadRows.some(lead => !lead || ['Convertito', 'Archiviato'].includes(lead.stato) ||
    !String(lead.servizi || '').split(',').some(service => service.trim() === 'PT') ||
    /^\[ACQUISIZIONE_SEZIONE\][ \t]+(?:Nutrizione|Coaching)[ \t]*\r?$/m.test(lead.impressioni || '')
  )) {
    const receipt = !dryRun && await commit(null);
    if (receipt) return { status: 200, body: receipt };
    return failure(409, 'Scegli due lead PT nella lista Attivi e ancora da convertire.');
  }
  if (leadRows.some((lead, index) => command.leads[index].updatedAt && Date.parse(lead.updated_at) !== Date.parse(command.leads[index].updatedAt))) {
    return failure(409, 'Uno dei lead è cambiato. Ricarica Acquisizione prima di riprovare.', 'preview_changed');
  }

  const plan = makePlan(command, snapshot);
  if (plan.status) return plan;
  if (plan.conflicts.length) {
    return { status: 409, body: { success: false, code: 'slot_conflict', error: 'Ci sono sedute da correggere prima di attivare la coppia.', conflicts: plan.conflicts } };
  }
  const fresh = {
    configuration: createHash('sha256').update(JSON.stringify(command)).digest('hex'),
    leadVersions: leadRows.map(lead => lead.updated_at),
    slots: plan.slots,
    warnings: plan.warnings,
  };
  if (dryRun) return { status: 200, body: { success: true, confirmation: fresh } };
  if (JSON.stringify(confirmation) !== JSON.stringify(fresh)) return failure(409, 'Il calendario o i lead sono cambiati. Aggiorna l’anteprima.', 'preview_changed');

  const result = await commit({
    ...command,
    leads: command.leads.map((lead, index) => ({ ...lead, version: fresh.leadVersions[index] })),
    slots: fresh.slots,
    revision: snapshot.revision,
    bufferMin: SERVICE_META.pt12.bufferMin,
  });
  return { status: result.success ? 200 : 409, body: result };
}

module.exports = { activatePair };
