# Collaudo

Ambiente locale senza credenziali produzione; Node >=22 <25. Installazione:
`npm ci --ignore-scripts --no-audit --no-fund`, poi lo stesso comando con
`--prefix gestionale-studio-pt-netlify/tools/coaching-editor`.

`python3 governance/tools/run_checks.py /tmp/neacea-checks` esegue 23 suite
selezionate. Ogni file ha timeout, exit code e hash log. L'ambiente del processo
è ricostruito con una allowlist. Il preload blocca fetch e connessioni native;
le fixture possono sostituirli. Non è un sandbox per codice malevolo, né copre
tutti i 203 file presenti nella cartella tests. Non eseguire glob indiscriminati:
alcuni script sono browser, dipendono da PostgreSQL nativo o possono essere live.

Build isolata: `node --test gestionale-studio-pt-netlify/tests/calendar-function-build.test.cjs`.
Questa prova installa il runtime agente da npm e compila 24 entrypoint; non
richiede chiavi né invoca le funzioni. Serve accesso al registry per npm ci.
`python3 governance/tools/test_control.py` prova alterazione, file mancanti,
file aggiuntivi, symlink, traversal, duplicati e gate che blocca dati incompleti.

Un errore esistente resta failed; una dipendenza indisponibile resta blocked;
un test non eseguito non è un successo. Prima del rilascio aggiungere browser
su fixture isolate: login, viste, clienti assegnati, coppie, rinnovi, incassi,
concorrenza, iPad, timezone Europe/Rome e cambio ora. Collaudo provider richiede
ambiente di test e destinatari autorizzati. Nessun test automatico deve inviare
comunicazioni ai clienti o scrivere sugli appuntamenti reali.

## Mandato 002: PostgreSQL nativo opzionale
Il runner accetta `--embedded-postgres-module /percorso/embedded-postgres/dist/index.js`.
Installare il runtime fissato e verificato dal laboratorio privato, senza credenziali
produzione. Per le due suite PostgreSQL è consentito solo loopback; le altre
conservano il blocco rete totale. Questo guard non è un sandbox per codice ostile.
Senza modulo le due suite restano blocked, mai skipped/passed. Il workflow manuale
non installa ancora questo runtime: resta non pronto per l'enforcement.

## Mandato 003: laboratorio riproducibile
Il runner corrente seleziona 28 suite; tre richiedono PostgreSQL locale.
Il vecchio limite di 23 e l'assenza del runtime nel workflow descrivono il mandato 002.
Ora il workflow manuale include installazione bloccata dal lockfile e preparazione
Linux x64 senza lifecycle script; esecuzione GitHub Actions ancora non collaudata.

```sh
npm ci --ignore-scripts --no-audit --no-fund --prefix governance/native-postgres
node governance/tools/prepare-postgres.cjs
python3 governance/tools/run_checks.py /tmp/neacea-checks --embedded-postgres-module "$PWD/governance/native-postgres/node_modules/embedded-postgres/dist/index.js"
```

La build compila 25 funzioni. I test VM esercitano il codice frontend con trasporto
simulato: non sostituiscono Safari/iPad o il collaudo con Netlify/Supabase reali.
Il nuovo test nativo include 11 sottocasi più il contenitore: non chiamarli 12 audit.

## Mandato 004: browser reale e recupero nativo
Il runner corrente seleziona 32 suite (incluse configurazione notifiche e bundle).
Le indicazioni numeriche precedenti restano cronologia dei mandati. Eseguiti:
32 suite senza fallimenti, build 25 funzioni, Chromium con 7 sottocasi su fixture
PostgreSQL, recovery pg_dump/pg_restore con 6 sottocasi. Comandi riproducibili in
governance/lab/README.md e governance/recovery/README.md. Il workflow manuale
prepara anche il browser; non è stato eseguito sul runner GitHub. Non contiene
il test recovery, che richiede client PostgreSQL verificati separatamente.
Restano Safari/iPad reali, provider, staging completo e revisione indipendente.
