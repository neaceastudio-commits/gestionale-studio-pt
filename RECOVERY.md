# Disaster recovery

Stato: procedure predisposte, ripristino completo non ancora collaudato. Non
confondere clone Git, archivio sorgenti e backup dei dati. Obiettivi proposti,
da approvare e misurare: rollback frontend 30 minuti; app+config 4 ore; database
8 ore; RPO dati 24 ore solo dopo prova di backup giornaliero. RPO attuale ignoto.
Un RPO più stretto richiede verifica di PITR, costi e supporto già disponibile.

## Copertura richiesta
Codice: mirror Git completo con tutti i ref, LFS se presente, verifica bundle.
Database: schema, dati, grant, RLS, policy, RPC, trigger, estensioni, migrazioni.
Storage: oggetti binari, metadati, policy, checksum e accessi; un dump DB non basta.
Netlify Blobs: deduplicazione, ricevute, mappature CalDAV e configurazioni agenda.
Configurazioni: nomi/contesti delle variabili nel registro; valori solo in vault
esistente protetto. Custodia chiavi e codici MFA fuori dal repository.
Provider: domini/DNS, webhook senza segreti nel report, schedule e template.

## Esercizio trimestrale in ambiente isolato
1. Verificare hash e provenienza del set di backup, data e completezza.
2. Ricostruire il codice dal commit esatto e installare lockfile con ignore-scripts.
3. Ripristinare in database vuoto isolato, mai importare sopra produzione.
4. Bloccare egress verso provider e disattivare cron/invii nella copia.
5. Ripristinare storage e Blobs; verificare conteggi e checksum senza pubblicarli.
6. Eseguire fixture, test ruoli e manifest; misurare RTO e perdita dati effettiva.
7. Far verificare da persona distinta e registrare esito/limiti/azioni.

Il ripristino in produzione richiede un mandato incidente e autorizzazione.
Rollback codice e rollback DB sono diversi: una migrazione può rendere
incompatibile il vecchio frontend. Preferire forward fix quando il rollback
perderebbe scritture. Non riprodurre le code WhatsApp/email alla cieca.

## Evidenza locale 004
Eseguito pg_dump/pg_dumpall → bundle cifrato → pg_restore in cluster vuoto.
Confrontati dati, ACL/RLS, funzioni e sequenze; diniego anonimo confermato dopo
restore; storage/config sintetici identici. Vedere governance/recovery/README.md.
Il test locale non dimostra backup produttivi disponibili o recuperabili.
RTO/RPO produttivi restano non misurati; gli obiettivi sopra non sono garanzie.
