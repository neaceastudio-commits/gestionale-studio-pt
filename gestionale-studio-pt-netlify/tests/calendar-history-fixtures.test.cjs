const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const root = process.env.CALENDAR_TEST_ROOT || path.resolve(__dirname, '..');

test('Storico esclude soltanto i due profili di prova Baiobit e aggiorna il conteggio', () => {
  const clients = [
    { id: 'qa_baiobit_e2e_mx24x0pa', nome: 'Collaudo', cognome: 'Baiobit mx24x0pa', active: false },
    { id: 'qa_baiobit_control_mx24x0pa', nome: 'Controllo', cognome: 'Baiobit mx24x0pa', active: false },
    { id: 'archive', nome: 'Ada', cognome: 'Storico', active: false },
    { id: 'qa_baiobit_e2e_mx24x0pa-other', nome: 'Profilo', cognome: 'Distinto', active: false },
    { id: 'active', nome: 'Bruno', cognome: 'Attivo', active: true },
  ];
  const panel = { innerHTML: '' };
  const context = vm.createContext({
    CONFIG: { SERVICES: {}, PACKAGE_SERVICE_MAP: {} },
    State: { getClients: () => clients, getAppointments: () => [] },
    document: { getElementById: id => id === 'view-clients' ? panel : null },
  });
  for (const script of ['package-ledger', 'pt-session-model', 'services', 'calendar-client-directory', 'clients']) {
    const file = path.join(root, 'app/calendario-studio/js', script + '.js');
    vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
  }
  vm.runInContext('Clients.render()', context);
  assert.match(panel.innerHTML, /Bruno Attivo/);
  vm.runInContext("Clients.setView('history')", context);
  assert.doesNotMatch(panel.innerHTML, /(?:Collaudo|Controllo) Baiobit/, 'I due profili Baiobit devono essere assenti');
  assert.match(panel.innerHTML, /Ada Storico/);
  assert.match(panel.innerHTML, /Profilo Distinto/);
  assert.match(panel.innerHTML, /Storico <span>2<\/span>/);
  assert.doesNotMatch(panel.innerHTML, /Bruno Attivo/);
  assert.equal(clients.length, 5);
});
