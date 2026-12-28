'use strict';
const day = d => new Date(d + 'T12:00Z').getUTCDay();
function plus(d, n) { let t = new Date(d + 'T12:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function check(cond, msg) { if (!cond)
    throw Error(msg); }
function initial(id, o = {}) {
    const s = {used:0,makeup:[],votes:[],recoveries:[],state:'In preparazione',rows:[],seq:0,alerts:[],cash:{},confirms:0,activations:0,...o,id};
    check(s.today && s.last && s.people?.length && s.slots && s.n && s.freq,'Dati ciclo incompleti');
    s.last = s.recoveries.reduce((d, x) => x.d > d && (s.people.length === 1 || x.common) ? x.d : d, s.last);
    return s;
}
// Giorni civili di Roma. Il calcolo a mezzogiorno UTC evita salti sul cambio di ora.
function* next(s, start) {
    for (let d = start, i = 0; i < 730; i++, d = plus(d, 1)) {
        if (s.closed?.includes(d) || s.holidays?.includes(d) && !s.open?.includes(d))
            continue;
        for (const z of s.slots)
            if (day(d) === z.day)
                yield { d, t: z.t, tr: z.tr };
    }
}
function problem(s, x) {
    const room = s.rooms?.[x.d], load = room && room.occupied + (x.people || s.people).length;
    if (room && load > room.safety)
        return 'Limite di sicurezza';
    if (s.closed?.includes(x.d) || s.holidays?.includes(x.d) && !s.open?.includes(x.d))
        return 'Studio chiuso';
    if (s.away?.[x.tr]?.includes(x.d))
        return 'Ferie del trainer';
    if (s.paused?.some(p => p.from <= x.d && x.d <= p.to && (x.people || s.people).includes(p.p)))
        return 'Periodo di sospensione';
    if (s.blocked?.includes(x.d))
        return 'Fascia occupata';
    const other = s.other?.find(y => s.people.includes(y.p) && y.d === x.d && x.t < y.end && y.t < x.t + 60);
    if (other) {
        x.other = other;
        return other.uncertain ? 'Possibile doppione' : 'Sovrapposizione';
    }
    if (s.busyByTrainer?.[x.tr]?.includes(x.d))
        return 'Trainer impegnato';
    if (room && load > room.planned)
        return 'Capienza prevista';
}
function note(s, x, cause) {
    s.alerts = s.alerts.filter(z => z.d !== x.d);
    if (cause)
        s.alerts.push({ ...x, cause });
}
function book(s, x) {
    s.rows.push({ ...x, id: s.id + '-' + ++s.seq, people: [...s.people] });
}
function fill(s, count, from = s.start) {
    if (s.freq !== s.slots.length)
        return;
    let left = count ?? (s.n - s.rows.length);
    for (let x of next(s, from)) {
        if (s.rows.length >= s.n)
            break;
        if (s.alerts.some(z => z.d === x.d) || s.rows.some(z => z.d === x.d))
            continue;
        if (!left--)
            break;
        const cause = problem(s, x);
        note(s, x, cause);
        if (!cause)
            book(s, x);
    }
}
function activate(s) {
    if (s.state === 'Confermato' && s.ended && !s.late && (!s.deferred || s.today >= s.start)) {
        s.state = 'Attivo';
        s.activations++;
        s.activated = s.today;
    }
}
// Una sola transizione per comando. Il chiamante scarta la copia sugli errori.
function change(s, op, a, key) {
    const row = s.rows.find(x => a.id ? x.id === a.id : x.d === a.d);
    if (['Rinunciato', 'Annullato'].includes(s.state))
        check(op === 'rete', 'Rinnovo chiuso');
    if (['sposta', 'elimina', 'scegli'].includes(op))
        check(!row?.done, 'Storico protetto');
    if (op !== 'piano')
        delete s.preview;
    if (a.d !== undefined)
        check(/^\d{4}-\d{2}-\d{2}$/.test(a.d) && Number.isFinite(Date.parse(a.d)) && plus(a.d, 0) === a.d, 'Verifica data');
    if (['aggiungi', 'sposta'].includes(op)) {
        check(a.d > s.last && (!s.deferred || a.d >= s.start), 'Data incompatibile');
        check(!s.rows.some(x => (op==='aggiungi'||x !== row) && x.d === a.d && Math.abs(x.t - a.t) < 60), 'Verifica sovrapposizione');
    }
    switch (op) {
        case 'calcola':
            if (a.d)
                s.today = a.d;
            if (s.today < plus(s.last, -7))
                break;
            if (s.state === 'In preparazione') {
                s.start = next(s, plus(s.last, 1)).next().value?.d || null;
                s.state = 'Da confermare';
                fill(s);
            }
            break;
        case 'trainer':
            for (let z of s.slots)
                if (a.day==null || a.day === z.day)
                    z.tr = a.tr;
            for (let x of s.rows)
                if (!x.done && x.d >= s.today && (a.day==null || day(x.d) === a.day)) {
                    const y = { ...x, tr: a.tr }, cause = problem(s, y);
                    note(s, y, cause);
                    if (!cause)
                        x.tr = a.tr;
                }
            break;
        case 'scegli': {
            const pending = s.alerts.find(x => x.d === a.d);
            check(pending, 'Nessuna scelta aperta');
            const x = { ...(row || pending), tr: a.tr }, cause = problem(s, x);
            check(!cause || a.accept && ['Trainer impegnato', 'Capienza prevista', 'Sovrapposizione'].includes(cause), cause);
            note(s, x);
            if (row)
                row.tr = a.tr;
            else {
                check(s.rows.length < s.n, 'Completo');
                book(s, { d: x.d, t: x.t, tr: x.tr });
            }
            break;
        }
        case 'si':
            check(s.people.includes(a.p), 'Partecipante');
            if (!s.votes.includes(a.p))
                s.votes.push(a.p);
            break;
        case 'conferma':
            check(s.price !== null, 'Inserisci il prezzo');
            check(!s.options, 'Scegli la formula');
            check(s.people.length === 1 || s.people.every(p => s.votes.includes(p)), 'Attendi entrambi');
            check(s.state === 'Da confermare', 'Già deciso');
            s.late = !!(s.ended && s.start && s.today > s.start);
            s.state = 'Confermato';
            s.confirms++;
            s.drafts = s.people.map(p => ({ p, text: 'Rinnovo confermato per ' + p + ' · ' + s.n + ' lezioni' }));
            s.delivered = [];
            break;
        case 'fine':
            check(a.d >= s.last, 'Ciclo non terminato');
            s.today = a.d;
            s.ended = true;
            break;
        case 'schema':
            check(a.slots.length <= (a.freq || s.freq) && a.slots.every(x => Number.isInteger(x.day) && x.day >= 0 && x.day <= 6 && Number.isInteger(x.t) && x.t >= 0 && x.t <= 1380 && x.tr), 'Orari non validi');
            check(new Set(a.slots.map(x => x.day + '-' + x.t)).size === a.slots.length, 'Orario ripetuto');
            if (a.freq && a.freq !== s.freq && s.rows.length === s.n) {
                check(!s.rows.some(x => x.done) && a.slots.length === a.freq, 'Controlla orari e storico');
                const copy = { ...s, rows: [], alerts: [], slots: a.slots, freq: a.freq };
                fill(copy);
                check(copy.rows.length === s.n, 'Risolvi i conflitti prima di cambiare frequenza');
                s.preview = { slots: a.slots, freq: a.freq, rows: copy.rows.map((x, i) => ({ ...s.rows[i], d: x.d, t: x.t, tr: x.tr, end: x.t + 60 })) };
                break;
            }
            const wasComplete = s.freq === s.slots.length;
            s.slots = a.slots;
            s.freq = a.freq || s.freq;
            s.start ??= next(s, plus(s.last, 1)).next().value?.d || null;
            if (!wasComplete)
                fill(s);
            break;
        case 'aggiungi':
            check(s.freq === s.slots.length, 'Completa gli orari');
            check(s.rows.length < s.n, 'Nessun posto residuo');
            check(!s.rows.some(x => x.d === a.d && x.t === a.t), 'Doppione');
            check(!problem(s, a), problem(s, a));
            book(s, { d: a.d, t: a.t, tr: a.tr });
            const idx = s.alerts.findIndex(z => !z.id && z.d && z.cause !== 'Possibile doppione' && (!a.replace || z.d === a.replace));
            if (idx >= 0)
                s.alerts.splice(idx, 1);
            break;
        case 'pacchetto':
            check(Number.isInteger(a.n) && a.n > 0 && a.n <= 200, 'Quantità non valida');
            check(Number.isSafeInteger(a.price) && a.price >= 0, 'Inserisci il prezzo');
            check(a.n >= s.used, (s.used - a.n) + ' eccedente. Decidi l’attribuzione');
            check(!s.rows.some(x => x.done && a.release?.includes(x.id)), 'Storico protetto');
            if (a.n < s.rows.length) {
                const keep = s.rows.filter(x => !a.release?.includes(x.id));
                check(keep.length === a.n, 'Scegli le date da liberare');
                s.rows = keep;
            }
            const extra = a.n - s.n;
            s.n = a.n;
            s.price = a.price;
            if (extra > 0)
                fill(s, extra);
            break;
        case 'individuale':
            check(s.options, 'Nessuna rinuncia');
            delete s.options;
            s.manual = true;
            s.price = null;
            break;
        case 'preventivo':
            s.quote = s.manual ? null : a.n === s.n ? s.price : (s.listino?.[a.n] ?? null);
            break;
        case 'recuperato':
            s.recoveries[a.i].done = true;
            break;
        case 'rinuncia':
            check(s.state === 'Da confermare' && a.accept && s.people.includes(a.p), 'Conferma la rinuncia');
            if (Object.values(s.cash).some(x => x.p === a.p))
                s.alerts.push({ cause: 'Decidi come gestire il versamento' });
            s.people = s.people.filter(p => p !== a.p);
            for (const x of s.rows)
                x.people = x.people.filter(p => p !== a.p);
            s.rows = s.rows.filter(x => x.people.length);
            if (!s.people.length)
                s.state = 'Rinunciato';
            else
                s.options = ['Individuale', 'Nuova coppia'];
            break;
        case 'coppia':
            check(s.options && !s.people.includes(a.p), 'Scegli il partner');
            s.people.push(a.p);
            delete s.options;
            for (const x of s.rows)
                if (a.selected.includes(x.id)) {
                    const y = { ...x, people: [...x.people, a.p] }, reason = problem(s, y);
                    check(!reason, reason);
                    x.people.push(a.p);
                }
            break;
        case 'versa':
            check(s.people.includes(a.p) && Number.isSafeInteger(a.value) && a.value > 0 && a.d <= s.today, 'Verifica data e importo');
            s.cash[key] = { value: a.value, d: a.d, p: a.p };
            break;
        case 'quote':
            check(s.people.length === 2 && (!a.shares || s.people.every(p => Number.isSafeInteger(a.shares[p]) && a.shares[p] >= 0) && s.people.reduce((n, p) => n + a.shares[p], 0) === s.price), 'Quote non coerenti');
            s.shares = a.shares;
            break;
        case 'sposta': {
            check(row, 'Scegli seduta');
            const y = { ...row, d: a.d, t: a.t };
            check(!s.rows.some(x => (op==='aggiungi'||x !== row) && x.d === a.d && x.t === a.t), 'Doppione');
            check(!problem(s, y), problem(s, y));
            note(s, row);
            Object.assign(row, y);
            break;
        }
        case 'elimina':
            check(row, 'Data assente');
            note(s, row);
            s.rows = s.rows.filter(x => x !== row);
            break;
        case 'rete':
            if (a.packet && a.packet.rev < s.rev) {
                s.ignored = true;
                break;
            }

            break;
        case 'approva':
            s.approved = JSON.stringify(s.drafts[a.i]);
            break;
        case 'invia':
            check(s.approved && s.approved === JSON.stringify(s.drafts[a.i]), 'Serve approvazione');
            (s.authorizedDrafts??=[]).push(s.approved);
            delete s.approved;
            break;
        case 'svolta':
        case 'assenza':
            check(s.state === 'Attivo' && row && !row.done, 'Seduta non disponibile');
            check(op === 'svolta' || typeof a.recover === 'boolean', 'Decidi se concedere un recupero');
            row.done = op;
            row.hours = a.hours ?? null;
            if (op === 'assenza' && a.recover)
                s.makeup.push(row.id);
            else
                s.used++;
            break;
        case 'ultima':
            s.last = a.d;
            for (let x of s.rows)
                if (x.d <= a.d)
                    note(s, x, 'Prima della fine del ciclo');
            break;
        case 'chiusura':
            (s.closed ??= []).push(a.d);
            for (let x of s.rows)
                if (x.d === a.d)
                    note(s, x, 'Studio chiuso');
            break;
        case 'pausa':
            for (let x of s.rows)
                if (x.d >= a.from && x.d <= a.to && !x.done && x.people.includes(a.p)) {
                    (s.paused ??= []).push({ p: a.p, id: x.id, from: a.from, to: a.to });
                    x.people = x.people.filter(p => p !== a.p);
                }
            s.rows = s.rows.filter(x => x.people.length);
            break;
        case 'riprendi':
            for (let p of s.paused) {
                const x = s.rows.find(x => x.id === p.id);
                if (x && x.d >= a.d && !x.people.includes(p.p))
                    x.people.push(p.p);
            }
            s.paused = [];
            fill(s, undefined, a.d);
            break;
        case 'rinvia':
            check(!s.activations && a.d > s.last, 'Data non valida');
            s.start = a.d;
            s.deferred = true;
            for (const x of s.rows.filter(x => x.d < a.d)) {
                let y;
                for (const z of next(s, a.d))
                    if (!s.rows.some(q => q.d === z.d) && !problem(s, z)) {
                        y = z;
                        break;
                    }
                check(y, 'Nessuna data disponibile');
                Object.assign(x, y);
            }
            break;
        case 'recupero':
            s.recoveries.push(a);
            if ((s.people.length === 1 || a.common) && a.d > s.last) {
                change(s, 'ultima', a);
                s.proposed = next(s, plus(a.d, 1)).next().value?.d ?? null;
            }
            break;
        case 'decorrenza':
            check(a.d > s.last && (!s.late || a.d >= s.today), 'Data non valida');
            s.start = a.d;
            delete s.proposed;
            s.late = false;
            break;
        case 'riepilogo':
            s.summary = [s.used, s.rows.filter(x => !x.done).length, view(s).paid];
            break;
        case 'annulla':
            check(s.state === 'Attivo' && a.accept && a.done === 'storico' && a.future === 'libera' && a.cash === 'conserva', 'Decidi prima su storico, date e incassi');
            s.rows = s.rows.filter(x => x.done);
            s.state = 'Annullato';
            s.decision = a;
            break;
        case 'scarta':
            note(s, a);
            break;
        case 'piano':
            check(s.preview, 'Anteprima scaduta');
            if (a.accept)
                Object.assign(s, s.preview);
            delete s.preview;
            break;
        case 'successivo': {
            const last = s.rows.at(-1).d, child = initial(s.id + '-next', { last, today: plus(last, -7), freq: s.freq, slots: s.slots, price: s.price, n: s.n, people: s.people });
            change(child, 'calcola', {});
            s.next = child;
            break;
        }
        case 'testo':
            s.drafts[a.i].text = a.text;
            delete s.approved;
            break;
        default: throw Error('Comando assente ' + op);
    }
    activate(s);
    for (let x of s.rows) {
        check(Number.isInteger(x.t) && x.t >= 0 && x.t <= 1380, 'Ora non valida');
        x.end = x.t + 60;
    }
    s.rows.sort((a, b) => a.d.localeCompare(b.d) || a.t - b.t);

}
function view(s) {
    const paid = Object.values(s.cash).reduce((n, x) => n + x.value, 0);
    const remaining = s.shares ? Object.fromEntries(s.people.map(p => [p, s.shares[p] - Object.values(s.cash).reduce((n, x) => n + (x.p === p ? x.value : 0), 0)])) : { totale: s.price - paid };
    return { ...s, remaining, paid, excess: Math.max(0, paid - s.price), due: Math.max(0, s.price - paid), credits: s.state === 'Attivo' ? s.n - s.used : 0 };
}
if (typeof module !== 'undefined')
    module.exports = { initial, change, view };
