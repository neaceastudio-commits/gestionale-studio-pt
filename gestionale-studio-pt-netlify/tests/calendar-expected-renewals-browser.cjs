'use strict';
// Entire app, local assets, simulated responses only. No requests are forwarded.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require(require.resolve('playwright', { paths: [path.resolve(__dirname, '../tools/coaching-editor')] }));

test('Rinnovi su telefono · modifica, orari espliciti, conferma e recupero dopo errore', async t => {
  const app = path.join(__dirname, '../app/calendario-studio');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-09-11T12:00:00+02:00'));
  const actor = { id: 'staff_1', role: 'owner' };
  const id = '11111111-1111-4111-8111-111111111111';
  const start = '2026-07-23';
  const slots = [1, 3].map(day => ({ day, time: '09:00', duration: 60, operatorId: 'pt' }));
  const ledger = { version: 1, cycles: [{ id: 'current', startDate: start, operatorId: 'pt', sessionsTotal: 8 }] };
  const schedule = { version: 1, cycle: { cycleId: 'current', start }, patterns: [{ from: start, slots }] };
  const client = {
    id: 'a', nome: 'Cliente', cognome: 'Prova', active: true, pt_assegnato: 'pt', package_start: start,
    sessions_total: 8, sessions_remaining: 0, package_types: ['PT 1:1'],
    notes: '[NEACEA-PACKAGE-LEDGER-V1]' + JSON.stringify(ledger) + '[/NEACEA-PACKAGE-LEDGER-V1]\n' +
      '[NEACEA-SCHEDULE-V1]' + JSON.stringify(schedule) + '[/NEACEA-SCHEDULE-V1]'
  };
  const scheduled = ['10-19','10-21','10-26','10-28','11-02','11-04','11-09','11-11'].map((d,i) =>
    ({ id: 'expected'+i, date: '2026-'+d, time: '09:00', duration: 60, status: 'prenotato' }));
  const proposal = {
    id, version: 2, state: 'pending', client_ids: ['a'], names: ['Cliente Prova'], booked: 8, performed: 0,
    scheduled, plan: { serviceId: 'pt11', startDate: scheduled[0].date, issue: '', slots, clients: [{ id: 'a', sessions: 8, amount: 160 }] }
  };
  const appt = { client_ids: ['a'], service_id: 'pt11', operator_id: 'pt', start_time: '09:00', duration_min: 60 };
  const previous = Array.from({ length: 8 }, (_,i) => ({
    ...appt, id: 'old'+i, date: '2026-08-0'+(i+1), status: 'fatto', notes: '[CICLO-PACCHETTO-ID current]'
  }));
  const tables = {
    clients: [client], operators: [{ id:'pt', nome:'Trainer', cognome:'Prova', active:true, roles:['PT'] }],
    appointments: previous.concat(scheduled.map(({id: key,date,status}) =>
      ({ ...appt, id:key, date, status, notes:'[RINNOVO-PREVISTO '+id+']' })))
  };
  const writes = [], errors = [];
  let fail = false, failList = false, hasProposal = true;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    const json = (body,status=200) => route.fulfill({ json:body, status });
    if (url.pathname.startsWith('/rest/v1/')) {
      assert.equal(req.method(),'GET');
      return json(tables[url.pathname.split('/').pop()] ?? []);
    }
    const file = url.pathname;
    if (file.endsWith('/segnalazioni')) return require('./helpers/calendar-feedback-route.cjs')(route);
    if (file.endsWith('/calendar-runtime')) return json({ CALENDAR_FLEX_MODE:true });
    if (file.endsWith('/calendar-agent-readonly') && url.searchParams.get('view')==='appearance') return json({ theme:{} });
    if (file.endsWith('/apple-caldav-link')) return json({ eligible:false });
    if (file.endsWith('/calendar-private-data')) {
      const input = req.postDataJSON();
      if (input.operation === 'session') return json({success:true,actor});
      assert.equal(input.method,'GET');
      return json(tables[input.table] ?? []);
    }
    if (file.endsWith('/calendar-activity')) {
      const { operation, payload } = req.postDataJSON();
      if (operation === 'session') return json({actor});
      if (operation === 'fixed_schedule_variations') return json({variations:[]});
      if (operation === 'rinnovi_v2' && payload.op === 'preventivo') return json({quote:22000});
      assert.equal(operation,'expected_renewals');
      if (payload.action === 'list') return failList ? json({error:'Lettura rinnovi indisponibile'},503)
        : json({proposals:hasProposal ? [proposal] : []});
      writes.push(payload);
      assert.equal(payload.id,id);
      assert.equal(payload.version,proposal.version);
      if (fail) return json({error:'Proposta cambiata: ricarica'},409);
      if (payload.action === 'edit') {
        assert.ok(payload.startDate!==proposal.plan.startDate || payload.clients[0].sessions!==proposal.plan.clients[0].sessions);
        Object.assign(proposal.plan, { clients:payload.clients, startDate:payload.startDate, slots, issue:'' });
        proposal.schedule = { independent:true, check:'check-'+proposal.version, frequency:2,
          current:[{ from:start, slots }], missing:payload.clients[0].sessions-proposal.booked };
      } else {
        assert.equal(payload.action,'confirm');
        assert.equal(payload.scheduleCheck,proposal.schedule.check);
        assert.equal(payload.reviewedHours,true);
        proposal.state = 'confirmed';
        proposal.plan.renewalHours = payload.hours;
        delete proposal.schedule;
      }
      proposal.version++;
      return json(proposal);
    }
    if (url.origin !== 'https://calendar.test') return route.abort();
    if (file.startsWith('/.netlify/')) return json({error:'Servizio escluso dalla prova'},403);
    assert.equal(req.method(),'GET');
    return route.fulfill({path:path.join(app,file==='/' ? 'index.html' : file.slice(1))});
  });
  await page.goto('https://calendar.test/?access=SIM');
  await page.waitForFunction(()=>State.getClients().length===1 && window.ExpectedRenewals);
  const openPackage = () => page.evaluate(()=>App.openPackageOverview('a'));
  const button = name => page.getByRole('button',{name,exact:true});
  const panel = page.locator('#expected-renewals-body');
  const confirm = panel.locator('[data-action=confirm]');
  const checkWidth = async () => assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth+1));
  const selectHours = async (count) => {
    await button('Scegli altri orari').click();
    await panel.locator('[data-frequency]').selectOption(String(count));
    const days = panel.locator('[data-day]:visible'), hours = panel.locator('[data-hour]:visible');
    assert.equal(await hours.count(),count);
    await days.first().selectOption('1');
    assert.equal(await hours.first().inputValue(),'','nessun orario precompilato');
    assert.ok(await confirm.isDisabled());
    await checkWidth();
    return {days,hours};
  };
  async function confirmHours(expected) {
    assert.ok(await confirm.isEnabled());
    await confirm.click();
    await panel.getByText('In attesa di attivazione',{exact:true}).waitFor();
    assert.deepEqual(writes.at(-1).hours,{mode:'custom',frequency:expected.length,slots:expected});
    await checkWidth();
  }
  await openPackage();
  assert.equal(await page.locator('td').filter({hasText:/^Rinnovo da confermare$/}).count(),8);
  assert.equal(await page.locator('#pkg-renew-count').count(),0);
  await page.locator('#pkg-expected-renewal').getByText(/8 lezioni prenotate/).waitFor();
  await button('Apri rinnovo previsto').click();
  await panel.getByText(/Nessun incasso automatico/).waitFor();
  await panel.locator('.rn-edit').click();
  await page.fill('[name=sessions0]','12');
  await page.fill('[name=amount0]','220');
  await page.locator('#rn-quote').getByText(/220/).waitFor();
  assert.equal(await page.locator('#locked-slots span').count(),12);
  await checkWidth();
  fail = true;
  await button('Salva proposta').click();
  await page.locator('#expected-status').getByText(/cambiata/).waitFor();
  assert.equal(await page.inputValue('[name=sessions0]'),'12');
  assert.equal(await page.inputValue('[name=amount0]'),'220');
  fail = false;
  await button('Salva proposta').click();
  await confirm.waitFor();
  assert.deepEqual(writes[1],writes[0]);
  assert.equal(proposal.plan.clients[0].sessions,12);
  assert.equal(proposal.plan.clients[0].amount,220);
  assert.ok(await confirm.isDisabled());
  assert.match(await panel.locator('.rn-columns').innerText(),/Trainer Prova/);
  const choice = await selectHours(3);
  const desired = [1,3,5].map(day=>({day,time:'09:00'}));
  for (const [i,slot] of desired.entries()) {
    await choice.days.nth(i).selectOption(String(slot.day));
    await choice.hours.nth(i).fill(slot.time);
  }
  await confirmHours(desired);
  assert.equal(client.pt_assegnato,'pt');
  assert.equal(proposal.scheduled.length,8);
  assert.deepEqual(writes.map(x=>x.action),['edit','edit','confirm']);

  // Same proposal, no seats left. Editing the proposal and choosing hours are separate steps.
  proposal.state='pending';
  proposal.booked=0;
  proposal.scheduled=[];
  delete proposal.plan.renewalHours;
  proposal.plan.issue='Completa giorni, orari e PT della proposta.';
  proposal.plan.slots=[];
  tables.appointments=previous;
  await page.evaluate(()=>SupabaseSync.pullAll());
  await openPackage();
  await page.getByText('Rinnovo da completare',{exact:true}).waitFor();
  const manual = page.locator('#pkg-manual-renewal');
  assert.equal(await manual.isVisible(),false);
  assert.equal(writes.length,3);
  await button('Completa rinnovo').click();
  await page.fill('[name=startDate]','2026-10-26');
  await page.fill('[name=amount0]','210');
  assert.equal(await page.locator('#locked-slots span').count(),12);
  await button('Salva proposta').click();
  await confirm.waitFor();
  assert.equal(writes.length,4);
  assert.equal(writes[3].action,'edit');
  assert.equal(writes[3].startDate,'2026-10-26');
  const empty = await selectHours(1);
  assert.equal(writes.length,4);
  await empty.hours.first().fill('12:00');
  await confirmHours([{day:1,time:'12:00'}]);
  assert.deepEqual(writes.map(x=>x.action),['edit','edit','confirm','edit','confirm']);
  assert.ok(writes.every(x=>!x.paidNow && !x.payment));

  // Failed lookup cannot make a second renewal available.
  failList=true;
  await openPackage();
  const retry=button('Riprova verifica rinnovo');
  await retry.waitFor();
  await page.evaluate(()=>App._setPackageWorkspace('finance'));
  assert.equal(await manual.isVisible(),false);
  failList=false;
  hasProposal=false;
  await retry.click();
  await page.waitForFunction(()=>document.getElementById('pkg-expected-renewal').hidden);
  assert.equal(await manual.isVisible(),true);
  assert.equal(writes.length,5);
  assert.deepEqual(errors,[]);
});
