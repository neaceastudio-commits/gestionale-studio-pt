const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'app/calendario-studio/js/app.js'), 'utf8');

function assert(label, condition) {
  if (!condition) throw new Error(`FAIL ${label}`);
  process.stdout.write(`PASS ${label}\n`);
}

const clients = [{
  id: 'client-1',
  nome: 'Mario',
  cognome: 'Rossi',
  ptAssegnato: 'pt-old',
  notes: '',
  active: true,
}];
const operators = [
  { id: 'pt-old', nome: 'Paolo', cognome: 'Vecchio', roles: ['PT'], active: true },
  { id: 'pt-new', nome: 'Nina', cognome: 'Nuova', roles: ['PT'], active: true },
];
const appointments = [
  { id: 'future-single', serviceId: 'pt11', clientIds: ['client-1'], operatorId: 'pt-old', date: '2099-07-30', startTime: '10:00', status: 'prenotato' },
  { id: 'future-shared', serviceId: 'pt12', clientIds: ['client-1', 'client-2'], operatorId: 'pt-old', date: '2099-07-31', startTime: '11:00', status: 'prenotato' },
  { id: 'completed', serviceId: 'pt11', clientIds: ['client-1'], operatorId: 'pt-old', date: '2099-07-20', startTime: '10:00', status: 'fatto' },
];
const calls = [];
const toasts = [];
let pullCount = 0;
let respond = async () => ({ status: 'pending', effectiveDate: '2099-07-25' });
let calendarRenders = 0;

const elements = {
  'transfer-new-operator': { value: 'pt-new' },
  'transfer-effective-date': { value: '2099-07-25' },
  'modal-overlay': { classList: { remove() {} } },
  'toast-area': { appendChild() {} },
  'view-clients': { classList: { contains() { return false; } } },
};
const State = {
  getClients: () => clients,
  getOperators: () => operators,
  getAppointments: () => appointments,
  saveClients(next) {
    clients.splice(0, clients.length, ...next);
  },
  saveAppointments(next) {
    appointments.splice(0, appointments.length, ...next);
  },
};
const Services = {
  getService(serviceId) {
    return { id: serviceId, requiredRoles: ['PT'] };
  },
  canBookAppointment() {
    return { ok: true, errors: [] };
  },
};
const document = {
  addEventListener() {},
  querySelector() { return null; },
  querySelectorAll() { return []; },
  getElementById(id) { return elements[id] || null; },
  createElement() {
    return {
      className: '',
      textContent: '',
      classList: { add() {}, remove() {} },
      remove() {},
    };
  },
  body: { style: {} },
};
const context = {
  State,
  Services,
  document,
  window: {
    location: { search: '' }, addEventListener() {},
    CalendarAudit: { async call(operation, payload) { calls.push({operation, payload}); return respond(); } },
  },
  crypto: require('node:crypto'),
  location: { search: '' },
  URLSearchParams,
  CONFIG: { SHEETS: { enabled: false } },
  SupabaseSync: {
    async pullAll() { pullCount += 1; },
  },
  Sheets: { pushClient() {}, pushAppointment() {} },
  Clients: { render() {} },
  Calendar: { render() { calendarRenders += 1; } },
  console,
  fetch,
  confirm: () => true,
  alert() {},
  setTimeout,
  clearTimeout,
};

vm.createContext(context);
vm.runInContext(`${appSource}\nglobalThis.TestApp = App;`, context);
const App = context.TestApp;
vm.runInContext("UI.showToast = emitToast", Object.assign(context, {emitToast:message=>toasts.push(message)}));

(async () => {
  App.portalPt = {
    enabled: true,
    authorized: true,
    operator: operators[0],
    opParam: 'pt-old',
    emailParam: '',
    accessParam: 'signed',
  };
  await App._transferClient('client-1');
  assert('Il PT non può trasferire un cliente', calls.length === 0);

  App.portalPt.enabled = false;
  await App._transferClient('client-1');
  assert('L’interfaccia invia un solo trasferimento', calls.length === 1 && calls[0].operation === 'client_transfer');
  assert('Il server riceve data e referente precedente', calls[0].payload.effectiveDate === '2099-07-25' && calls[0].payload.previousTrainerId === 'pt-old');
  assert('La programmazione lascia referente e appuntamenti invariati', clients[0].ptAssegnato === 'pt-old' && appointments[0].operatorId === 'pt-old' && pullCount === 0);
  assert('La conferma indica la programmazione', toasts.at(-1).includes('programmato'));

  respond = async () => ({error:'Risposta non confermata'});
  await App._transferClient('client-1');
  const pendingRequestId = calls.at(-1).payload.requestId;
  await App._transferClient('client-1');
  assert('Il tentativo dopo un errore riusa lo stesso identificativo', calls.at(-1).payload.requestId === pendingRequestId);
  assert('Un errore resta visibile e il calendario non dichiara il trasferimento completato', toasts.at(-1).includes('non confermata') && calendarRenders === 0);

  let release;
  respond = () => new Promise(resolve => { release = resolve; });
  const countBefore = calls.length;
  const first = App._transferClient('client-1');
  await App._transferClient('client-1');
  assert('Il doppio clic non invia due volte il trasferimento', calls.length === countBefore + 1);
  release({status:'applied',moved:1,preserved:1});
  await first;
  assert('Dopo un cambio effettivo, il Calendario rilegge i dati dal server', pullCount === 1 && calendarRenders === 1);
  assert('L’interfaccia mostra quante sedute sono state preservate', toasts.at(-1).includes('1 conservate'));
})().catch(error => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
