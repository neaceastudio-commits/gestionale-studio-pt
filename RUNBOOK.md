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
