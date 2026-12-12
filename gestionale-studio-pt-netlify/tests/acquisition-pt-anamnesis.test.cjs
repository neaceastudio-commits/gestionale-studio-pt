const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(
  process.env.ACQUISITION_TEST_HTML || path.join(__dirname, '../app/acquisizione/index.html'),
  'utf8',
);
const helpers = [
  'manualAcquisitionSection', 'isCoachingService', 'defaultAcquisitionSection', 'leadAcquisitionSection',
  'isOpenLead', 'isActivePtLead', 'isPtRestricted', 'acquisitionOwnerId', 'stripPtTracking',
  'apriScheda', 'sr', 'normSrv', 'anamnesiReceipts', 'coachingAnamnesi', 'coachingLabel',
  'renderCoachingAnamnesi', 'stripAnamnesiData', 'ptVisitReport', 'leadNoteParts',
  'visibleLeadNote', 'renderPtVisit', 'legacyLeadTail', 'fmtData', 'fmtDataOra', 'escapeHtml',
];
function readDefinition(prefix) {
  const start = html.indexOf('\n' + prefix);
  assert.notEqual(start, -1, prefix);
  const body = html.slice(start + 1);
  return body.slice(0, body.search(/\n(?:function |async function |const |let |<\/script>)/));
}
const code = [
  readDefinition('const COACHING_LABELS=').split('\n')[0],
  ...helpers.map(name => readDefinition('function ' + name + '(')),
].join('\n');

function sheet(impressioni, extra = {}) {
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, { style: {}, dataset: {} });
    return elements.get(id);
  };
  const context = vm.createContext({
    value: impressioni, document: { getElementById }, showView() {},
    idCorrente: '', accessState: { authorized: true, mode: 'admin' },
    acquisizioni: [{ id: 'qa', impressioni, ...extra }],
  });
  vm.runInContext(code, context);
  vm.runInContext("apriScheda('qa')", context);
  return {
    content: getElementById('sch-content').innerHTML,
    note: vm.runInContext('visibleLeadNote(value)', context),
    retained: vm.runInContext('legacyLeadTail(value)', context),
  };
}

const answers = {
  obiettivo: 'Obiettivo collaudo 01',
  obiettivo_libero: 'Obiettivo collaudo 02',
  esperienza: 'Esperienza collaudo 03',
  inattivo: 'Attività collaudo 04',
  sport: 'Sport collaudo 05',
  sessioni_pref: 'Frequenza collaudo 06',
  orari: ['Lunedì collaudo 07', 'Mercoledì collaudo 08'],
  contatto_emergenza: 'Contatto collaudo 09',
  patologie: 'Patologie collaudo 10',
  farmaci: 'Farmaci collaudo 11',
  infortuni: 'Infortuni collaudo 12',
  limitazioni: 'Limitazioni collaudo 13',
  stress: 'Stress collaudo 14',
  sonno: 'Sonno collaudo 15',
  note: 'Nota cliente collaudo 16\nDettaglio <sintetico> su più righe',
};
function block(marker, data) {
  return `[ANAMNESI_${marker}]\n${JSON.stringify(data)}\n[/ANAMNESI_${marker}]`;
}

test('the integrated PT card shows every answer and keeps internal notes separate after editing', () => {
  const record = [
    'Contattare dopo il collaudo.',
    'Codice fiscale: RSSMRA85T10A562S',
    'Indirizzo per fattura: Via Collaudo 42',
    'CAP: 09100',
    '[ANAMNESI_RICEVUTA] 2026-11-29T09:00:00Z | Nutrizione, PT',
    block('PT', answers),
  ].join('\n\n');
  const extra = { servizi: 'Nutrizione, PT', obiettivo: answers.obiettivo, obiettivoLibero: answers.obiettivo_libero };
  const result = sheet(record, extra);
  assert.doesNotMatch(result.note, /ANAMNESI_PT|obiettivo_libero|Codice fiscale/);
  assert.equal(result.note, 'Contattare dopo il collaudo.');
  assert.doesNotMatch(result.content, /ANAMNESI_PT|obiettivo_libero/);
  assert.match(result.content, /Anamnesi PT/);
  assert.match(result.content, /Dati anagrafici e di fatturazione/);
  assert.match(result.content, /Via Collaudo 42/);
  assert.match(result.content, /RSSMRA85T10A562S/);
  for (const answer of Object.values(answers).flat()) {
    assert.ok(result.content.includes(answer.replaceAll('<', '&lt;').replaceAll('>', '&gt;')), answer);
  }
  assert.equal(result.content.split(answers.obiettivo_libero).length - 1, 1);
  assert.ok(result.retained.includes(block('PT', answers)));
  const edited = sheet('Nota aggiornata dal PT.\n\n' + result.retained, extra);
  assert.equal(edited.note, 'Nota aggiornata dal PT.');
  assert.match(edited.content, /Nota cliente collaudo 16/);
  assert.match(edited.content, /Via Collaudo 42/);
});

test('historical PT and Coaching reports remain readable and are preserved during note edits', () => {
  const historical = block('PT_REPORT', { obiettivo: 'Obiettivo storico', note: 'Nota storica', sonno: 'Risposta storica' });
  const coaching = block('COACHING', { obiettivo_primario: 'Obiettivo Coaching', note: 'Nota Coaching' });
  const result = sheet(['Ricontattare domani.', historical, coaching].join('\n\n'));
  assert.equal(result.note, 'Ricontattare domani.');
  assert.match(result.content, /Prima visita · Riepilogo per il PT/);
  assert.match(result.content, /Obiettivo storico/);
  assert.match(result.content, /Anamnesi Coaching/);
  assert.match(result.content, /Obiettivo Coaching/);
  assert.ok(result.retained.includes(historical));
  assert.ok(result.retained.includes(coaching));
});

test('an incomplete or invalid PT payload stays out of the internal note', () => {
  const result = sheet('Promemoria Studio\n\n[ANAMNESI_PT]\n{ non valido');
  assert.equal(result.note, 'Promemoria Studio');
  assert.match(result.content, /Il riepilogo dell’anamnesi non è disponibile/);
  assert.doesNotMatch(result.content, /ANAMNESI_PT|non valido/);
});
