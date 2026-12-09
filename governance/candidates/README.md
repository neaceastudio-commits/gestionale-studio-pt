# Accesso protetto — candidato 003

Questi SQL sono esclusivamente per il laboratorio, fuori da `supabase/migrations`.
`access-003.sql` rifiuta database senza prefisso `neacea_gsr_lab_` e marker
`neacea.environment=local-test`. La creazione è transazionale e monouso;
la seconda applicazione non è una migrazione idempotente.

La fixture `access-postgres.test.cjs` ricostruisce solo colonne, ruoli e viste
necessarie con dati sintetici. Le tabelle vengono create senza concessioni ad
anon/authenticated; le RPC sono riservate al ruolo server. Il candidato non revoca
alcun permesso delle tabelle esistenti: verificare i consumer prima di progettare
il cutover. Non rimuovere i guard per eseguire questo file in produzione.

- Quattro archivi legacy: sessione verificata dal backend, ruolo attivo riletto,
  sola modifica dal PT referente corrente (anche Direzione), come `pt-data.js`.
  La consultazione tramite RPC resta consentita agli operatori PT/Direzione;
  l'elenco della vecchia scheda usa invece il perimetro del calendario privato.
  Questa differenza va verificata in accettazione con gli operatori.
- Carichi: sostituzione atomica della seduta identificata da esercizio/data/seduta,
  mantenendo il criterio storico. Snapshot obsoleto o parziale rifiutato.
- Consensi: capability HMAC separata dai token operatore, scadenza un'ora,
  ID casuale e associazione al cliente stabilita solo dall'invito Direzione.
  Accesso pubblico libero crea esclusivamente un consenso non associato.
  I vecchi link con ID/cliente non firmati richiedono rigenerazione esplicita.
- Ricevute: hash canonico, lock transazionale, stesso invio idempotente,
  dati differenti sullo stesso ID rifiutati. La firma digitata non è una firma
  digitale qualificata e la capability non prova l'identità della persona.
- Notifiche: disabilitate per default; provider attuale riusato. Claim persistente
  prima dell'invio; timeout/esito ambiguo non ritentato automaticamente. Stato
  `sending` rimasto aperto richiede verifica manuale come `uncertain`.
- Audit minimale delle scritture: identità operatore/cliente, risorsa, operazione,
  conteggio e data; nessun contenuto clinico nel log. Gli ID restano dati riservati.

Prerequisiti ancora da collaudare: configurazione dedicata della chiave di firma,
compatibilità dello schema completo e delle altre RPC, web UI su iPad, provider,
integrazione dei siti separati, ripristino completo. Il superamento dei test locali
non autorizza deploy, revoche o modifiche della produzione.
