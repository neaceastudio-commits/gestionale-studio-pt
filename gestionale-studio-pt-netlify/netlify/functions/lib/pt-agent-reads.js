'use strict';

const { handler: ptData, loadExerciseArchiveRows } = require('../pt-data');
const { handler: ptMonitor } = require('../pt-monitor');
const { handler: ptBaiobit } = require('../pt-baiobit');
const { loadClientRows, visibleClient } = require('./pt-client-scope');
const { programSummary } = require('./pt-navigation');

const sections = {
  clienti: 'Clienti del Portale PT',
  schede: 'Schede del cliente',
  esercizi_scheda: 'Prescrizione della scheda',
  sedute: 'Registro sedute',
  serie_seduta: 'Risultati della seduta',
  carichi: 'Storico carichi',
  hand_grip: 'Misurazioni Hand Grip',
  anamnesi: 'Anamnesi collegate al cliente',
  baiobit: 'Relazione Baiobit nel Portale PT',
  modelli: 'Archivio Programmi',
  struttura_modello: 'Prescrizione del modello',
  esercizi: 'Archivio esercizi',
  cestino: 'Cestino del Portale PT',
  monitoraggio: 'Monitoraggio Direzione',
  integratori: 'Catalogo Integratori',
  magazzino: 'Magazzino Integratori',
  documenti_integratori: 'Documenti Integratori',
};
const clientSections = new Set(['clienti', 'schede', 'esercizi_scheda', 'sedute', 'serie_seduta', 'carichi', 'hand_grip', 'anamnesi', 'baiobit']);
const tool = {
  type: 'function', name: 'consulta_portale_pt', strict: true,
  description: 'Consulta i dati visibili alla Direzione: cerca clienti, schede e prescrizioni (comprese superserie), sedute e serie, carichi, Hand Grip, presenza di anamnesi e valutazioni Baiobit, modelli, esercizi, cestino, monitoraggio, integratori, giacenze e documenti. Per un cliente usa un nome univoco o il riferimento restituito. Per una scheda, seduta o modello usa anche elemento. Riusa gli stessi criteri per leggere la pagina successiva.',
  parameters: {
    type: 'object', additionalProperties: false, required: ['sezione', 'cliente', 'elemento', 'periodo', 'pagina'],
    properties: {
      sezione: { type: 'string', enum: Object.keys(sections), description:
        'Per la prescrizione o una superserie usa esercizi_scheda. Schede è solo l’elenco delle schede. Per le prestazioni usa sedute, serie_seduta o carichi. Per le quantità precise dei prodotti usa magazzino.' },
      cliente: { type: ['string', 'null'], description: 'Solo nome o cognome, anche parziale, o un riferimento restituito. Ometti parole introduttive, per esempio cliente o fittizio.' },
      elemento: { type: ['string', 'null'], description: 'Solo nome esatto o parziale di scheda, esercizio, modello o prodotto, data ISO della seduta o riferimento. Per consultare un’etichetta inserisci il solo nome del prodotto.' },
      periodo: { type: ['string', 'null'], enum: ['oggi', '7', '30', null] },
      pagina: { type: ['integer', 'null'], minimum: 1, maximum: 10000 },
    },
  },
};

const fields = Object.keys(tool.parameters.properties);
function valid(args) {
  return args && typeof args === 'object' && !Array.isArray(args) && Object.keys(args).length === fields.length &&
    fields.every(field => Object.hasOwn(args, field)) && Object.hasOwn(sections, args.sezione) &&
    [args.cliente, args.elemento].every(value => value === null ||
      (typeof value === 'string' && value.length <= 140 && !/[\u0000-\u001f]/u.test(value))) &&
    tool.parameters.properties.periodo.enum.includes(args.periodo) &&
    (args.pagina === null || (Number.isInteger(args.pagina) && args.pagina >= 1 && args.pagina <= 10000));
}

const text = (value, max = 120) => (typeof value === 'string' || typeof value === 'number') ? String(value).trim().slice(0, max) : '';
const date = value => text(value, 10);
const list = value => Array.isArray(value) ? value : [];
const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const key = value => text(value, 280).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const name = row => [text(row?.nome), text(row?.cognome)].filter(Boolean).join(' ');
const page = (rows, n) => {
  const size = 16;
  const start = (n - 1) * size;
  return { risultati: rows.slice(start, start + size), totale: rows.length, pagina: n,
    prossima_pagina: start + size < rows.length ? n + 1 : null };
};

function match(rows, query, title) {
  const term = key(query);
  if (!term) return rows;
  const exact = rows.filter(row => key(row.riferimento) === term || key(title(row)) === term);
  if (exact.length) return exact;
  const tokens = term.split(/\s+/u);
  return rows.filter(row => tokens.every(token => key(title(row)).includes(token)));
}

function programCard(row, current) {
  const summary = programSummary(row);
  return { riferimento: summary.id, nome: text(summary.data.name) || text(summary.data.period) || 'Scheda',
    periodo: text(summary.data.period), assegnata_il: date(summary.data.assigned_at), aggiornata_il: date(summary.updated_at),
    archiviata: summary.data.archived, mesociclo_attivo: summary.id === current };
}

function prescription(data) {
  const studio = record(data?.pt_studio_state || data?.studio_state);
  const editorDays = list(data?.program?.days || studio.coachingEditorSnapshot?.program?.days);
  if (editorDays.length) return editorDays.flatMap(day => Object.entries(record(day.exercisesByWeek)).flatMap(([week, exercises]) =>
    list(exercises).map(item => {
      const group = list(day.groupsByWeek?.[week]).find(group => list(group.exerciseKeys).includes(item.key));
      return { giorno: text(day.letter || day.name), settimana: text(week), esercizio: text(item.name),
        serie: text(item.sets), ripetizioni: text(item.reps), rir: text(item.rir), recupero: text(item.rest),
        gruppo: group ? { tipo: text(group.type), posizione: list(group.exerciseKeys).indexOf(item.key) + 1,
          giri: text(group.rounds), recupero_tra_giri: text(group.restBetweenRounds) } : undefined,
        prescrizione: list(item.structuredPrescription?.setGroups).slice(0, 12).map(set => ({
          tipo: text(set.kind), serie: text(set.sets), ripetizioni: text(set.reps), intensita: text(set.intensity),
        })),
      };
    })));
  if (Object.keys(record(studio.sheets)).length) return Object.entries(studio.sheets).flatMap(([sheet, rows]) =>
    list(rows).map(item => ({ giorno: text(sheet), esercizio: text(item.name),
      serie: text(item.sets ?? item.serie), ripetizioni: text(item.reps ?? item.ripetizioni),
      rir: text(item.rir), recupero: text(item.rest ?? item.recovery) })));
  return list(data?.giorni).flatMap(day => list(day.esercizi).map(item => ({
    giorno: text(day.nome || day.giorno), esercizio: text(item.nome), serie: text(item.serie),
    ripetizioni: text(item.ripetizioni), recupero: text(item.recupero),
  })));
}

function ptContext(token, readBaiobit) {
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const event = input => ({ httpMethod: 'POST', headers, body: JSON.stringify(input) });
  const latest = new Map();
  async function cached(id, read) {
    if (!latest.has(id)) latest.set(id, read());
    return latest.get(id);
  }
  function readEndpoint(handler, input) {
    return cached(JSON.stringify(input), async () => {
      const response = await handler(event(input));
      if (response.statusCode !== 200) throw Error('Lettura Portale non disponibile.');
      return JSON.parse(response.body);
    });
  }
  return {
    data: input => readEndpoint(ptData, input),
    baiobit: clientId => readEndpoint(readBaiobit, { action: 'read', clientId }),
    monitor: periodo => readEndpoint(ptMonitor, { action: 'overview', period: periodo }),
    clients: () => cached('clienti', () => loadClientRows({
      select: 'id,nome,cognome,active,stato_abbonamento',
    })),
    exercises: () => cached('esercizi', loadExerciseArchiveRows),
    supplements: action => cached('integratori:' + action, async () => {
      const { default: handler } = await import('../supplements.mjs');
      const response = await handler(new Request('https://pt.neacea.com/.netlify/functions/supplements', {
        method: 'POST', headers, body: JSON.stringify({ action }),
      }));
      if (!response.ok) throw Error('Lettura Integratori non disponibile.');
      return response.json();
    }),
  };
}

function dayAndStatus(row) {
  return { riferimento: row.id, data: date(row.appointment_date || row.updated_at),
    pt: text(row.operator_name), stato: row.data?.status === 'draft' ? 'bozza' : 'registrata',
    serie: list(row.data?.rows).length };
}

function grip(row) {
  const data = record(row.data);
  const kg = value => {
    const number = Number(String(value ?? '').replace(',', '.'));
    return Number.isFinite(number) && number > 0 ? Math.round(number * 10) / 10 : null;
  };
  return { data: date(data.measured_on || data.data || row.updated_at || row.created_at),
    dx_kg: kg(data.hand_grip_dx ?? data.handGripDx ?? data.gripDx ?? data.right_kg),
    sx_kg: kg(data.hand_grip_sx ?? data.handGripSx ?? data.gripSx ?? data.left_kg) };
}

async function clientData(ctx, section, client, item, n) {
  if (!client || client.trim().length < 2) return { chiarimento: 'Indica il nome o il riferimento del cliente.' };
  const candidates = match((await ctx.clients()).filter(visibleClient).map(row => ({
    riferimento: row.id, nome: name(row), stato: text(row.stato_abbonamento),
  })), client, row => row.nome);
  if (section === 'clienti' || candidates.length !== 1) {
    return { ...(section === 'clienti' ? {} : { chiarimento: candidates.length ?
      'Ci sono più corrispondenze. Chiedi quale cliente consultare.' : 'Nessun cliente corrispondente nella vista Clienti.' }),
      ...page(candidates, n) };
  }
  const [selected] = candidates;
  if (section === 'baiobit') {
    const outcome = await ctx.baiobit(selected.riferimento);
    const report = outcome.report;
    return { cliente: selected, relazione_collegata: outcome.linked,
      data_anamnesi: date(report?.anamnesisDate), esami: Number(report?.testCount || 0),
      aree: list(report?.areas).map(value => text(value)), stato: text(report?.status) };
  }
  const snapshot = await ctx.data({ action: 'client_snapshot', clientId: selected.riferimento });
  const profile = list(snapshot.clients).find(row => row.id === selected.riferimento);
  if (!profile) return { errore: 'Cliente non disponibile nella vista Clienti.' };
  const trainers = list(snapshot.operators);
  const referent = profile.pt_assegnato || profile.trainer_id || profile.operator_id;
  selected.referente = name(trainers.find(row => row.id === referent)) || 'Non assegnato';
  if (section === 'anamnesi') return { cliente: selected, ...page(list(snapshot.acquisitions).map(row => ({
    data: date(row.data_acquisizione || row.created_at), stato: text(row.stato || row.status),
  })), n) };
  if (section === 'hand_grip') return { cliente: selected, ...page(list(snapshot.physicalMeasurements)
    .filter(row => !row.data?.voided_at).map(grip).filter(row => row.dx_kg !== null || row.sx_kg !== null)
    .sort((a, b) => b.data.localeCompare(a.data)), n) };
  if (section === 'carichi') return { cliente: selected, ...page(match(list(snapshot.loadHistory).map(row => ({
    esercizio: text(row.data?.esercizio), data: date(row.data?.session_date || row.data?.data || row.updated_at),
    serie: text(row.data?.serie), carico: text(row.data?.load ?? row.data?.kg, 40),
    ripetizioni: text(row.data?.reps ?? row.data?.rip, 40), rir: text(row.data?.rir, 25),
  })), item, row => row.esercizio).sort((a, b) => b.data.localeCompare(a.data)), n) };
  if (section === 'sedute' || section === 'serie_seduta') {
    if (!snapshot.sessionHistoryVisible) return { errore: 'Il Registro non è visibile con questa sessione.' };
    const rows = list(snapshot.sessionRecords);
    const summaries = match(rows.map(dayAndStatus), item, row => row.data);
    if (section === 'sedute' || summaries.length !== 1) return { cliente: selected, ...page(summaries, n) };
    const [session] = summaries;
    const row = rows.find(row => row.id === session.riferimento);
    return { cliente: selected, seduta: session, ...page(list(row.data?.rows).map(item => ({
      esercizio: text(item.exercise), carico: text(item.load, 40), ripetizioni: text(item.reps, 40), rir: text(item.rir, 25),
    })), n) };
  }
  const current = list(snapshot.currentPrograms).find(row => row.cliente_id === selected.riferimento);
  const rows = list(snapshot.programs).filter(row => !row.data?.archived);
  const active = current?.program_id || [...rows].sort((a,b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) ||
    String(b.id).localeCompare(String(a.id)))[0]?.id;
  const cards = rows.map(row => programCard(row, active));
  const found = section === 'esercizi_scheda' && !item ? cards.filter(row => row.mesociclo_attivo) : match(cards, item, row => row.nome);
  if (section === 'schede' || found.length !== 1) return { cliente: selected, ...page(found, n) };
  const [sheet] = found;
  const raw = rows.find(row => row.id === sheet.riferimento);
  return { cliente: selected, scheda: sheet, ...page(prescription(raw.data), n) };
}

async function library(ctx, section, item, n) {
  if (section === 'esercizi') return page(match((await ctx.exercises()).map(row => ({
    riferimento: row.id, nome: text(row.name), gruppo: text(row.group_name),
    recupero: text(row.recovery), indicazioni: text(row.line, 200),
  })), item, row => row.nome + ' ' + row.gruppo), n);
  const data = await ctx.data({ action: section === 'cestino' ? 'list_template_trash' : 'list_templates' });
  const rows = list(data.templates);
  const folders = new Map(list(data.folders).map(row => [row.id, text(row.name)]));
  const filtered = match(rows.map(row => ({ riferimento: row.id, nome: text(row.title),
    cartella: folders.get(row.folder_id), aggiornato_il: date(row.updated_at),
    archiviato_il: date(row.archived_at),
  })), item, row => row.nome);
  if (section === 'cestino') return page([...filtered.map(row => ({ tipo: 'modello', ...row })),
    ...match(list(data.clientPrograms).map(row => programCard(row)), item, row => row.nome)
      .map(row => ({ tipo: 'scheda', ...row }))], n);
  if (section !== 'struttura_modello' || filtered.length !== 1) return page(filtered, n);
  const [model] = filtered;
  return { modello: model, ...page(prescription(rows.find(row => row.id === model.riferimento)?.snapshot), n) };
}

async function supplements(ctx, section, item, n) {
  const data = await ctx.supplements(section === 'integratori' ? 'catalog' : 'inventory');
  if (section === 'documenti_integratori') return page(match(list(data.documents).map(row => ({
    riferimento: row.id, numero: text(row.reference || row.number || row.document_number), stato: text(row.status),
    data: date(row.document_date || row.date || row.created_at), originale_disponibile: Boolean(row.has_file),
  })), item, row => [row.numero, row.stato, row.data].join(' ')), n);
  if (section === 'integratori') {
    const rows = match(list(data.products).map(row => ({ riferimento: row.id,
      nome: text(row.name), marca: text(row.brand), stato: text(row.status) })),
    item, row => row.nome + ' ' + row.marca);
    if (rows.length === 1 && item) {
      const product = data.products.find(row => row.id === rows[0].riferimento);
      return { prodotto: rows[0], descrizione: text(product.description, 400),
        etichetta: Object.fromEntries(Object.entries(record(product.content)).map(([k, v]) => [k, text(v, 550)])),
        ...page(list(product.variants).map(v => ({ formato: text(v.format || v.label), disponibile: Boolean(v.available) })), n) };
    }
    return page(rows, n);
  }
  const products = new Map(list(data.products).map(p => [p.id, p]));
  const stock = new Map(list(data.inventory).map(row => [row.variant_id, row]));
  return { riepilogo: data.kpis ? { pezzi: data.kpis.units, giacenze_basse: data.kpis.low,
    valore: data.kpis.value, ricavi: data.kpis.revenue, margine: data.kpis.profit, base_iva: data.kpis.tax_basis } : undefined,
    ...page(match(list(data.variants).map(v => ({ riferimento: v.id, prodotto: text(products.get(v.product_id)?.name),
      formato: text(v.format || v.label), pezzi: Number(stock.get(v.id)?.stock || 0) })),
    item, row => row.prodotto + ' ' + row.formato), n) };
}

function createReader(token, { readBaiobit = ptBaiobit, context } = {}) {
  const ctx = context || ptContext(token, readBaiobit);
  return async args => {
    const { sezione, cliente, elemento, periodo } = args;
    const n = args.pagina || 1;
    if (clientSections.has(sezione)) return clientData(ctx, sezione, cliente, elemento, n);
    if (['modelli','struttura_modello','esercizi','cestino'].includes(sezione)) return library(ctx, sezione, elemento, n);
    if (['integratori','magazzino','documenti_integratori'].includes(sezione)) return supplements(ctx, sezione, elemento, n);
    const overview = await ctx.monitor(periodo === 'oggi' ? 'today' : periodo || '7');
    return { periodo: overview.range, riepilogo: overview.totals,
      schede: list(overview.programs).length, sedute: list(overview.sessions).length,
      problemi: list(overview.incidents).length, recuperati: list(overview.recovered).length };
  };
}

module.exports = { tool, valid, sections, clientSections, createReader };
