// =============================================
// NEACEA — operators.js
// Gestione professionisti
// =============================================

const Operators = (() => {

  function render() {
    const ops = State.getOperators();
    const panel = document.getElementById('view-operators');
    if (!panel) return;

    panel.innerHTML = `
      <div class="view-header">
        <div>
          <div class="eyebrow">Gestione centro</div>
          <div class="page-title">Staff <em>e professionisti</em></div>
          
        </div>
        <button class="btn-primary" onclick="Operators.openModal()">
          <span class="btn-icon">+</span> Aggiungi
        </button>
      </div>
      <div class="card">
        <table class="data-table staff-directory-table calendar-responsive-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader">Nome</th>
              <th role="columnheader">Email</th>
              <th role="columnheader">Ruoli</th>
              <th role="columnheader">Stato</th>
              <th role="columnheader">Azioni</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            ${ops.map(op => `
              <tr role="row" class="${op.active ? '' : 'row-inactive'}">
                <td role="cell">
                  <div class="op-name-cell">
                    <span class="op-avatar" style="background:${op.color}">${op.nome?.charAt(0) || ''}${op.cognome?.charAt(0) || ''}</span>
                    <span>${op.nome} ${op.cognome}</span>
                  </div>
                </td>
                <td class="text-muted" role="cell">${op.email}</td>
                <td role="cell">
                  <div class="role-tags">
                    ${op.roles.map(r => `<span class="role-tag">${r}</span>`).join('')}
                  </div>
                </td>
                <td role="cell">
                  <span class="status-badge ${op.active ? 'status-attivo' : 'status-inattivo'}">
                    ${op.active ? 'Attivo' : 'Non attivo'}
                  </span>
                </td>
                <td role="cell">
                  <div class="action-btns">
                    <button class="btn staff-choice" title="Modifica" onclick="Operators.openModal('${op.id}')">Modifica</button>
                    <button class="btn staff-choice" title="${op.active ? 'Disattiva' : 'Attiva'}" onclick="Operators.toggleActive('${op.id}')">
                      ${op.active ? 'Disattiva' : 'Attiva'}
                    </button>
                    <button class="btn staff-choice" title="Elimina" onclick="Operators.confirmDelete('${op.id}')">Elimina</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
    window.WhatsAppAgenda?.mount(panel);
  }

  function openModal(opId = null) {
    const op = opId ? State.getOperators().find(o => o.id === opId) : null;
    const isEdit = !!op;

    const rolesHtml = CONFIG.ROLES.map(r => `
      <label class="checkbox-label">
        <input type="checkbox" name="role" value="${r}" ${op?.roles.includes(r) ? 'checked' : ''}>
        <span>${r}</span>
      </label>
    `).join('');

    const html = `
      <div class="modal-header">
        <h3>${isEdit ? 'Modifica Professionista' : 'Nuovo Professionista'}</h3>
        <button class="modal-close" onclick="UI.closeModal()">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-row">
          <div class="form-group">
            <label>Nome *</label>
            <input type="text" id="op-nome" class="form-input" value="${op?.nome || ''}">
          </div>
          <div class="form-group">
            <label>Cognome *</label>
            <input type="text" id="op-cognome" class="form-input" value="${op?.cognome || ''}">
          </div>
        </div>
        <div class="form-group">
          <label>Email</label>
          <input type="email" id="op-email" class="form-input" value="${op?.email || ''}">
        </div>
        <div class="form-group">
          <label for="op-nascita">Data di nascita</label>
          <input type="date" id="op-nascita" class="form-input" min="1900-01-01" value="${op?.nascita || ''}">
          <div class="form-hint">Il compleanno appare ogni anno nel calendario NEACEA e su Apple.</div>
        </div>
        <div class="form-group">
          <label>Ruoli</label>
          <div class="checkbox-grid">${rolesHtml}</div>
        </div>
        <div class="form-group">
          <label>Colore</label>
          <input type="color" id="op-color" class="form-input color-input" value="${op?.color || '#2563EB'}">
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn-ghost" onclick="UI.closeModal()">Annulla</button>
        <button class="btn-primary" onclick="Operators.save('${opId || ''}')">
          ${isEdit ? 'Salva modifiche' : 'Aggiungi'}
        </button>
      </div>
    `;

    UI.openModal(html);
  }

  let saving = false;
  async function save(opId) {
    if (saving) return;
    const nome = document.getElementById('op-nome').value.trim();
    const cognome = document.getElementById('op-cognome').value.trim();
    const email = document.getElementById('op-email').value.trim();
    const color = document.getElementById('op-color').value;
    const nascita = document.getElementById('op-nascita').value || null;
    const roles = [...document.querySelectorAll('input[name="role"]:checked')].map(el => el.value);

    if (!nome || !cognome) { UI.showToast('Nome e cognome obbligatori', 'error'); return; }
    if (nascita && (nascita < '1900-01-01' || nascita > new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date()))) { UI.showToast('Inserisci una data di nascita valida', 'error'); return; }

    const ops = State.getOperators();
    if (opId) {
      const idx = ops.findIndex(o => o.id === opId);
      if (idx !== -1) ops[idx] = { ...ops[idx], nome, cognome, email, roles, color, nascita };
    } else {
      ops.push({ id: State.genId('op'), nome, cognome, email, roles, color, nascita, active: true });
    }
    const savedOp = ops.find(o => o.id === (opId || ops[ops.length-1].id));
    saving = true;
    try {
      const result = await SupabaseSync.pushOperator(savedOp);
      if (!Array.isArray(result) || !result.some(row => row.id === savedOp.id && (row.nascita || null) === nascita)) throw Error(result?.error || 'Salvataggio non confermato');
    } catch (error) {
      UI.showToast(error.message || 'Professionista non salvato', 'error'); return;
    } finally { saving = false; }
    State.saveOperators(ops);
    await Birthdays.refresh(true);
    UI.closeModal();
    render();
    Calendar.render();
    if (CONFIG.SHEETS.enabled) Sheets.pushOperator(savedOp);
    UI.showToast(opId ? 'Professionista aggiornato' : 'Professionista aggiunto', 'success');
  }

  async function toggleActive(opId) {
    const ops = State.getOperators();
    const idx = ops.findIndex(o => o.id === opId);
    if (idx !== -1) {
      ops[idx].active = !ops[idx].active;
      State.saveOperators(ops);
      render();
      Calendar.render();
      const res = await SupabaseSync.pushOperator(ops[idx]);
      if (res?.error) {
        UI.showToast('Errore salvataggio stato staff', 'error');
        return;
      }
      UI.showToast(ops[idx].active ? 'Professionista attivato' : 'Professionista disattivato', 'success');
    }
  }

  async function confirmDelete(opId) {
    const op = State.getOperators().find(o => o.id === opId);
    if (!op) return;
    if (confirm('Eliminare ' + op.nome + ' ' + op.cognome + '?\nQuesta azione non può essere annullata.')) {
      const deletedOp = { ...op, active: false };
      const res = await SupabaseSync.pushOperator(deletedOp);
      if (res?.error) {
        UI.showToast('Errore eliminazione staff', 'error');
        return;
      }
      State.saveOperators(State.getOperators().filter(o => o.id !== opId));
      render();
      Calendar.render();
      UI.showToast('Professionista eliminato', 'success');
    }
  }

  return { render, openModal, save, toggleActive, confirmDelete };
})();
