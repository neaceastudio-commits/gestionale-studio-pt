'use strict';
const { all } = require('./studio-private-read.cjs');
const schedule = require('../../../app/calendario-studio/js/package-schedule');

const isPT = row => row.service_id === 'pt11' || row.service_id === 'pt12';
const time = value => String(value || '').slice(0, 5);
const slot = (date, start, participant) => JSON.stringify([date, start, participant]);
const idsOf = row => Array.isArray(row?.client_ids) ? [...new Set(row.client_ids)] : [];
const fields = 'id,date,start_time,service_id,operator_id,status,client_ids';

async function byIds(db, table, select, ids) {
  const keys = [...new Set(ids)].filter(id => typeof id === 'string' && /^[a-zA-Z0-9_:-]+$/.test(id));
  const rows = [];
  for (let start = 0; start < keys.length; start += 40) {
    const id = `in.(${keys.slice(start, start + 40).join(',')})`;
    rows.push(...await all(db, table, { select, id, order: 'id.asc' }));
  }
  return rows;
}

function expectedSlot(client, original) {
  if (!client || client.active !== true || (client.data_conferma && original.date < client.data_conferma)) return false;
  const weekday = new Date(`${original.date}T12:00:00Z`).getUTCDay();
  const stored = schedule.at(client, original.date);
  if (stored) return stored.some(item => item.day === weekday && time(item.time) === time(original.start_time));
  // Older packages often stored the weekdays without separate times. The recorded
  // original booking supplies the time when there is no explicit weekly matrix.
  const preferred = time(client.orario_preferito);
  return client.giorni_settimana?.includes(schedule.days[weekday]) && (!preferred || preferred === time(original.start_time));
}

function changeOf(entry, current, actor) {
  if (entry.action === 'appointment_deleted' && !current) return { kind: 'deleted', destination: null };
  if (!current) return null;
  if (entry.action === 'appointment_cancelled' && current.status === 'annullato') return { kind: 'cancelled', destination: null };
  if (entry.action !== 'appointment_moved' || !isPT(current) || current.status === 'annullato') return null;
  const original = entry.before_data;
  if (current.date === original.date && time(current.start_time) === time(original.start_time)) return null;
  if (actor.role === 'pt' && current.operator_id !== actor.id) return { kind: 'reassigned', destination: null };
  return { kind: 'moved', destination: { id: current.id, date: current.date, time: time(current.start_time), status: current.status } };
}

async function readVariations(db, actor, { firstDay, lastDay }) {
  const query = new URLSearchParams([
    ['select', 'entity_id,action,before_data'], ['entity_type', 'eq.appointments'],
    ['action', 'in.(appointment_moved,appointment_cancelled,appointment_deleted)'],
    ['before_data->>date', `gte.${firstDay}`], ['before_data->>date', `lte.${lastDay}`],
    ['before_data->>service_id', 'in.(pt11,pt12)'], ['order', 'id.desc'],
  ]);
  if (actor.role === 'pt') query.set('before_data->>operator_id', `eq.${actor.id}`);
  const history = (await all(db, 'calendar_audit_log', query)).filter(entry => {
    const before = entry.before_data;
    return before && before.date >= firstDay && before.date <= lastDay && isPT(before) && before.status !== 'annullato'
      && /^([01]\d|2[0-3]):[0-5]\d$/.test(time(before.start_time))
      && (actor.role === 'owner' || before.operator_id === actor.id);
  });
  if (!history.length) return [];

  const [booked, destinations, clients] = await Promise.all([
    all(db, 'appointments', new URLSearchParams([
      ['select', fields], ['date', `gte.${firstDay}`], ['date', `lte.${lastDay}`],
      ['service_id', 'in.(pt11,pt12)'], ['status', 'neq.annullato'], ['order', 'id.asc'],
    ])),
    byIds(db, 'appointments', fields, history.map(entry => entry.entity_id)),
    byIds(db, 'clients', 'id,nome,cognome,active,pt_assegnato,giorni_settimana,orario_preferito,data_conferma,package_start,notes',
      history.flatMap(entry => idsOf(entry.before_data))),
  ]);
  const occupied = new Set(booked.filter(row => isPT(row) && row.status !== 'annullato')
    .flatMap(row => idsOf(row).map(id => slot(row.date, time(row.start_time), id))));
  const people = new Map(clients.map(client => [client.id, client]));
  const current = new Map(destinations.map(row => [row.id, row]));
  const chosen = new Map();

  for (const entry of history) {
    const original = entry.before_data;
    const appointment = current.get(entry.entity_id);
    const change = changeOf(entry, appointment, actor);
    if (!change) continue;
    for (const id of idsOf(original)) {
      const key = slot(original.date, time(original.start_time), id);
      const client = people.get(id);
      const named = [client?.nome, client?.cognome].filter(Boolean).join(' ');
      if (!named || occupied.has(key) || !expectedSlot(client, original)) continue;
      if (actor.role === 'pt' && client.pt_assegnato !== actor.id && appointment?.operator_id !== actor.id) continue;
      const priority = change.kind === 'moved' || change.kind === 'reassigned' ? 1 : 0;
      if (priority && !idsOf(appointment).includes(id)) continue;
      if ((chosen.get(key)?.priority ?? -1) >= priority) continue;
      chosen.set(key, { original, named, change, priority });
    }
  }

  const groups = new Map();
  for (const { original, named, change } of chosen.values()) {
    const { date, operator_id: operatorId } = original;
    const start = time(original.start_time);
    const key = JSON.stringify([date, start, operatorId, change.kind, change.destination]);
    const group = groups.get(key) ?? { date, time: start, operatorId, names: [], ...change };
    group.names.push(named);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => ({ ...group, names: group.names.sort() }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

module.exports = { readVariations };
