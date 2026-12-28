# Calendario Studio — Rilascio e rientro dei rinnovi

Intervento del 29 dicembre 2026 sul solo Calendario. Base 80I `5fc084a`, deploy Netlify `6b32b45d4fb1dc4bc98ff22a`, candidato funzionale `84b9035`. La Direzione ha autorizzato aggiornamento Supabase e pubblicazione. Le due decisioni sui rinnovi reali restano escluse.

## Installazione

1. Ricontrollare il deploy di partenza e le impronte delle dipendenze su Supabase Studio PT. Preparare il solo artefatto Calendario con il comando di `netlify.toml`, 26 funzioni e quattro pianificazioni. Il pacchetto delle funzioni include il registro economico usato dal browser.
2. Tra due esecuzioni del processo dei rinnovi, applicare [la migrazione](../../supabase/migrations/20261228232144_calendar_renewal_hours_and_review.sql) in un’unica transazione come proprietario delle funzioni. Il blocco delle scritture sulle tabelle interessate dura quanto la transazione. Il timeout di acquisizione è quattro secondi. Se un controllo fallisce interrompere il rilascio. La versione 80I mantiene le chiamate già esistenti.
3. Controllare le 17 definizioni e i permessi, le sei definizioni precedenti custodite in `i011.pre77` e l’assenza di accesso dei ruoli applicativi alle due nuove tabelle. Attivare solo la versione verificata sul sito `new-calendar-neacea`. Mantenere il blocco delle pubblicazioni automatiche. Verificare identificativo, file, funzioni, orari e rifiuto delle richieste senza credenziali. Evitare invocazioni di processi programmati o azioni sulle pratiche.

## Rientro

Se l’aggiornamento SQL fallisce, la transazione annulla le modifiche. Se dopo il passaggio emergono errori, interrompere le operazioni sui rinnovi e riportare il sito a [80I](https://app.netlify.com/projects/new-calendar-neacea/deploys/6b32b45d4fb1dc4bc98ff22a). Verificare che sia nuovamente attivo. Applicare [il rientro SQL completo](../../supabase/rollback/calendar_renewal_hours_and_review.sql) in un’unica transazione come proprietario originale. Non usare il solo script di laboratorio `unione/rientro.sql`. Una divergenza di codice, permessi originali o dipendenze interrompe il rientro. In tal caso esaminare la divergenza prima di riprovare, senza forzare la rimozione.

Verificare il ritorno alle sei definizioni 80I e la rimozione delle undici aggiunte. Controllare la conservazione di `pre77` e `revoca_eventi` in `i011_archivio_80i`. Nessun ripristino di vecchi dati cliente. I crediti già attivati rimangono validi. Per le decisioni ancora aperte, confrontare con la Direzione le ricevute per operazione e fase prima di riprendere. Su 80I la verifica delle 77 riserve viene respinta anche con la prova di convalida precedente. Non ripetere l’attivazione né riapplicare la migrazione ignorando l’archivio.

## Prove su dati sintetici

PostgreSQL 17.10 su socket privato. Ripristino del dump iniziale e di sei database dopo l’aggiornamento. Verificati schema attivo, contenuto comprensivo di archivio e rilettura 80I senza operazioni, con 8 sedute confermate o attivate e con 77 sedute dopo decisione, convalida o attivazione. Un cambiamento estraneo nella funzione di controllo ha fermato il rientro senza effetti parziali. Tre tentativi su decisioni incomplete respinti. La copia di prova rappresenta il perimetro dei rinnovi. Non contiene clienti reali.
