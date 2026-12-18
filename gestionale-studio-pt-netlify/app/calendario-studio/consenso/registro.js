'use strict';

(() => {
  if (location.origin === 'https://new-calendar-neacea.netlify.app') {
    location.replace('https://calendario.neacea.com/consenso/registro.html' + location.hash);
    return;
  }
  const view = document.getElementById('view');
  const search = document.getElementById('search');
  const results = document.getElementById('results');
  const status = document.getElementById('status');
  const login = document.getElementById('login');
  const date = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeZone: 'Europe/Rome' });
  let rows = [];
  let loadId = 0;

  function element(tag, value) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    return node;
  }

  function setStatus(message, failed = false) {
    status.textContent = message;
    status.dataset.error = String(failed);
  }

  async function request(payload) {
    const accessToken = sessionStorage.getItem('neacea-calendar-audit-session') || sessionStorage.getItem('neacea-private-read-session');
    const response = await fetch('/.netlify/functions/calendar-consents', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, accessToken }),
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401) login.hidden = false;
      throw Object.assign(new Error(data.error), { status: response.status });
    }
    return data;
  }

  function link(label, key, id) {
    const anchor = element('a', label);
    anchor.href = './?' + new URLSearchParams({ [key]: id });
    return anchor;
  }

  function paperEditor(row, parent, button) {
    button.disabled = true;
    const form = element('form');
    const label = element('label', 'Data della firma su carta');
    const input = element('input');
    input.type = 'date';
    input.required = true;
    input.value = row.paper_date || '';
    label.append(input);
    const save = element('button', 'Conferma firma');
    save.className = 'primary';
    const close = element('button', 'Chiudi');
    close.type = 'button';
    close.onclick = () => { form.remove(); button.disabled = false; button.focus(); };
    const message = element('span');
    message.setAttribute('role', 'status');
    form.append(label, save, close, message);
    parent.append(form);
    input.focus();
    let requestId = crypto.randomUUID();
    input.addEventListener('change', () => { requestId = crypto.randomUUID(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      input.disabled = save.disabled = close.disabled = true;
      message.textContent = 'Salvataggio…';
      try {
        await request({ operation: 'paper', clientId: row.client_id, requestId, expected: row.paper_event, signedOn: input.value });
        await load('Firma su carta registrata.');
      } catch (error) {
        message.textContent = error.message || 'Salvataggio non confermato.';
        input.disabled = save.disabled = close.disabled = false;
      }
    });
  }

  function render() {
    const q = search.value.trim().toLocaleLowerCase('it-IT');
    const visible = rows.filter(row => `${row.nome || ''} ${row.cognome || ''} ${row.cognome || ''} ${row.nome || ''}`.toLocaleLowerCase('it-IT').includes(q));
    const entries = visible.map(row => {
      const item = element('li');
      const heading = element('div');
      heading.append(element('strong', [row.nome, row.cognome].filter(Boolean).join(' ') || 'Nominativo assente'));
      if (row.active === false) heading.append(element('span', 'Cliente archiviato'));
      if (row.paper_date) heading.append(element('span', 'Carta · ' + date.format(new Date(row.paper_date + 'T12:00:00Z'))));
      if (row.online_at) heading.append(element('span', 'Online · ' + date.format(new Date(row.online_at))));
      item.append(heading);
      const actions = element('div');
      actions.className = 'actions';
      if (row.online_id) actions.append(link('Apri consenso online', 'consenso', row.online_id));
      if (row.client_id) {
        actions.append(link('Apri modulo da stampare', 'cliente', row.client_id));
        const paper = element('button', row.paper_date ? 'Correggi data firma' : 'Registra firma su carta');
        paper.onclick = () => paperEditor(row, item, paper);
        actions.append(paper);
        if (row.paper_date) {
          const clear = element('button', 'Annulla registrazione');
          const requestId = crypto.randomUUID();
          clear.onclick = async () => {
            if (!window.confirm('Annullare la conferma della firma su carta?')) return;
            clear.disabled = true;
            try {
              await request({ operation: 'paper', clientId: row.client_id, requestId, expected: row.paper_event, signedOn: null });
              await load('Registrazione annullata.');
            } catch (error) {
              setStatus(error.message || 'Annullamento non confermato.', true);
              clear.disabled = false;
            }
          };
          actions.append(clear);
        }
      }
      item.append(actions);
      return item;
    });
    results.replaceChildren(...entries);
    return visible.length;
  }

  async function load(confirmation = '') {
    const id = ++loadId;
    rows = [];
    results.replaceChildren();
    search.disabled = true;
    if (!view.value) { setStatus('Scegli quali consensi consultare.'); return; }
    setStatus(confirmation || 'Caricamento…');
    try {
      const data = await request({ operation: 'list', view: view.value });
      if (id !== loadId) return;
      rows = data.rows;
      search.disabled = false;
      const count = render();
      setStatus([confirmation, count ? `${count} risultati` : 'Nessun risultato in questa vista.'].filter(Boolean).join(' '));
    } catch (error) {
      if (id === loadId) setStatus([confirmation, error.message || 'Il registro non è disponibile.'].filter(Boolean).join(' '), true);
    }
  }

  view.addEventListener('change', () => { search.value = ''; load(); });
  search.addEventListener('input', () => {
    const count = render();
    setStatus(count ? `${count} risultati` : 'Nessun cliente corrisponde alla ricerca.');
  });
  document.getElementById('login-link').addEventListener('click', event => {
    event.preventDefault();
    location.hash = 'accesso-studio';
    location.reload();
  });

  (async () => {
    try {
      await window.NeaceaStudioSession?.ready;
      await request({ operation: 'session' });
      document.getElementById('filters').hidden = false;
      view.value = '';
      setStatus('Scegli quali consensi consultare.');
    } catch (error) {
      setStatus(error.message || 'Il registro non è disponibile.', true);
    }
  })();
})();
