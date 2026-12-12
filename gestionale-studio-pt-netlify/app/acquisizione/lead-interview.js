'use strict';

async function leadInterviewRequest(leadId, action, payload = {}) {
  const response = await fetch('/.netlify/functions/acquisition-calendar-activity?module=lead-interview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken: accessState.token, leadId, action, ...payload }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Colloquio non disponibile. Riprova.');
  return result;
}

async function changeLeadOutcome(lead, status) {
  const { lead: saved } = await leadInterviewRequest(lead.id, 'status', { status, expectedUpdatedAt: lead.updatedAt });
  const next = { ...lead, stato: saved.stato, updatedAt: saved.updated_at };
  const index = acquisizioni.findIndex(item => item.id === lead.id);
  if (index >= 0) acquisizioni[index] = next;
  renderStats();
  renderLista();
  if (idCorrente === next.id) apriScheda(next.id);
  return next;
}

async function impostaEsitoLead() {
  const lead = acquisizioni.find(item => item.id === idCorrente);
  if (!lead || lead.stato === 'Convertito') return;
  const archived = lead.stato === 'Archiviato';
  const button = document.getElementById('btn-archivia-scheda');
  button.disabled = true;
  try {
    await changeLeadOutcome(lead, archived ? 'In valutazione' : 'Archiviato');
    showToast(archived ? 'Lead riaperto' : 'Lead archiviato in Non iniziati', 'success');
  } catch (error) {
    showToast(escapeHtml(error.message), 'error');
  } finally { button.disabled = false; }
}

const LeadInterview = (() => {
  const $ = name => document.getElementById('interview-' + name);
  const dialog = document.getElementById('lead-interview');
  const fields = ['servizio', 'obiettivi', 'disponibilita', 'prezzo', 'prossimoPasso'];
  let lead, scope, interview, pending, recording, busy, loaded, dirty;
  const ask = (action, data) => leadInterviewRequest(lead.id, action, data);

  function status(message, error = false) {
    $('message').textContent = message;
    $('message').dataset.error = error;
  }

  function render() {
    const canStart = loaded && !recording && !pending && !interview?.recordingId;
    $('consent-label').hidden = $('start').hidden = !canStart;
    $('start').disabled = !!busy || !$('consent').checked;
    $('stop').hidden = !recording;
    $('stop').disabled = !!busy;
    $('sync').hidden = !pending || !!recording;
    $('sync').disabled = !!busy;
    $('discard').hidden = !!recording || !(pending || interview?.recordingId && !interview.completedAt);
    $('discard').disabled = !!busy;
    $('suggest').hidden = !(interview?.completedAt && interview.transcript);
    $('suggest').disabled = !!busy;
    $('transcript-wrap').hidden = !interview?.transcript;
    $('transcript').textContent = interview?.transcript || '';
    for (const key of fields) $(key).disabled = !loaded || !!busy;
    for (const name of ['save', 'ready', 'archive']) $(name).disabled = !loaded || !!(busy || recording || pending) ||
      Boolean(interview?.recordingId && !interview.completedAt);
    $('ready').hidden = !lead || ['Pronto a iniziare', 'Archiviato', 'Convertito'].includes(lead.stato);
    $('archive').hidden = !lead || ['Archiviato', 'Convertito'].includes(lead.stato);
    $('close').disabled = !!(busy || recording);
  }

  function fill(summary) {
    for (const key of fields) $(key).value = summary?.[key] || '';
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    render();
    try { await work(); }
    catch (error) { status(error.message || 'Operazione non riuscita. Riprova.', true); }
    finally { busy = false; render(); }
  }

  async function open(current) {
    if (dialog.open) return;
    lead = current;
    scope = accessState.operatorId + '/' + lead.id;
    interview = pending = recording = null;
    loaded = dirty = false;
    fill();
    $('lead').textContent = [lead.nome, lead.cognome].filter(Boolean).join(' ');
    $('consent').checked = false;
    $('transcript-wrap').open = false;
    dialog.showModal();
    await run(async () => {
      status('Apertura del colloquio…');
      const result = await ask('open');
      interview = result.interview;
      fill(interview?.summary);
      loaded = true;
      const drafts = await ColloquioOffline.list(scope).catch(() => []);
      pending = drafts.find(draft => draft.id === interview?.recordingId) || drafts[0] || null;
      if (pending && interview?.completedAt && pending.id === interview.recordingId) {
        await ColloquioOffline.remove(pending.id);
        pending = null;
      }
      status(pending ? 'Registrazione in sospeso su questo dispositivo.' :
        interview?.completedAt ? (interview.partial ? 'Trascrizione parziale salvata.' : 'Trascrizione salvata.') :
        interview?.recordingId ? 'Registrazione avviata su un’altra pagina o dispositivo.' : '');
    });
  }

  function wavBase64(pcm) {
    const bytes = new Uint8Array(44 + pcm.length * 2);
    const header = new DataView(bytes.buffer);
    for (const [offset, label] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
      bytes.set(new TextEncoder().encode(label), offset);
    }
    header.setUint32(4, bytes.length - 8, true);
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, 1, true);
    header.setUint32(24, 16000, true);
    header.setUint32(28, 32000, true);
    header.setUint16(32, 2, true);
    header.setUint16(34, 16, true);
    header.setUint32(40, bytes.length - 44, true);
    for (let i = 0; i < pcm.length; i++) header.setInt16(44 + i * 2, pcm[i], true);
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binary);
  }

  async function start() {
    if (!$('consent').checked || pending || interview?.recordingId) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      throw new Error('Il microfono richiede un browser compatibile e una connessione HTTPS.');
    }
    status('Apertura del microfono…');
    const capture = { context: new AudioContext(), writes: Promise.resolve(), count: 0 };
    try {
      await capture.context.resume();
      capture.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      await capture.context.audioWorklet.addModule('./lead-interview-audio.js?v=1');
      capture.node = new AudioWorkletNode(capture.context, 'visit-audio');
      capture.input = capture.context.createMediaStreamSource(capture.stream);
      capture.mute = capture.context.createGain();
      capture.mute.gain.value = 0;
      const draft = { id: crypto.randomUUID(), scope };
      await ColloquioOffline.create(draft);
      pending = draft;
      interview = (await ask('start', { recordingId: draft.id, consent: true })).interview;
      capture.node.port.onmessage = ({ data }) => {
        if (data.type === 'stopped') return capture.stopped?.();
        if (data.type !== 'part' || capture.count >= 120 || capture.error) return;
        capture.count++;
        capture.writes = capture.writes.then(() => ColloquioOffline.append(draft.id, data.pcm)).catch(error => {
          capture.error = error;
          if (!busy && recording === capture) run(stop);
        });
        if (capture.count === 120 && !busy) run(stop);
      };
      capture.input.connect(capture.node).connect(capture.mute).connect(capture.context.destination);
      recording = capture;
      status('Registrazione in corso…');
    } catch (error) {
      capture.stream?.getTracks().forEach(track => track.stop());
      await capture.context.close().catch(() => {});
      throw error;
    }
  }

  async function sync() {
    let draft = await ColloquioOffline.get(pending.id);
    if (!draft) throw new Error('Bozza locale non disponibile. Riapri il colloquio.');
    if (!draft.closed) {
      await ColloquioOffline.close(draft.id, true);
      draft = await ColloquioOffline.get(draft.id);
    }
    if (!draft.count) {
      await discard(false);
      status('Nessun audio acquisito. Puoi registrare di nuovo.');
      return;
    }
    const { id } = draft;
    const remote = (await ask('open')).interview;
    if (!remote?.completedAt) {
      await ask('start', { recordingId: id, consent: true });
      for (let number = draft.sent; number < draft.count; number++) {
        const part = await ColloquioOffline.audio(id, number);
        if (!part) throw new Error('Parte audio locale non disponibile.');
        status('Trascrizione ' + (number + 1) + ' di ' + draft.count + '…');
        await ask('part', { recordingId: id, number, audio: wavBase64(part.pcm) });
        await ColloquioOffline.acknowledge(id, number);
      }
    }
    interview = (await ask('finish', { recordingId: id, count: draft.count, partial: draft.partial })).interview;
    await ColloquioOffline.remove(id);
    pending = null;
    status(interview.partial ? 'Trascrizione parziale salvata.' : 'Trascrizione salvata.');
    if (interview.transcript && !dirty && !fields.some(key => interview.summary?.[key])) await suggest();
  }

  async function stop() {
    const capture = recording;
    if (!capture) return;
    status('Chiusura della registrazione…');
    let acknowledgement;
    try {
      const confirmed = await new Promise(resolve => {
        acknowledgement = setTimeout(() => resolve(false), 1800);
        capture.stopped = () => resolve(true);
        capture.node.port.postMessage('stop');
      });
      clearTimeout(acknowledgement);
      await capture.writes;
      await ColloquioOffline.close(pending.id, !confirmed || Boolean(capture.error));
    } finally {
      clearTimeout(acknowledgement);
      capture.stream.getTracks().forEach(track => track.stop());
      await capture.context.close().catch(() => {});
      recording = null;
    }
    await sync();
  }

  async function discard(askConfirmation = true) {
    if (askConfirmation && !confirm('Scartare l’audio e la trascrizione incompleta? Il riepilogo salvato resta disponibile.')) return;
    const remote = (await ask('open')).interview;
    const id = pending?.id || remote?.recordingId;
    if (id && remote?.recordingId === id && !remote.completedAt) {
      interview = (await ask('discard', { recordingId: id })).interview;
    } else { interview = remote; }
    if (pending) await ColloquioOffline.remove(pending.id);
    pending = null;
    status('Registrazione in sospeso rimossa.');
  }

  async function suggest() {
    if (dirty && !confirm('Sostituire le modifiche non salvate con una proposta dalla trascrizione?')) return;
    status('Preparazione del riepilogo…');
    fill((await ask('suggest')).summary);
    dirty = true;
    status('Controlla i campi proposti e salva il riepilogo.');
  }

  async function save() {
    const summary = Object.fromEntries(fields.map(key => [key, $(key).value]));
    interview = (await ask('save', { version: interview?.version || 0, summary })).interview;
    fill(interview.summary);
    dirty = false;
    status('Riepilogo salvato.');
  }

  async function outcome(next) {
    if (dirty) await save();
    lead = await changeLeadOutcome(lead, next);
    dialog.close();
    showToast(next === 'Archiviato' ? 'Lead archiviato in Non iniziati' : 'Lead pronto · puoi inviare l’anamnesi', 'success');
  }

  function canClose() {
    return !(busy || recording) && (!dirty || confirm('Chiudere senza salvare le modifiche al riepilogo?'));
  }

  for (const key of fields) $(key).addEventListener('input', () => { dirty = true; });
  $('consent').onchange = render;
  $('start').onclick = () => run(start);
  $('stop').onclick = () => run(stop);
  $('sync').onclick = () => run(sync);
  $('discard').onclick = () => run(discard);
  $('suggest').onclick = () => run(suggest);
  $('save').onclick = () => run(save);
  $('ready').onclick = () => run(() => outcome('Pronto a iniziare'));
  $('archive').onclick = () => run(() => outcome('Archiviato'));
  $('close').onclick = () => { if (canClose()) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (!canClose()) event.preventDefault(); });
  window.addEventListener('beforeunload', event => {
    if (dialog.open && (recording || dirty)) { event.preventDefault(); event.returnValue = ''; }
  });
  return { open };
})();

function apriColloquioLead() {
  const lead = acquisizioni.find(item => item.id === idCorrente);
  if (lead) LeadInterview.open(lead);
}
