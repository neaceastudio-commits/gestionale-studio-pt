# Gestionale Studio PT — pubblicazione Portale PT

Si applicano anche le istruzioni del progetto NEACEA Studio.

## Autorizzazione dell'utente — 18 settembre 2026

Per le modifiche richieste al **Portale Personal Trainer**, l'utente ha chiesto
«pubblica in automatico»: dopo le verifiche pertinenti, eseguire il deploy senza
richiedere ogni volta una nuova conferma. Se i test falliscono o emerge un rischio
non risolto, non pubblicare; riportare il problema.

- Destinazione: `https://neacea-portale-personal-trainer.netlify.app/`.
- Netlify site ID: `3c87fb2e-525d-43b0-9a84-4699994352e4`.
- Pubblicare soltanto file e funzioni necessari alle modifiche PT verificate;
  preservare le altre release e le lavorazioni preesistenti del repository.
- Verificare l'effettiva pubblicazione e gli asset online dopo il deploy.
- Questa autorizzazione non comprende migrazioni, cancellazioni di dati reali,
  cambi di permessi, altri siti o pubblicazione indiscriminata di ogni push Git.
- Un'eventuale istruzione successiva «solo locale» prevale per quella modifica.

Riferimento per il rilascio isolato e i test:
`gestionale-studio-pt-netlify/docs/pt-usage-audit.md`.

## Integratori — DDT ricorrenti (istruzione utente 28 settembre 2026)

Quando l’utente carica un DDT integratori, seguire
`gestionale-studio-pt-netlify/docs/supplements-ddt-workflow.md`:
aggiornare carichi e prezzi dei prodotti esistenti; per prodotti nuovi eseguire
anche ricerca di foto/dati ufficiali e schede NEACEA web/PDF. Evitare duplicati.
Prezzo finale IVA inclusa: pubblico meno 20%, arrotondato ai €0,50 più vicini
(istruzione successiva del 7 ottobre 2026). Non applicare l’arrotondamento al
netto prima dell’IVA. Preservare i prezzi effettivi già salvati salvo rettifica
espressamente autorizzata.
Conservare i costi reali del DDT. Non richiedere di nuovo la politica prezzi.

## NEACEA-GSR-20261209-001 — governance calendario (9 dicembre 2026)
Per questo mandato prevale il vincolo di sola lettura sulla produzione: nessun
deploy, modifica dati, cron, invio, migrazione o cambio permessi. Le autorizzazioni
storiche PT riportate sopra non autorizzano rilasci di questo mandato.
Prima delle modifiche leggere GOVERNANCE.md, ARCHITECTURE.md, FEATURE_REGISTRY.md,
SECURITY.md, TESTING.md e il mandato in governance/mandates. Consultare anche la
documentazione esistente pertinente. Non sovrascrivere modifiche altrui.
Registrare decisioni, dipendenze, test non eseguiti e limiti delle verifiche.
Il registro riservato non deve finire nel repository pubblico o nel publish dir.
Nessuna dichiarazione di completamento senza evidenza. Nessuna review indipendente
attribuita all'agente autore. Le nuove regole di rilascio vanno autorizzate prima
di renderle obbligatorie. Leggere RUNBOOK.md per la ripresa del lavoro.

## Candidato accessi 003
Prima di modificare questi percorsi leggere `governance/candidates/README.md`.
Non eseguire i frontend con endpoint produzione per collaudarli: usare fixture e
trasporti simulati finché URL e credenziali staging non sono separati.
Non registrare come verificati test provider, browser o CI mai eseguiti.

## Mandato 004: prove browser e recovery
Usare governance/lab/README.md e governance/recovery/README.md. Il flag locale
è iniettato solo dal server di laboratorio; non distribuire fixture o harness.
Le prove effettive sono registrate nel dossier privato, distinto dal codice.
Nessun deploy, invio, rotazione credenziali o modifica dei permessi autorizzato.
