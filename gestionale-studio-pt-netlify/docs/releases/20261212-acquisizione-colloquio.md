# Acquisizione PT — Colloquio iniziale

Candidato locale del 12 dicembre 2026 sul branch `feature/whatsapp-agenda-pt-v1`, commit di riferimento `233e240` con modifiche di lavoro preesistenti e della feature. La pubblicazione di riferimento documentata per Acquisizione è il deploy `6b157ce0d86775935181bd5e` del 6 dicembre, commit `1a03e40`. La registrazione del colloquio è pronta per il passaggio di rilascio dedicato.

## Flusso

- **Nuovo lead** chiede nome e cognome e un recapito. **Salva e apri colloquio** apre l’area del lead dopo la conferma del salvataggio.
- **Colloquio** riprende da Scadenze l’acquisizione a segmenti e la bozza IndexedDB. L’operatore conferma l’assenso, avvia e termina la registrazione. Le parti tornano disponibili sullo stesso browser se la trascrizione si interrompe. Il server conserva la trascrizione. Le parti audio locali vengono rimosse dopo la conferma del server.
- Il riepilogo consente di correggere la proposta automatica o compilare a mano servizio, obiettivi, disponibilità, prezzo concordato e prossimo passo. Il prezzo rimane un dato del colloquio.
- **Decide di iniziare** imposta **Pronto a iniziare** e abilita l’invio facoltativo del link anamnesi. **Archivia senza avvio** conserva il colloquio, sposta il lead in **Non iniziati** e consente di riaprirlo.

## Dati e verifiche

La rotta `POST /.netlify/functions/acquisition-calendar-activity?module=lead-interview` usa le sessioni PT firmate. Direzione e PT proprietario leggono il colloquio associato al lead. La nuova tabella `acquisition_interviews` ha RLS e privilegi di scrittura server. Registrazione, parti e riepilogo usano controlli di revisione. Lo stato del lead passa dal gateway Studio `studio_write_acquisition`.

Il collaudo usa Node 24, Chromium con microfono simulato e PostgreSQL locale (PGlite). Controlla prima registrazione, ripresa dopo errore e ricarica, correzione del riepilogo, salvataggio manuale, archiviazione e riapertura, disponibilità dell’anamnesi, isolamento dei lead, RLS e versione concorrente. Accesso, trascrizione e generazione sono simulati. Verifiche aggiuntive per i flussi Acquisizione, pianificazione e anamnesi storica. Sono passati 35 controlli Acquisizione, pianificazione e anamnesi, più 15 controlli del gateway e della sessione Calendario. Controllati anche la sintassi JavaScript e `git diff --check`.

Git resta sul commit `233e240`. La feature è nel checkout locale, con file modificati e nuovi file ancora fuori da un commit di rilascio.

## Passaggio di rilascio

Isolare la modifica sulla base effettiva di Acquisizione, verificare la configurazione server `OPENAI_API_KEY` per il sito e applicare la migrazione autorizzata `20261212165000_acquisition_interviews.sql`. Pubblicare il candidato tramite Git sul sito Acquisizione, poi verificare asset, rotta e registrazione con dati sintetici e configurazione del sito. La chiave OpenAI serve per trascrizione e proposta. Il riepilogo manuale usa soltanto il servizio dati Studio.

## Candidato di pubblicazione

La base Netlify è stata confermata nel deploy di produzione `6b157ce0d86775935181bd5e` e nel ramo GitHub `codex/private-studio-tables-acquisition-20261117` al commit `1a03e4026be7be09a4efc6b55a1cc2951671e013`. Il candidato isolato include il colloquio e i test con dipendenze fissate. Sono passati 39 controlli sul candidato, il comando di build di Acquisizione con sette funzioni e la verifica 401 per entrambe le operazioni protette. Chrome e PGlite hanno usato record sintetici e trascrizione simulata. La rotta del colloquio rifiuta sessioni PT superate o revocate.
