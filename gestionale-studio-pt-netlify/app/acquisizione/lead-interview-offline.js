const ColloquioOffline = (() => {
  'use strict';

  let connection;

  function open() {
    connection ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('neacea-acquisizione-colloqui', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const drafts = db.createObjectStore('drafts', { keyPath: 'id' });
        drafts.createIndex('scope', 'scope');
        db.createObjectStore('audio', { keyPath: ['id', 'number'] });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); connection = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => { connection = null; throw error; });
    return connection;
  }

  async function read(store, select) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const request = select(db.transaction(store).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function write(id, change) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['drafts', 'audio'], 'readwrite', { durability: 'strict' });
      const drafts = transaction.objectStore('drafts');
      const audio = transaction.objectStore('audio');
      const request = drafts.get(id);
      let problem;
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(problem || transaction.error || new Error('Salvataggio locale interrotto.'));
      request.onsuccess = () => {
        try { change(request.result, drafts, audio); }
        catch (error) { problem = error; transaction.abort(); }
      };
    });
  }

  return {
    list: scope => read('drafts', store => store.index('scope').getAll(scope)),
    get: id => read('drafts', store => store.get(id)),
    audio: (id, number) => read('audio', store => store.get([id, number])),
    create: draft => write(draft.id, (_, drafts) => drafts.add({ ...draft, sent: 0, count: 0 })),
    append: (id, pcm) => write(id, (draft, drafts, audio) => {
      if (!draft || draft.closed) throw new Error('Bozza locale già chiusa.');
      audio.add({ id, number: draft.count, pcm });
      drafts.put({ ...draft, count: draft.count + 1 });
    }),
    close: (id, partial) => write(id, (draft, drafts) => {
      if (draft && !draft.closed) drafts.put({ ...draft, closed: true, partial });
    }),
    acknowledge: (id, number) => write(id, (draft, drafts, audio) => {
      if (!draft || number < draft.sent) return;
      if (number !== draft.sent) throw new Error('Parte audio fuori sequenza.');
      audio.delete([id, number]);
      drafts.put({ ...draft, sent: draft.sent + 1 });
    }),
    remove: id => write(id, (_, drafts, audio) => {
      audio.delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
      drafts.delete(id);
    }),
  };
})();
