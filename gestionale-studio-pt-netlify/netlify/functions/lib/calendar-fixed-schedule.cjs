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
  const query = { p_actor_id: actor.id, p_actor_role: actor.role, p_first_day: firstDay, p_last_day: lastDay, order: 'change_id.desc' };
  const history = (await all(db, 'rpc/calendar_fixed_schedule_history', query)).filter(entry => {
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

  // RPC returns newest first. Keep the earliest eligible origin in this
  // window for each appointment and participant, including occupied origins.
  const origins = new Set();
  for (const entry of history.slice().reverse()) {
    const original = entry.before_data;
    const appointment = current.get(entry.entity_id);
    const change = changeOf(entry, appointment, actor);
    const moved = entry.action === 'appointment_moved' && appointment && isPT(appointment) && appointment.status !== 'annullato';
    if (!change && !moved) continue;
    for (const id of idsOf(original)) {
      const key = slot(original.date, time(original.start_time), id);
      const client = people.get(id);
      const named = [client?.nome, client?.cognome].filter(Boolean).join(' ');
      if (!named || !expectedSlot(client, original)) continue;
      if (actor.role === 'pt' && client.pt_assegnato !== actor.id && appointment?.operator_id !== actor.id) continue;
      const priority = moved ? 1 : 0;
      if (priority && !idsOf(appointment).includes(id)) continue;
      const chain = JSON.stringify([entry.entity_id, id]);
      if (priority && origins.has(chain)) continue;
      if (priority) origins.add(chain);
      if (!change || occupied.has(key)) continue;
      const selection = chosen.get(key);
      if (priority) {
        if (!selection?.moved) chosen.set(key, { moved: true, rows: [] });
        chosen.get(key).rows.push({ original, named, participant: id, change, chainId: entry.entity_id });
      } else if (!selection?.moved) {
        chosen.set(key, { moved: false, rows: [{ original, named, participant: id, change }] });
      }
    }
  }

  const groups = new Map();
  const identities = new Map();
  for (const { original, named, participant, change, chainId } of [...chosen.values()].flatMap(item => item.rows)) {
    const { date, operator_id: operatorId } = original;
    const start = time(original.start_time);
    const key = JSON.stringify([date, start, operatorId, change.kind, change.destination, chainId]);
    const group = groups.get(key) ?? { date, time: start, operatorId, names: [], ...change };
    group.names.push(named);
    if (!identities.has(group)) identities.set(group, []);
    identities.get(group).push([participant, idsOf(original).sort()]);
    groups.set(key, group);
  }
  // Local ordinals avoid leaking IDs or introducing a persistent client token.
  const tokens = new Map();
  return [...groups.values()].map(group => {
    const members = identities.get(group);
    members.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const valid = members.every(([id, team]) => team.includes(id) &&
      team.every(value => typeof value === 'string' && value.trim()));
    const key = valid ? JSON.stringify([group.date, group.time, members]) : Symbol();
    if (!tokens.has(key)) tokens.set(key, tokens.size + 1);
    return { ...group, names: group.names.sort(), summaryGroup: tokens.get(key) };
  })
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

module.exports = { readVariations };
