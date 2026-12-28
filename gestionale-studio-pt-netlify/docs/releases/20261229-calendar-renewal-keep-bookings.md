# Calendario — Decorrenza del rinnovo e sospensione visibile

29 dicembre 2026 · Base pubblicata `39b6f3b`. Candidato locale del ramo `codex/calendario-rinnovi-unione-20261229`. Il checkout su `feature/whatsapp-agenda-pt-v1` conserva 375 voci preesistenti, nessuna in stage. Il candidato usa l'albero Git della versione pubblicata e un indice separato, con otto percorsi inclusa questa scheda.

## Comportamento

La proposta storica può riportare la data dell'ultima seduta consumata e un trainer superato. Se il vecchio ciclo è esaurito, il nuovo è interamente prenotato e trainer, schema e sedute sono coerenti, la Direzione può scegliere di mantenere le prenotazioni e confermare la prima data effettiva. Un intervallo senza sedute resta libero. L'elenco non scrive. Il server ricontrolla la scelta, la versione e le date. La transazione aggiorna il collegamento al ciclo e conserva il compenso della seduta. Usa il controllo di riprogrammazione, l'audit e la conferma con attivazione nativa. Il nuovo ciclo è da pagare e non contiene incassi.

Restano separati i rinnovi individuali sospesi. La scheda con 77 riserve e ciclo esaurito legge lo stato per la Direzione autorizzata. La decisione esplicita, la convalida e l'attivazione sono distinte. La lettura non crea una prova di attivazione. Nessuna estensione dei permessi del browser.

## Verifiche

- Riprodotti il blocco di decorrenza e il testo ambiguo prima delle modifiche. I test del servizio e di Chromium usano risposte simulate, compresi versione e data variate, altro operatore, doppio clic e schermo da 360 px.
- 147 test selezionati superati senza esclusioni durante la corsa. Compilazione separata delle 26 funzioni con `tests/calendar-function-build.test.cjs`.
- PostgreSQL 17 isolato con dati sintetici e schema del laboratorio I011. Installazione, rimozione e reinstallazione della funzione, accesso negato a anon e authenticated, sospensione respinta con 409 senza scritture, conferma con 200 e otto ID preservati, riapertura, ripetizione senza duplicati e rimozione della funzione senza perdita dei dati. Il laboratorio esterno non è incluso nella distribuzione.
- Sulla base online, un solo rinnovo autorizzato è stato attivato con operazione transazionale puntuale. Verifica indipendente dello stato, delle otto prenotazioni, dell'importo da pagare e dell'assenza di incassi. Per il rinnovo sospeso solo lettura. Non sono prove di pubblicazione del candidato.

## Rilascio e rientro

Con autorizzazione al rilascio, verificare la base, applicare `supabase/migrations/20261229001500_calendar_renewal_keep_bookings.sql` e pubblicare lo stesso candidato. Verificare sito, versione dello script, funzioni, permessi e sola lettura. Per rientrare ripristinare per prima l'applicazione precedente, poi applicare `supabase/rollback/calendar_renewal_keep_bookings.sql` dopo aver verificato che la funzione sia ancora quella di questo rilascio. Il rientro conserva i cicli già confermati.
