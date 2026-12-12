const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');

process.env.PT_ACCESS_SECRET = 'acquisition-pair-test';
process.env.SUPABASE_SECRET_KEY = 'test-fixture';
const { handler } = require('../netlify/functions/schedule-client-package.js');

const requestId = 'c95daab2-e2b4-4c38-9af0-245d0133473c';
const startDate = '2099-12-07';
const input = {
  operation: 'activate_pair', requestId, startDate, referentId: 'monday-pt',
  packageType: 'Pacchetto 2', total: 2, used: 0,
  leads: ['one', 'two'].map(id => ({ id, notes: '[ACQUISIZIONE-ID ' + id + ']', amount: 40, paymentStatus: 'Pagato' })),
  schedule: [
    { weekday: 'Lunedì', time: '10:00', durationMin: 60, operatorId: 'monday-pt' },
    { weekday: 'Venerdì', time: '18:00', durationMin: 60, operatorId: 'friday-pt' },
  ],
};

function token(accessLevel) {
  const payload = Buffer.from(JSON.stringify({ accessLevel, operatorId: 'owner', email: 'owner@example.test', exp: Date.now() + 100000 })).toString('base64url');
  return payload + '.' + crypto.createHmac('sha256', process.env.PT_ACCESS_SECRET).update(payload).digest('base64url');
}

async function submit(body, accessLevel = 'owner') {
  const result = await handler({ httpMethod: 'POST', body: JSON.stringify({ ...input, ...body, accessToken: token(accessLevel) }) });
  return { status: result.statusCode, data: JSON.parse(result.body) };
}

test('Acquisizione previews both leads and saves the Monday and Friday trainers as one series', async t => {
  const snapshot = {
    clients: [], appointments: [], revision: 'v1', flexMode: false,
    operators: ['monday-pt', 'friday-pt'].map(id => ({ id, active: true, roles: ['PT'] })),
    availability: [
      { operator_id: 'monday-pt', day_key: 'mon', slots: ['09:00-11:00'] },
      { operator_id: 'friday-pt', day_key: 'fri', slots: ['17:00-20:00'] },
    ],
  };
  let saved;
  let commits = 0;
  let firstLeadSection = '';
  let leadVersion = '2026-12-01T10:00:00+00:00';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url).pathname.split('/').at(-1);
    if (endpoint === 'operator_effective_roles') return Response.json([{ operator_id: 'owner', system_roles: ['owner'] }]);
    if (endpoint === 'acquisizioni') return Response.json(['one', 'two'].map(id => ({ id, nome: id, cognome: 'Fixture', servizi: 'PT,Coaching online', updated_at: leadVersion,
      impressioni: id === 'one' ? firstLeadSection : '' })));
    if (endpoint === 'calendar_planning_snapshot') return Response.json(snapshot);
    if (endpoint === 'acquisition_pair_activation') {
      const { p_command: command } = JSON.parse(options.body);
      if (!command) return Response.json(saved || null);
      commits++;
      assert.deepEqual(command.slots.map(slot => slot.operatorId), ['monday-pt', 'friday-pt']);
      assert.deepEqual(command.leads.map(lead => lead.id), ['one', 'two']);
      saved = { success: true, created: 2, sessionsRemainingChanged: false };
      return Response.json(saved);
    }
    throw Error('Unexpected request: ' + endpoint);
  });

  assert.equal((await submit({ dryRun: true }, 'pt')).status, 401);
  const preview = await submit({ dryRun: true });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.data.confirmation.slots.map(slot => [slot.operatorId, slot.startTime]), [['monday-pt', '10:00'], ['friday-pt', '18:00']]);
  assert.equal(commits, 0);
  firstLeadSection = '[ACQUISIZIONE_SEZIONE] Coaching';
  assert.equal((await submit({ dryRun: true })).status, 409);
  assert.equal((await submit({ confirmation: preview.data.confirmation })).status, 409);
  assert.equal(commits, 0);
  firstLeadSection = '';
  leadVersion = '2026-12-03T10:00:00+00:00';
  assert.equal((await submit({ confirmation: preview.data.confirmation })).data.code, 'preview_changed');
  assert.equal(commits, 0);
  const revised = await submit({ dryRun: true });
  const result = await submit({ confirmation: revised.data.confirmation });
  assert.equal(result.status, 200);
  assert.equal(result.data.created, 2);
  assert.equal((await submit({ confirmation: revised.data.confirmation })).status, 200);
  assert.equal(commits, 1);
});
