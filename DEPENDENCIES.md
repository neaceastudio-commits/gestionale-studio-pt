# Dipendenze e supply chain

| Unità | Manifest / lockfile | Ruolo |
|---|---|---|
| Root | package.json, package-lock.json | @netlify/blobs 11.0.3; fast-xml-parser 5.12.1 (candidate branch only) |
| Agent | tools/calendar-agent-runtime/package*.json | Runtime agente |
| Apple | tools/apple-caldav-production/package*.json | CalDAV |
| Email | tools/email-agenda-production/package*.json | Agenda email |
| Editor/test | tools/coaching-editor/package*.json | PGlite, esbuild, Playwright, PostgreSQL embedded |

I percorsi tools sono sotto gestionale-studio-pt-netlify. Node dichiarato >=22
<25. Usare lockfile e npm ci; auditare dipendenze dirette/transitive per ogni
unità, distinguendo dev e runtime. Non interpretare zero advisory come sicurezza
dimostrata. Non installare script lifecycle in audit senza averli esaminati.

Accoppiamenti: Calendario ↔ Supabase PT; gateway condivisi ↔ Portale PT,
Cruscotto e acquisizione; CalDAV ↔ Apple e Blobs; email ↔ Resend; WhatsApp ↔
provider e Blobs. Alcuni cron sono presenti anche su siti separati: controllare
site guard, feature flag e idempotenza prima di dedurre doppio invio.

La build copia package-schedule.js, whatsapp-agenda-text.js e
whatsapp-client-models.js nel backend. Verificare identità e risoluzione import.
Pinnare le Actions a SHA e limitare permissions. Le versioni proposte delle
Actions vanno aggiornate con mandato dedicato e prova su branch isolato.

## Runtime test 003
`governance/native-postgres` blocca `embedded-postgres` a 17.6.0-beta.15, PostgreSQL
17.6, riusando la dipendenza già verificata nel laboratorio privato. Solo test;
non viene inclusa nelle funzioni di produzione. Lockfile e manifest symlink
verificato rendono riproducibile la preparazione Linux x64; nessun nuovo servizio.

## Strumenti di laboratorio 004
Playwright 1.56.1 dal lockfile coaching-editor esistente; Chromium Headless Shell
dal download ufficiale Playwright. Nessuna nuova dipendenza runtime del prodotto.
PostgreSQL client 17.12 da pacchetti Debian ufficiali estratti localmente, non
inclusi nel repository. Server 17.6 dal lockfile governance/native-postgres.
Il modulo bundle usa esclusivamente crypto/fs/path di Node. Prove e download
non autorizzano nuovi servizi, abbonamenti o promozioni automatiche.
