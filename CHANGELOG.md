# Registro delle modifiche

## 2026-12-09 — NEACEA-GSR-20261209-001
Preparazione della governance del Calendario in branch separato: documentazione,
indice funzionalità/test, mandato strutturato, controlli locali, manifest e
workflow manuale proposto. Aggiornata una fixture di condivisione PT con la
revisione corrente e prova negativa del rifiuto 409 per client obsoleto.
Nessuna modifica applicativa, migrazione o deploy
inclusa nel diff di governance. Il branch base può contenere lavoro precedente
non pubblicato: confrontare sempre anche con il commit realmente online.

La documentazione precedente rimane in gestionale-studio-pt-netlify/docs, inclusi
releases/, calendar-functional-audit.md e calendar-audit-production-census.md.
Questi documenti sono evidenze storiche, con date e limiti propri. L'archivio
NEACEA_Governance_Calendario_baseline.zip è preservato nel fascicolo riservato,
con impronta e corrispondenza fra sezioni precedenti e nuove.

I risultati eseguiti e i rischi si trovano nel rapporto iniziale riservato.
Non considerare questa voce un'approvazione al rilascio.

## NEACEA-GSR-20261209-002 — candidato non pubblicato
Aggiornamento fast-xml-parser a 5.12.1 in root e CalDAV con lockfile; runner esteso
a 23 suite con PostgreSQL nativo esplicito, ambiente ripulito e rete limitata a
loopback nelle sole due suite dedicate. Il laboratorio SQL sensibile resta nel
repository privato neacea-platform. Nessuna migrazione o autorizzazione di rilascio.

## 2026-12-09 — NEACEA-GSR-20261209-003, candidato isolato
Accesso protetto per scheda legacy, salvataggi atomici con conflitti espliciti, invio
consensi limitato e idempotente, stampa autenticata, laboratorio PostgreSQL e test
frontend sintetici. Workflow manuale predisposto con runtime nativo fissato.
Nessuna pubblicazione, migrazione produzione o modifica di permessi effettivi.

## 0.4 — 2026-12-09 — candidato non pubblicato
- Laboratorio browser su PostgreSQL sintetico e recupero cifrato in cluster vuoto.
- Corretti esiti UI ingannevoli su errore e letture incomplete della scheda.
- Rimossi fallback configurazione notifiche; prerequisiti di rilascio espliciti.
- Runner a 32 suite, mappa testuale consumer, documentazione e registro aggiornati.
- Nessuna modifica alla produzione o ai permessi reali.
