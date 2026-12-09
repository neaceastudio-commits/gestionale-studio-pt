# Runbook operativo

## Ripresa da una nuova sessione
Leggere AGENTS.md, GOVERNANCE.md, ARCHITECTURE.md, FEATURE_REGISTRY.md, TESTING.md,
mandato e registro riservato. Verificare git status e commit remoto; interrogare
Netlify per commit/deploy live. Non ripartire da una memoria di conversazione.
Leggere le decisioni in governance/DECISIONS.md. Se la produzione è cambiata,
aggiornare evidenze senza sovrascrivere i risultati precedenti.

## Incidente
Registrare ID, ora Europe/Rome e UTC, sintomo, impatto e ultimo deploy. Leggere
metriche aggregate prima di log contenenti dati personali. Non invocare un cron
per vedere se funziona: potrebbe scrivere o inviare. Dati di osservabilità
incompleti non provano assenza di guasti; riconciliare aggregazioni divergenti.

Identificare l'ultimo artefatto noto funzionante, compatibilità DB e backup.
La Direzione autorizza contenimento e rollback in produzione. Conservare log
minimizzati, poi provare la correzione con fixture e regressioni. Nessuna
rotazione di chiavi senza piano per tutti i consumatori. Nessuna modifica
permessi durante il solo audit. Chiusura solo dopo verifica e analisi causale.

## Routine proposta, non ancora schedulata
Giornaliera: stato deploy, errori, cron, ultimo backup e integrità.
Settimanale: advisory dipendenze, mandati aperti e variazioni costi.
Mensile: copertura inventario, accessi e manifest; eliminazione duplicati solo
dopo accertamento del loro uso. Trimestrale: restore drill isolato e riesame RTO.
Ogni routine richiede identità in sola lettura e nessun messaggio ai clienti.

## Conflitti e invii del candidato 003
- Conflitto 409 nella scheda: preservare quanto digitato, ricaricare il dato corrente
  e confrontarlo; non forzare versioni o trasformare l'errore in successo.
- Consenso con timeout prima della risposta: ritentare dalla stessa pagina e token.
  Payload diverso sul token già acquisito richiede revisione dello Studio.
- Ricevuta notifica `uncertain` o `sending` sospesa: controllare il provider senza
  inviare un duplicato; nessun retry automatico. `sent` significa risposta positiva
  del provider, non recapito verificato.
- Link vecchio o scaduto: rigenerare dalla Direzione, non aggiungere ID alla query.
- Ripristino laboratorio: eliminare solo database locali sintetici o rollback DDL.
  Il rollback applicativo dopo una futura revoca ACL richiederà backend compatibile;
  non ripristinare permessi pubblici come scorciatoia.

## Ripresa dal mandato 004
Leggere il mandato 004, le due README laboratorio/recovery e il registro privato
aggiornato. Le correzioni UI rifiutano salvataggi/delete non riusciti e letture
incomplete; non promettere persistenza dopo un errore. Prima della revoca ACL
completare la mappa dei consumer anche sugli asset realmente pubblicati:
consumer-map.py è una ricerca testuale, non prova di utilizzo o completezza.
Rimangono collaudi provider, backup reali, Safari/iPad e CI ospitata. Non usare
produzione per aggirare un blocco di accesso o una dipendenza locale mancante.
