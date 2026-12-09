# Registro funzionalità del Calendario

Mappatura iniziale verificata sui sorgenti, non censimento esaustivo di tutte le eccezioni.
I riferimenti non attestano che ogni test sia superato oggi. Risultati nel fascicolo riservato.

| ID | Funzione / regola | Test |
|---|---|---|
| CAL-AUTH | Identità e permessi: Sessione firmata, ruolo corrente riletto; actor del browser non fidato | `calendar-audit-auth.test.cjs` |
| CAL-PRIVATE | Lettura privata e paginazione: Perimetro PT applicato prima della paginazione; Direzione distinta | `calendar-private-pagination.test.cjs` |
| CAL-SHARE | Assegnazione/condivisione PT: Cliente assegnato e condiviso; verificare revoche e rinnovi | `calendar-client-sharing.test.cjs` |
| CAL-PLAN | Pianificazione pacchetti: Disponibilità, durata, conflitti, slot e calendario coerenti | `calendar-package-schedule.test.cjs` |
| CAL-BIRTH | Compleanni: Ricorrenza annuale, 29 febbraio e minimizzazione dati | `calendar-birthdays.test.cjs` |
| CAL-RENEW | Rinnovi previsti: Conferma/attivazione, idempotenza, trasferimento al PT assegnato nel candidato | `calendar-expected-renewals.test.cjs` |
| CAL-SAVE | Persistenza clienti: Versione attesa, errore e retry; non confondere salvataggio con completamento | `calendar-client-persistence.test.cjs` |
| CAL-RECOVER | Recupero lezioni: Cancellazione con recupero, nessun duplicato su retry | `calendar-automatic-recovery.test.cjs` |
| CAL-SUSPEND | Ibernazione e riattivazione: Conservare storico, ore e residui secondo regole | `calendar-package-suspension.test.cjs` |
| CAL-PAIR | Coppia e recupero singolo: Partecipanti indipendenti, partner sospeso, ricevuta idempotente | `calendar-pair-solo-recovery.test.cjs` |
| CAL-CONCUR | Concorrenza: Rifiutare versioni obsolete e doppie applicazioni | `calendar-save-concurrency.test.cjs` |
| CAL-BALANCE | Residui e rinnovi: Assenza scalata prima del rinnovo non deve creare credito | `calendar-renewal-residual-regression.test.cjs` |
| CAL-APPLE | Monitor Apple: Monitor distinto da sincronizzazione; test con fixture | `apple-caldav-monitor.test.cjs` |
| CAL-APPLEAUTH | Collegamento Apple: Autorizzazione manuale e origine delle richieste | `apple-caldav-manual-auth.test.cjs` |
| CAL-WEBHOOK | Ricevute WhatsApp: Verifica, deduplicazione, ordine stati; accettato non significa consegnato | `whatsapp-delivery-production.test.mjs` |
| CAL-MATRIX | Matrici WhatsApp: Regole e schedulazione per cliente; nessun invio nel test | `whatsapp-client-matrices.test.mjs` |
| CAL-AGENDA | Agenda WhatsApp: Preview e idempotenza; guard sito/contesto | `whatsapp-agenda.test.cjs` |
| CAL-EMAIL | Agenda email: Separare preparazione, invio e ricevuta | `email-agenda.test.cjs` |
| CAL-FINANCE | Incassi condivisi: Persistenza e concorrenza, accesso Direzione | `calendar-shared-finance.test.cjs` |
| CAL-CYCLE | Sequenza cicli: Continuità fra pacchetto corrente, rinnovi e recuperi | `calendar-cycle-sequence.test.cjs` |
| CAL-BUILD | Packaging funzioni: 24 entrypoint e moduli condivisi; runtime agente separato | `calendar-function-build.test.cjs` |

L’indice macchina `governance/features.json` collega sorgenti e test.
Le regole storiche sono conservate in `gestionale-studio-pt-netlify/docs/`.
Per aggiunte: indicare eccezioni, consumer, rischio e nuovi criteri di accettazione.
Per i riferimenti storici con problemi aperti, verificare la configurazione attuale prima di riaprire o chiudere una segnalazione.

## Mandato 003
- LEGACY-ACCESS: protegge quattro archivi mantenendo la modifica al referente corrente.
  La lista clienti segue il perimetro calendario; le modifiche anagrafiche/rinnovi
  della vecchia UI rimandano al Calendario, senza allargare privilegi.
- CONSENT-ACCESS: conserva testo, campi facoltativi, consensi, tutore/minore e stampa.
  I vecchi link non firmati vanno rigenerati; non vengono associati silenziosamente.
  La presa in carico non equivale a consegna email né a verifica dell'identità.
- CAL-BUILD: il candidato 003 porta gli entrypoint da 24 a 25.

## Regole consolidate nel mandato 004
Scheda cliente: non mostrare esito positivo né togliere righe dopo errore gateway;
interrompere apertura su letture incomplete. Modifiche generali demandate al
percorso già previsto dal Calendario, con errore visibile nella scheda legacy.
Consensi: prova browser di invito, minore, stampa e diniego PT su archivio.
Notifiche: configurazione obbligatoria lato server, nessun token fallback.
Il registro JSON collega queste regole alle prove; non è censimento esaustivo.
