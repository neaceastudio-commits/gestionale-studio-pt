const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const operators = [
  { id: 'owner-test', nome: 'Referente Studio' },
  { id: 'pt-test', nome: ' Ugo ' },
  { id: 'other-pt-test', nome: 'Anna <Verdi>' },
];

function dashboard() {
  let initAudit;
  let finishSession;
  let greeting;
  const session = new Promise(resolve => { finishSession = resolve; });
  const panel = {
    set innerHTML(html) {
      const match = html.match(/<div class="page-title">(.*?)<\/div>/);
      const name = { textContent: '' };
      greeting = match[1].includes('id="dashboard-greeting"')
        ? { hidden: true, querySelector: () => name }
        : null;
      const base = match[1].split('<span')[0].replace(/<[^>]+>/g, '');
      this.title = () => greeting && !greeting.hidden ? `${base}, ${name.textContent}` : base;
    },
  };
  const context = vm.createContext({
    window: { addEventListener() {} },
    location: { search: '?op=owner-test' },
    sessionStorage: { getItem: () => 'synthetic-session', setItem() {} },
    URLSearchParams,
    fetch: () => session,
    setInterval() {},
    document: {
      addEventListener: (event, handler) => { if (!initAudit && event === 'DOMContentLoaded') initAudit = handler; },
      getElementById: id => id === 'view-dashboard' ? panel : id === 'dashboard-greeting' ? greeting : null,
      querySelector: () => ({ append() {} }),
      createElement: () => ({}),
    },
    State: { getClients: () => [], getOperators: () => operators },
    Services: { getAppointmentsForDate: () => [], getKPIForDate: () => ({}) },
    Clients: {},
  });
  for (const script of ['calendar', 'calendar-audit', 'app']) {
    const file = path.join(__dirname, '../app/calendario-studio/js', `${script}.js`);
    vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
  }
  return {
    render: () => vm.runInContext('Calendar.renderDashboard()', context),
    title: () => panel.title(),
    async verifySession(actor) {
      const ready = initAudit();
      finishSession({ ok: Boolean(actor), status: actor ? 200 : 401, json: async () => ({ actor }) });
      await ready;
    },
    setPortalAccess(authorized, operator) {
      context.operator = operator;
      vm.runInContext(`Object.assign(App.portalPt, { enabled: true, authorized: ${authorized}, operator })`, context);
    },
  };
}

test('il saluto usa il PT autorizzato anche se il link indica un altro operatore', () => {
  const calendar = dashboard();
  calendar.setPortalAccess(true, operators[1]);
  calendar.render();
  assert.equal(calendar.title(), 'Buongiorno, Ugo');
});

test('il saluto si personalizza quando arriva la verifica della sessione e resta corretto al nuovo render', async () => {
  const calendar = dashboard();
  calendar.render();
  assert.equal(calendar.title(), 'Buongiorno');
  await calendar.verifySession({ id: operators[2].id, role: 'pt' });
  assert.equal(calendar.title(), 'Buongiorno, Anna <Verdi>');
  calendar.render();
  assert.equal(calendar.title(), 'Buongiorno, Anna <Verdi>');
});

test('il nome della Direzione compare se verificato, mentre un accesso scaduto lascia il saluto generico', async () => {
  const owner = dashboard();
  await owner.verifySession({ id: operators[0].id, role: 'owner' });
  owner.render();
  assert.equal(owner.title(), 'Buongiorno, Referente Studio');

  const expired = dashboard();
  expired.setPortalAccess(false, operators[0]);
  expired.render();
  await expired.verifySession(null);
  assert.equal(expired.title(), 'Buongiorno');
});
