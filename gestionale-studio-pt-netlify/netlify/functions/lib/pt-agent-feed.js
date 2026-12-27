'use strict';

const { timingSafeEqual } = require('node:crypto');

const probes = {
  portale: 'Pagina pubblica Portale PT',
  calendario: 'Pagina pubblica Calendario Studio',
  sessione: 'Verifica sessione Calendario',
  accesso_test: 'Accesso Calendario con account sintetico',
  superserie_test: 'Salvataggio e rilettura della superserie di prova',
};
const issues = ['stato HTTP inatteso', 'contenuto inatteso', 'latenza elevata', 'timeout',
  'connessione non riuscita', 'accesso sintetico fallito', 'salvataggio sintetico fallito',
  'ambiente del monitor irraggiungibile'];
const freshnessMs = 20 * 60 * 1000;
const weekMs = 7 * 24 * 60 * 60 * 1000;

function store(event) {
  const { connectLambda, getStore, getDeployStore } = require('@netlify/blobs');
  if (event.blobs) connectLambda(event);
  const openStore = (process.env.PT_AGENT_MONITOR_KEY || '').length >= 32 ? getStore : getDeployStore;
  return openStore({ name: 'pt-agent-monitor', consistency: 'strong' });
}

function allowedMonitor(token) {
  const expected = Buffer.from(process.env.PT_AGENT_MONITOR_KEY || '');
  const actual = Buffer.from(token);
  return expected.length >= 32 && expected.length === actual.length && timingSafeEqual(expected, actual);
}

function sanitizeReport(input, now = Date.now()) {
  const timestamp = Date.parse(input?.checkedAt);
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > 15 * 60 * 1000 ||
    !Array.isArray(input.checks) || input.checks.length < 3 || input.checks.length > 5) return null;
  const keys = new Set();
  const checks = [];
  for (const row of input.checks) {
    if (typeof row?.key !== 'string' || !Object.hasOwn(probes, row.key) || keys.has(row.key) || typeof row.ok !== 'boolean' ||
      (row.ok ? row.issue !== null : !issues.includes(row.issue))) return null;
    if (row.http != null && (!Number.isInteger(row.http) || row.http < 100 || row.http > 599)) return null;
    if (row.ms != null && (!Number.isInteger(row.ms) || row.ms < 0 || row.ms > 180_000)) return null;
    keys.add(row.key);
    checks.push({ key: row.key, ok: row.ok, issue: row.issue, http: row.http ?? null, ms: row.ms ?? null });
  }
  if (!['portale', 'calendario', 'sessione'].every(key => keys.has(key))) return null;
  return { checkedAt: new Date(timestamp).toISOString(), checks };
}

async function saveLatest(blobs, key, report) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await blobs.getWithMetadata(key, { type: 'json' });
    if (current?.data?.checkedAt >= report.checkedAt) return;
    const saved = await blobs.setJSON(key, report, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (saved.modified) return;
  }
  throw new Error('Concurrent monitor report update');
}

async function writeReport(event, report, connect = store) {
  const blobs = connect(event);
  const checks = report.checks;
  const synthetic = checks.filter(row => row.key.endsWith('_test'));
  const updates = checks.filter(row => !row.ok).map(row =>
    saveLatest(blobs, 'incident-' + row.key, { ...row, checkedAt: report.checkedAt }));
  if (synthetic.length) updates.push(saveLatest(blobs, 'synthetic', { checkedAt: report.checkedAt, checks: synthetic }));
  await Promise.all(updates);
  await saveLatest(blobs, 'latest', report);
}

async function readReports(event, days, connect = store, now = Date.now()) {
  const blobs = connect(event);
  const records = await Promise.all(['latest', 'synthetic', ...Object.keys(probes).map(key => 'incident-' + key)]
    .map(key => blobs.get(key, { type: 'json' })));
  const [latest, synthetic, ...incidents] = records;
  const age = item => now - Date.parse(item?.checkedAt);
  const label = row => ({ ...row, controllo: probes[row.key], ambiente: row.key.endsWith('_test') ? 'prova sintetica' : 'sonda pubblica' });
  const labeledReport = item => item && { checkedAt: item.checkedAt, checks: item.checks.map(label) };
  return {
    stato_feed: !latest ? 'in attesa del primo report' : age(latest) > freshnessMs ? 'ultimo report non recente' : 'aggiornato',
    ultimo_controllo: labeledReport(latest),
    ultimo_collaudo: labeledReport(synthetic),
    ultimi_avvisi_per_controllo: incidents.filter(item => item && age(item) <= Math.min(weekMs, days * 86_400_000))
      .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)).map(label),
  };
}

module.exports = { allowedMonitor, sanitizeReport, writeReport, readReports };
