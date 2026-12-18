const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { open } = require('./helpers/calendar-recovery-db.cjs');

const migrationDir = path.resolve(__dirname, '../supabase/migrations');
const regenerate = (f, id, plan, preview, actor = 'owner') =>
  f.rpc('calendar_regenerate_pt_schedule', [actor, id, JSON.stringify(plan), preview]);
const plan = {
  clientId: 'a',
  fromDate: '2099-11-02',
  slots: [{ day: 1, time: '11:00' }, { day: 3, time: '09:00' }],
};

async function loadSchedule(f) {
  const sources = ['20260912225335_calendar_audit_assignment_partial_unique.sql',
    '20261112103135_calendar_package_schedule.sql',
    '20261116174042_calendar_cycle_recovery_sequence.sql'];
  if (!process.env.REPRODUCE_BEFORE_FIX) sources.push('20261206182000_calendar_regenerate_pt_schedule.sql');
  for (const source of sources) await f.db.exec(fs.readFileSync(path.join(migrationDir, source), 'utf8'));
}

test('PT 1:2 → PT 1:1 reserves the residual without touching history or the former partner’s credits', async () => {
  const f = await open(true);
  try {
    await loadSchedule(f);
    await f.seed(true);
    await f.patch({ id: 'a', package_types: ['PT 1:1'], pt_partner_id: null });
    const before = await f.all('appointments');
    const clients = await f.all('clients');
    const requestId = randomUUID();
    const preview = await regenerate(f, requestId, plan, true);
    assert.deepEqual(preview.replaced.map(row => row.id), ['source', 'tail']);
    assert.deepEqual(preview.appointments.map(row => [row.date, row.start_time, row.service_id, row.client_ids]), [
      ['2099-11-02', '11:00:00', 'pt11', ['a']],
      ['2099-11-04', '09:00:00', 'pt11', ['a']],
      ['2099-11-09', '11:00:00', 'pt11', ['a']],
    ]);
    assert.deepEqual(await f.all('appointments'), before);
    assert.deepEqual(await f.all('clients'), clients);
    const confirmation = { ...plan, previewToken: preview.previewToken };
    const saved = await regenerate(f, requestId, confirmation, false);
    assert.deepEqual(await regenerate(f, requestId, confirmation, false), saved);
    const persisted = await f.all('appointments');
    assert.deepEqual(persisted.filter(row => row.status === 'fatto'), before.filter(row => row.status === 'fatto'));
    assert.equal(persisted.filter(row => row.status === 'prenotato').length, 3);
    assert.equal(persisted.filter(row => row.status === 'annullato').length, 2);
    assert.deepEqual(await f.all('clients'), clients);
    await assert.rejects(regenerate(f, randomUUID(), plan, true), /nessuna lezione residua/i);
  } finally { await f.close(); }
});

test('PT 1:1 → PT 1:2 uses the smaller residual, keeps other agendas, and rejects a stale preview', async () => {
  const f = await open(true);
  try {
    await loadSchedule(f);
    await f.patch({ id: 'a', package_types: ['PT 1:1'] });
    await f.patch({ id: 'b', package_types: ['PT 1:1'], sessions_remaining: 2 });
    const individual = (id, client, date) => ({ id, service_id: 'pt11', client_ids: [client],
      operator_id: 'pt', date, start_time: '17:00', duration_min: 60, buffer_min: 10,
      status: 'prenotato', notes: '[CICLO-PACCHETTO-ID cycle-' + client + '] [CICLO-PACCHETTO 2099-10-01]' });
    const keep = await f.write(individual('before-start', 'b', '2099-10-27'));
    const a = await f.write(individual('old-a', 'a', '2099-11-02'));
    await f.write(individual('old-b', 'b', '2099-11-04'));
    const current = (await f.all('clients')).find(row => row.id === 'a');
    await f.rpc('calendar_save_pair_client', ['owner', randomUUID(), JSON.stringify({
      client: { ...current, package_types: ['PT 1:2'], pt_partner_id: 'b' },
      expectedUpdatedAt: current.updated_at,
    })]);
    const id = randomUUID();
    await assert.rejects(regenerate(f, id, plan, true, 'pt'), /Direction only/);
    const preview = await regenerate(f, id, plan, true);
    assert.equal(preview.appointments.length, 1);
    assert.deepEqual(preview.appointments[0].client_ids, ['a', 'b']);
    assert.deepEqual(preview.replaced.map(row => row.id), ['old-a', 'old-b']);
    const changed = { ...a.appointment, start_time: '17:15' };
    await f.write(changed, a.appointment);
    const snapshot = await f.all('appointments');
    await assert.rejects(regenerate(f, id, { ...plan, previewToken: preview.previewToken }, false), /anteprima/i);
    assert.deepEqual(await f.all('appointments'), snapshot);

    const refreshed = await regenerate(f, id, plan, true);
    const next = { ...plan, previewToken: refreshed.previewToken };
    await f.db.exec(`create function reject_regeneration() returns trigger language plpgsql as $$
      begin if new.id like 'pt_regen_%' then raise exception 'test atomic rollback'; end if; return new; end $$;
      create trigger reject_regeneration before insert on appointments for each row execute function reject_regeneration();`);
    await assert.rejects(regenerate(f, id, next, false), /test atomic rollback/);
    assert.deepEqual(await f.all('appointments'), snapshot);
    await f.db.exec('drop trigger reject_regeneration on appointments');
    const saved = await regenerate(f, id, next, false);
    const readBack = await f.all('appointments');
    assert.deepEqual(readBack.find(row => row.id === keep.appointment.id), keep.appointment);
    assert.deepEqual(readBack.find(row => row.id === saved.appointments[0].id), saved.appointments[0]);
    assert.match(saved.appointments[0].notes, /cycle-a.*cycle-b/);
  } finally { await f.close(); }
});

test('the current PT 1:1 residual can be booked after the previous pair bookings have already been cancelled', async () => {
  const f = await open(true);
  try {
    await loadSchedule(f);
    await f.seed(true);
    for (const row of (await f.all('appointments')).filter(row => row.status === 'prenotato')) {
      await f.write({ ...row, status: 'annullato' }, row);
    }
    await f.patch({ id: 'a', package_types: ['PT 1:1'], pt_partner_id: null });
    const id = randomUUID();
    const before = await f.all('appointments');
    const preview = await regenerate(f, id, plan, true);
    assert.deepEqual(preview.replaced, []);
    assert.equal(preview.appointments.length, 3);
    const saved = await regenerate(f, id, { ...plan, previewToken: preview.previewToken }, false);
    assert.ok(saved.appointments.every(row => row.service_id === 'pt11'));
    assert.deepEqual((await f.all('appointments')).filter(row => !row.id.startsWith('pt_regen_')), before);
  } finally { await f.close(); }
});
