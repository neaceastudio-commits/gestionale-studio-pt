'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { handler } = require('../netlify/functions/calendar-activity');

const day = '2026-12-09';
const dates = { firstDay: day, lastDay: day };
const original = {
  id: 'moved', date: day, start_time: '09:00:00', operator_id: 'trainer',
  service_id: 'pt12', client_ids: ['a', 'b'], status: 'prenotato',
};
const completed = { ...original, date: '2026-12-07', start_time: '11:00:00', status: 'fatto' };
const client = { active: true, cognome: 'Prova', pt_assegnato: 'trainer', data_conferma: '2026-11-19', giorni_settimana: ['Mercoledì'] };
const clients = [{ ...client, id: 'a', nome: 'Atleta A' }, { ...client, id: 'b', nome: 'Atleta B' }];
const move = { entity_id: original.id, action: 'appointment_moved', before_data: original };

process.env.PT_ACCESS_SECRET = 'fixture-session';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service';

function token(id, role) {
  const body = Buffer.from(JSON.stringify({ operatorId: id, email: `${id}@example.test`, accessLevel: role, exp: Date.now() + 60000 })).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', process.env.PT_ACCESS_SECRET).update(body).digest('base64url')}`;
}

function simulate(t, { appointments = [completed], audit = [move], people = clients } = {}) {
  return t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET', 'the warning must not write to the calendar');
    const request = new URL(url);
    const table = request.pathname.split('/').at(-1);
    const query = request.searchParams;
    const actor = query.get('operator_id')?.slice(3);
    const rows = {
      operator_effective_roles: [{operator_id: actor, email: `${actor}@example.test`, active: true,
        legacy_roles: [actor === 'owner' ? 'owner' : actor === 'secretary' ? 'secretary' : 'PT']}],
      operators: [{ id: query.get('id')?.slice(3), portal_access_enabled: true, portal_access_version: 0 }],
      calendar_fixed_schedule_history: audit.filter(row => query.get('p_actor_role') === 'owner' || row.before_data.operator_id === query.get('p_actor_id')),
      appointments: appointments.filter(row => !query.has('date') || row.date === day),
      clients: people,
    };
    assert.ok(Object.hasOwn(rows, table), table);
    return new Response(JSON.stringify(rows[table]));
  });
}

function request(id = 'owner', role = 'owner', payload = dates) {
  return handler({ httpMethod: 'POST', body: JSON.stringify({
    operation: 'fixed_schedule_variations', accessToken: id ? token(id, role) : '', payload,
  }) });
}

test('moving and completing a shared session leaves one warning in the original slot', async (t) => {
  const old = { ...original, id: 'old' };
  simulate(t, { appointments: [completed, { ...old, status: 'annullato' }], audit: [move, move,
    { entity_id: old.id, action: 'appointment_cancelled', before_data: old }] });
  const result = await request();
  assert.equal(result.statusCode, 200);
  // I043 raggruppa le variazioni senza esporre identificativi dei partecipanti.
  const variations = JSON.parse(result.body).variations;
  assert.equal(variations.length, 1);
  const [{summaryGroup, ...movement}] = variations;
  assert.ok(Number.isSafeInteger(summaryGroup) && summaryGroup > 0);
  assert.deepEqual([movement], [{ date: day, time: '09:00', operatorId: 'trainer',
    names: ['Atleta A Prova', 'Atleta B Prova'], kind: 'moved',
    destination: { id: 'moved', date: '2026-12-07', time: '11:00', status: 'fatto' } }]);
  assert.equal((await request('trainer', 'pt')).statusCode, 200);
  assert.deepEqual(JSON.parse((await request('other', 'pt')).body).variations, []);
  assert.equal((await request('secretary', 'secretary')).statusCode, 403);
  assert.equal((await request('', 'pt')).statusCode, 401);
  assert.equal((await request('owner', 'owner', { ...dates, lastDay: '2026-12-16' })).statusCode, 400);
});

test('replacement bookings suppress warnings and a new confirmed weekly time supersedes the old one', async (t) => {
  const notes = '[NEACEA-SCHEDULE-V1]{"version":1,"patterns":[{"from":"2026-12-08","slots":[{"day":3,"time":"10:00"}]}]}[/NEACEA-SCHEDULE-V1]';
  simulate(t, { appointments: [completed, { ...original, id: 'replacement', client_ids: ['a'] }],
    people: [clients[0], { ...clients[1], notes }] });
  assert.deepEqual(JSON.parse((await request()).body).variations, []);
});

test('same time and identical names do not merge two different pairs', async t => {
  const other = { ...original, id:'other-pair', client_ids:['c','d'] };
  const namesakes = clients.map((c,i) => ({...c,id:other.client_ids[i]}));
  simulate(t, {people:clients.concat(namesakes),
    appointments:[completed, {...completed,id:other.id,client_ids:other.client_ids}],
    audit:[move,{...move,entity_id:other.id,before_data:other}]});
  const rows = JSON.parse((await request()).body).variations;
  assert.equal(rows.length,2);
  assert.deepEqual(rows[0].names,rows[1].names);
  assert.notEqual(rows[0].summaryGroup,rows[1].summaryGroup);
  assert.deepEqual(rows.map(row=>row.summaryGroup).sort(),[1,2]);
});
