const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const calendarRoot = path.join(root, 'app/calendario-studio');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

function assert(label, condition) {
  if (!condition) throw new Error(`FAIL ${label}`);
  process.stdout.write(`PASS ${label}\n`);
}

const indexSource = read('app/calendario-studio/index.html');
const policySource = read('app/calendario-studio/js/renewal-policy.js');
const appSource = read('app/calendario-studio/js/app.js');
const supabaseSource = read('app/calendario-studio/js/supabase.js');
const servicesSource = read('app/calendario-studio/js/services.js');
const packageLedgerSource = read('app/calendario-studio/js/package-ledger.js');
const clientsSource = read('app/calendario-studio/js/clients.js');
const uiFixesSource = read('app/calendario-studio/css/ui-fixes.css');
const portalSource = read('app/portale-personal-trainer/index.html');
const acquisitionSource = read('app/acquisizione/index.html');
const accessFunctionSource = read('netlify/functions/pt-access-email.js');
const ptAuthSource = read('netlify/functions/lib/pt-auth.js');
const appleFunctionSource = read('netlify/functions/apple-calendar.js');
const calendarGateway = read('netlify/functions/lib/calendar-audit-endpoint.js');
const recordPaymentSource = appSource.slice(
  appSource.indexOf('async _recordPackagePayment(clientId)'),
  appSource.indexOf('async _updatePackageCycleAmount(clientId)')
);

[
  ['Apple Calendar CSS', indexSource.includes('css/apple-calendar.css')],
  ['Apple Calendar pulsante', indexSource.includes('js/apple-operativo.js') &&
    appSource.includes('AppleOperativo?.mount(appt') && read('app/calendario-studio/js/apple-calendar.js').includes('App.openAppleCalendar = function')],
  ['Apple Calendar script', indexSource.includes('js/apple-calendar.js')],
  ['Registro rinnovi caricato', indexSource.includes('js/package-ledger.js')],
  ['Rinnovo pacchetto', appSource.includes('_renewPackageAppointments(clientId)')],
  ['Rinnovo con registro economico', appSource.includes('RenewalPolicy.renew([currentClient],currentClient, metrics') && policySource.includes('PackageLedger.renew(c,metrics,')],
  ['Frequenza impostata nel rinnovo', appSource.includes('id="renew-slots"') && appSource.includes('frequency:slots.length') && appSource.includes('packageFrequency: frequency')],
  ['Sedute adeguate alla nuova frequenza', appSource.includes('_onRenewalFrequencyChange()') && appSource.includes('currentSessions / currentDaysPerWeek')],
  ['Giorni del nuovo ciclo separati dal ciclo corrente', appSource.includes('name="pkg-renew-day"') && appSource.includes('_selectedRenewalDays()')],
  ['Sedute future fuori dal nuovo piano bloccate', appSource.includes('futureOutsidePlan') && appSource.includes('non rispettano i nuovi giorni')],
  ['Prima lezione effettiva mostrata prima del rinnovo', appSource.includes('_firstRenewalPlanDate') && appSource.includes('id="pkg-renew-plan-preview"') && appSource.includes('validation.rows.entries()')],
  ['Conferma mostra la prima lezione dopo i conflitti', appSource.includes('firstEffectiveAppointment') && appSource.includes('Date precedenti saltate per conflitto')],
  ['Orario del rinnovo scelto esplicitamente', appSource.includes('App._renewChoice()') && appSource.includes('RenewalPolicy.plan(group,fromDate,sessions,choice)') && !appSource.includes("const renewalDefaultTime = renewalDefaultAppointment?.startTime || '09:00'")],
  ['Coerenza frequenza e giorni obbligatoria', packageLedgerSource.includes('richiede esattamente') && packageLedgerSource.includes('frequency: values.frequency')],
  ['Frequenza conservata nello storico cicli', packageLedgerSource.includes("frequency: String(client?.packageFrequency || '')") && appSource.includes('Frequenza e giorni')],
  ['Incassi separati dal rinnovo', appSource.includes('_recordPackagePayment(clientId)')],
  ['Incasso precaricato nel valore reale del campo', appSource.includes('id="pkg-payment-amount"') && appSource.includes('value="${currentFinance.balance.toFixed(2)}"') && !appSource.includes('placeholder="${currentFinance.balance.toFixed(2)}"')],
  ['Incasso normalizzato prima del registro', recordPaymentSource.includes('PackageLedger.parseMoneyInput(rawAmount)') && recordPaymentSource.includes('amount: normalizedAmount')],
  ['Pulsante incasso sbloccato dopo errore', recordPaymentSource.includes('submitButton.disabled = true') && recordPaymentSource.includes('submitButton.disabled = false')],
  ['Pagamenti separati dalla vista lezioni', appSource.includes("_setPackageWorkspace(mode = 'lessons')") && appSource.includes('package-finance-only" hidden')],
  ['Rettifica saldo tracciata', appSource.includes('_reconcilePackagePayment(clientId)') && packageLedgerSource.includes('function reconcilePaidTotal')],
  ['Storno incasso tracciato', appSource.includes('_reversePackagePayment(clientId, paymentId)') && packageLedgerSource.includes('function reversePayment')],
  ['Incassi pacchetto non bloccati da Sheets', appSource.includes('_syncPackageClientAfterPrimarySave(updated, \'incasso pacchetto\')') && !appSource.includes('await Sheets.pushClient(updated);')],
  ['Incasso salvato con PATCH mirato senza upsert', recordPaymentSource.includes('SupabaseSync.updateClientPackageFinance(updated)') && !recordPaymentSource.includes('SupabaseSync.pushClient(updated)')],
  ['Rollback rinnovo parziale', appSource.includes('_rollbackPackageRenewalRemote')],
  ['Annullamento ultimo rinnovo disponibile', appSource.includes('_undoLastPackageRenewal(clientId)') && packageLedgerSource.includes('function undoLastRenewal')],
  ['Annullamento rinnovo protetto da sedute e incassi', packageLedgerSource.includes('sedute già fatte o no-show') && packageLedgerSource.includes('Storna prima gli incassi')],
  ['Rinnovo annullato conservato nello storico', appSource.includes('Rinnovo annullato') && packageLedgerSource.includes('voidedRenewals')],
  ['Export pagamenti CSV', clientsSource.includes('exportPackagePayments(clientId')],
  ['Export segnala i rinnovi annullati', clientsSource.includes("cycle.voidedAt ? 'Rinnovo annullato'") && clientsSource.includes("'Motivo annullamento'" )],
  ['Separazione cicli', appSource.includes('_confirmCurrentPackageCycle(clientId)')],
  ['Doppio PT controllato', servicesSource.includes('canShareTrainer(appt.serviceId, operatorConflicts)') && appSource.includes('App._forcedAuditLines(before.notes)')],
  ['Storico clienti', clientsSource.includes('renderHistorySummary(clients)')],
  ['Flusso non rinnovo', clientsSource.includes('markNotRenewing(clientId)')],
  ['Riattivazione cliente', clientsSource.includes('reactivate(clientId)')],
  ['Filtro PT firmato', appSource.includes("action: 'verify_token'")],
  ['Portale accetta la sessione Dashboard', portalSource.includes('const accessToken = params.get("access")') && portalSource.includes('activatePtSession(pt, accessToken)')],
  ['Directory PT per la Dashboard', accessFunctionSource.includes("action === 'resolve'") && accessFunctionSource.includes('findPersonalTrainer')],
  ['PT cliente separato dal PT delle sedute', appSource.includes('Modifica il PT degli appuntamenti, non il PT assegnato al cliente.')],
  ['Assegnazione PT conservata negli aggiornamenti cliente', supabaseSource.includes('? { pt_assegnato: c.ptAssegnato || c.pt_assegnato || null }')],
  ['Portale usa solo assegnazione esplicita', !portalSource.includes('inferredTrainerId(client.id)')],
  ['Acquisizione assegna solo clienti ancora senza PT', acquisitionSource.includes('if(!currentPt&&p.ptId)patch.pt_assegnato=p.ptId;')],
  ['Trasferimento cliente riservato alla Direzione', appSource.includes('openTransferClient(clientId)') && appSource.includes('if (!App.guardStudioManagement()) return;')],
  ['Trasferimento delegato a un’operazione tracciata', appSource.includes("CalendarAudit.call('client_transfer', { ...payload, requestId: App._clientTransferRequest.id })") && calendarGateway.includes("db('rpc/calendar_pt_client_transfer'")],
  ['Istruzioni indicano l’assegnazione della seduta al sostituto', appSource.includes('Per una sostituzione, assegna la seduta al PT che la svolgerà.')],
  ['Anteprima distingue le prenotazioni da verificare dal totale confermato', appSource.includes('Prenotazioni individuali del referente da verificare:') && appSource.includes('Il totale effettivo è confermato dal server alla decorrenza.')],
  ['Anteprima del trasferimento limitata alle sedute individuali del referente', appSource.includes("appt.date >= fromDate") && appSource.includes("appt.status === 'prenotato'") && appSource.includes('appt.clientIds.length === 1 && appt.operatorId && appt.operatorId === previousTrainerId')],
  ['Comando trasferimento nascosto ai PT', /ptMode\s*\?\s*''\s*:\s*showingHistory\s*\?[^:]*:\s*\x60[^\x60]*?App\.openEditClient/.test(clientsSource) && clientsSource.includes('App.openTransferClient(')],
  ['Riepiloghi clienti contenuti nelle proprie colonne', clientsSource.includes('data-table client-data-table') && uiFixesSource.includes('.client-data-table .session-mini') && uiFixesSource.includes('white-space: normal;')],
  ['Token PT firmato', ptAuthSource.includes('function signAccessToken') && accessFunctionSource.includes("require('./lib/pt-auth')")],
  ['Funzione Apple Calendar', appleFunctionSource.includes('exports.handler') && appleFunctionSource.includes('BEGIN:VCALENDAR')],
].forEach(([label, condition]) => assert(label, condition));

assert('App completa non troncata', Buffer.byteLength(appSource) > 100000);
assert('Servizi completi non troncati', Buffer.byteLength(servicesSource) > 20000);
assert('Clienti completi non troncati', Buffer.byteLength(clientsSource) > 22000);
assert('Registro pacchetti completo', Buffer.byteLength(packageLedgerSource) > 9000);

const clients = [
  { id: 'client-own', ptAssegnato: 'pt-own', active: true },
  { id: 'client-other', ptAssegnato: 'pt-other', active: true },
];
const appointments = [
  { id: 'own-op', date: '2099-07-23', operatorId: 'pt-own', clientIds: ['client-other'], status: 'prenotato' },
  { id: 'own-client', date: '2099-07-23', operatorId: 'pt-other', clientIds: ['client-own'], status: 'prenotato' },
  { id: 'unrelated', date: '2099-07-23', operatorId: 'pt-other', clientIds: ['client-other'], status: 'prenotato' },
];
const operators = [
  { id: 'pt-own', nome: 'Paolo', cognome: 'Proprio', email: 'paolo@qa.test' },
  { id: 'pt-other', nome: 'Altro', cognome: 'Trainer', email: 'altro@qa.test' },
];

const State = {
  getClients: () => clients,
  getAppointments: () => appointments,
  getOperators: () => operators,
  saveClients() {},
};
const toastArea = { appendChild() {} };
const document = {
  addEventListener() {},
  querySelector() { return null; },
  querySelectorAll() { return []; },
  getElementById(id) { return id === 'toast-area' ? toastArea : null; },
  createElement() {
    return {
      style: {}, append() {},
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
  document,
  window: { location: { search: '' }, addEventListener() {} },
  location: { search: '' },
  URLSearchParams,
  CONFIG: { SHEETS: { enabled: false } },
  SupabaseSync: { pushClient() {} },
  Sheets: { pushClient() {} },
  console,
  fetch,
  setTimeout,
  clearTimeout,
};
vm.createContext(context);
context.PackageSchedule = require('../app/calendario-studio/js/package-schedule');
vm.runInContext(policySource,context);
vm.runInContext(`${packageLedgerSource}\nglobalThis.TestPackageLedger = PackageLedger;`, context);
vm.runInContext(`${appSource}\nglobalThis.TestApp = App;`, context);
const App = context.TestApp;
const UiLedger = context.TestPackageLedger;
const originalGetElementById = document.getElementById;
const originalQuerySelectorAll = document.querySelectorAll;
const renewalFields = {
  'pkg-renew-frequency': {
    value: '3x settimana',
    getAttribute(name) {
      return name === 'data-current-days-per-week' ? '2' : (name === 'data-current-sessions' ? '8' : '');
    },
  },
  'pkg-renew-plan-preview': { append() {} },
  'pkg-renew-count': { value: '8' },
  'pkg-renew-start': { value: '2099-07-27', dataset:{client:'schedule'} },
  'renew-all': {}, 'renew-picked': {},
  'renew-slots': {
    dataset:{},
    set innerHTML(markup) {
      this.inputs=Array.from(markup.matchAll(/type="checkbox" checked value="(\d)"/g),m=>({value:m[1],checked:true}));
    },
    querySelectorAll(selector) { return selector==='input' ? this.inputs : this.inputs.filter(x=>x.checked); }
  },
};
document.getElementById = id => renewalFields[id] || originalGetElementById.call(document, id);
const schedule = {id:'schedule',packageTypes:['PT 1:1'],ptAssegnato:'pt-own'};
const slots = [1,3,5].map(day=>({day,time:'17:00',duration:60}));
const setHours = times => {
  const start='2099-07-01';
  const cycle={id:'cycle',startDate:start,operatorId:'pt-own'};
  schedule.notes='[NEACEA-PACKAGE-LEDGER-V1]'+JSON.stringify({version:1,cycles:[cycle]})+'[/NEACEA-PACKAGE-LEDGER-V1]'+
    '[NEACEA-SCHEDULE-V1]'+JSON.stringify({version:1,cycle:{cycleId:cycle.id,start},patterns:[{from:start,slots:times}]})+'[/NEACEA-SCHEDULE-V1]';
};
context.Services={getClient:id=>id===schedule.id?schedule:null};
setHours(slots);
const plan=App._renewalPlanValidation();
assert('Orari abituali letti dal ciclo attivo', plan.ok && plan.days.length===3 && plan.time==='17:00');
require('node:assert/strict').throws(()=>UiLedger.renew(schedule,{},{
  sessions:12,frequency:'3x settimana',days:['Lunedì','Mercoledì'],startDate:'2099-07-27',amount:200,paidNow:0
}),/richiede esattamente 3/);
App._onRenewalFrequencyChange();
assert('Passaggio 2x da otto sedute a 3x propone dodici sedute', renewalFields['pkg-renew-count'].value === '12');
renewalFields['pkg-renew-count'].value = '8';
assert('Rinnovo 3x con otto sedute avvisato', App._renewalPlanValidation().ok && App._renewalPlanValidation().warning);
const partial=App._updateRenewalPlanPreview();
const preview=renewalFields['pkg-renew-plan-preview'];
assert('Avviso visibile senza bloccare le otto date',partial.ok && partial.rows.length===8 && preview.className.includes('warn') && preview.textContent.includes(partial.warning));
renewalFields['pkg-renew-count'].value = '12';
const consistent=App._updateRenewalPlanPreview();
assert('Avviso rimosso dopo cambio quantità', !renewalFields['pkg-renew-plan-preview'].className.includes('warn'));
assert('Rinnovo 3x con dodici sedute coerente', consistent.ok && !consistent.warning && consistent.rows.length===12);
for(const box of renewalFields['renew-slots'].inputs)box.checked=false;
assert('Nessuna fascia scelta blocca il rinnovo',!App._renewalPlanValidation().ok);
for(const box of renewalFields['renew-slots'].inputs)box.checked=box.value!=='5';
const subset=App._renewalPlanValidation();
assert('Rinnovo su due fasce scelte',subset.ok && subset.frequency==='2 volte a settimana' && subset.rows.every(row=>[1,3].includes(row.day)));
setHours([{day:1,time:''}]);
assert('Rinnovo senza orario esplicito bloccato', !App._renewalPlanValidation().ok);
assert('Prima data reale calcolata dai giorni scelti', App._firstRenewalPlanDate('2099-07-28', '17:00', ['Mercoledì', 'Venerdì']) === '2099-07-29');
const undoFixtureClient = {
  id: 'client-undo-ui',
  nome: 'Undo',
  cognome: 'Fixture',
  packageTypes: ['PT 1:1'],
  packageFrequency: '2x settimana',
  giorniSettimana: ['Martedì', 'Giovedì'],
  packageStart: '2099-07-01',
  packageCycleStart: '2099-07-01',
  sessionsTotal: 8,
  sessionsRemaining: 0,
  importo: 200,
  statoPagamento: 'Da pagare',
  notes: '',
};
const undoFixtureRenewal = UiLedger.renew(undoFixtureClient, {
  total: 8,
  completed: 8,
  scheduled: 0,
  remaining: 0,
  cycleStart: '2099-07-01',
}, {
  sessions: 12,
  startDate: '2099-07-28',
  amount: 320,
  paidNow: 0,
  frequency: '3x settimana',
  days: ['Martedì', 'Giovedì', 'Venerdì'],
}, {
  now: '2099-07-28T10:00:00.000Z',
  idFactory: () => 'cycle-undo-ui',
});
appointments.push({
  id: 'undo-created',
  serviceId: 'pt11',
  clientIds: [undoFixtureClient.id],
  date: '2099-07-28',
  startTime: '17:00',
  status: 'prenotato',
  createdAt: Date.parse('2099-07-28T10:00:01.000Z'),
  notes: 'Rinnovo pacchetto da 2099-07-28\n[CICLO-PACCHETTO 2099-07-28]\n[CICLO-PACCHETTO-ID cycle-undo-ui]',
}, {
  id: 'undo-carried',
  serviceId: 'pt11',
  clientIds: [undoFixtureClient.id],
  date: '2099-07-29',
  startTime: '17:00',
  status: 'prenotato',
  createdAt: Date.parse('2099-07-20T10:00:00.000Z'),
  notes: '[CICLO-PACCHETTO 2099-07-28]\n[CICLO-PACCHETTO-ID cycle-undo-ui]',
});
const undoAppointmentPlan = App._packageRenewalUndoAppointmentPlan(
  { ...undoFixtureRenewal.client, packageTypes: ['PT 1:1'] },
  undoFixtureRenewal.cycle,
  undoFixtureRenewal.ledger.cycles[0]
);
assert('Ripristino riconosce sedute create e trasferite del rinnovo', undoAppointmentPlan.created.length === 1 && undoAppointmentPlan.restored.length === 1 && undoAppointmentPlan.unknown.length === 0);
appointments.splice(-2, 2);
document.getElementById = originalGetElementById;
document.querySelectorAll = originalQuerySelectorAll;
App.portalPt = {
  enabled: true,
  authorized: true,
  operator: operators[0],
  opParam: 'pt-own',
  emailParam: 'paolo@qa.test',
  accessParam: 'signed-token',
};

assert('PT modifica il proprio cliente', App.canEditClient('client-own'));
assert('PT non modifica clienti altrui', !App.canEditClient('client-other'));
assert('PT vede appuntamento assegnato come operatore', App.canViewAppointment(appointments[0]));
assert('PT non vede seduta del proprio cliente assegnata a un collega', !App.canViewAppointment(appointments[1]));
assert('PT non vede appuntamenti estranei', !App.canViewAppointment(appointments[2]));
assert('Elenco PT contiene solo clienti assegnati', App.visibleClients().length === 1 && App.visibleClients()[0].id === 'client-own');
App._updateClientPackagePlan('client-own', {
  days: ['Lunedì'],
  packageStart: '2099-07-01',
  ptAssegnato: 'pt-other',
});
assert('Ripianificazione pacchetto non cambia il PT del cliente', clients[0].ptAssegnato === 'pt-own');

const serviceContext = {
  State,
  App,
  CONFIG: {
    SERVICES: {},
    ROOMS: {},
    STATUS: {},
    workHours: { start: '08:00', end: '20:00' },
  },
  console,
};
vm.createContext(serviceContext);
vm.runInContext(`${servicesSource}\nglobalThis.TestServices = Services;`, serviceContext);
const visibleAppointments = serviceContext.TestServices.getAppointmentsForDate('2099-07-23');
assert('Vista calendario PT filtra gli appuntamenti estranei', visibleAppointments.length === 1 && visibleAppointments[0].id === 'own-op');

process.env.PT_ACCESS_SECRET = 'calendar-release-regression-secret';
process.env.SUPABASE_SECRET_KEY = 'calendar-release-regression-server-key';
const realFetch = global.fetch;
global.fetch = async (url, options) => {
  const value = String(url);
  if (value.includes('/rest/v1/operator_effective_roles') || value.includes('/rest/v1/operators')) {
    return new Response(JSON.stringify([{
      id: 'pt-own',
      operator_id: 'pt-own',
      email: 'paolo@qa.test',
      nome: 'Paolo',
      cognome: 'Proprio',
      roles: ['PT'],
      active: true,
    }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  throw new Error('Richiesta esterna non prevista dal test');
};
const accessFunctionPath = path.join(root, 'netlify/functions/pt-access-email.js');
delete require.cache[require.resolve(accessFunctionPath)];
const accessFunction = require(accessFunctionPath);
const appleFunctionPath = path.join(root, 'netlify/functions/apple-calendar.js');
delete require.cache[require.resolve(appleFunctionPath)];
const appleFunction = require(appleFunctionPath);
const digest = crypto.createHmac('sha256', process.env.PT_ACCESS_SECRET).update('paolo@qa.test|pt-own').digest('hex');
const code = String(parseInt(digest.slice(0, 12), 16) % 1000000).padStart(6, '0');

(async () => {
  const verify = await accessFunction.handler({
    httpMethod: 'POST',
    body: JSON.stringify({ action: 'verify', email: 'paolo@qa.test', operatorId: 'pt-own', code }),
  });
  const verified = JSON.parse(verify.body);
  assert('Login PT restituisce una sessione firmata', verify.statusCode === 200 && verified.token);

  const tokenCheck = await accessFunction.handler({
    httpMethod: 'POST',
    body: JSON.stringify({ action: 'verify_token', token: verified.token }),
  });
  const tokenBody = JSON.parse(tokenCheck.body);
  assert('Sessione firmata valida', tokenCheck.statusCode === 200 && tokenBody.operatorId === 'pt-own');

  const tampered = await accessFunction.handler({
    httpMethod: 'POST',
    body: JSON.stringify({ action: 'verify_token', token: `${verified.token}x` }),
  });
  assert('Sessione alterata rifiutata', tampered.statusCode === 401);

  const calendar = appleFunction._test.buildCalendar([], [], []);
  assert('Feed Apple Calendar valido', calendar.body.includes('BEGIN:VCALENDAR') && calendar.body.includes('END:VCALENDAR'));

  assert('Cartella Calendario completa', fs.readdirSync(path.join(calendarRoot, 'js')).includes('apple-calendar.js'));
  global.fetch = realFetch;
  require('node:child_process').execFileSync(process.execPath,[path.join(__dirname,'apple-caldav-manual-browser.cjs')],{
    stdio:'inherit',env:{...process.env,PLAYWRIGHT_MODULE:require.resolve('playwright',{paths:[path.join(root,'tools/coaching-editor')]})}
  });
})().catch(error => {
  global.fetch = realFetch;
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
