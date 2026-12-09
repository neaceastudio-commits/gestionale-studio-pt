# Laboratorio locale — mandato 004

Ambiente effimero con dati esclusivamente sintetici. Avvia PostgreSQL 17.6 su
127.0.0.1, applica fixture e candidato access-003, espone soltanto scheda cliente,
consenso e stampa. Non è un clone Supabase né un ambiente pubblicabile.

Preparazione da root, Node 22–24 e Linux x64:

```sh
npm ci --ignore-scripts --no-audit --no-fund --prefix governance/native-postgres
node governance/tools/prepare-postgres.cjs
npm ci --ignore-scripts --no-audit --no-fund --prefix gestionale-studio-pt-netlify/tools/coaching-editor
node gestionale-studio-pt-netlify/tools/coaching-editor/node_modules/playwright/cli.js install chromium
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ=Europe/Rome node --require ./governance/tools/loopback-only.cjs --test governance/lab/browser.test.cjs
```

Per un esame manuale usare lo stesso ambiente e preload, sostituendo l'ultimo
argomento con `governance/lab/server.cjs` e rimuovendo `--test`. Aprire soltanto
l'URL loopback stampato. Login fixture: owner@example.test / 123456 oppure
pt@example.test / 123456. Non inserire dati o credenziali reali. Ctrl-C elimina
il database effimero. In caso di interruzione forzata eliminare i residui locali
neacea-lab-004-* solo dopo aver verificato che il relativo processo sia fermo.

Il login simulato emette una sessione firmata con chiave casuale effimera; la
verifica della sessione e dei ruoli usa il modulo applicativo reale. L'adattatore
PostgREST locale è ridotto, non replica tutti i comportamenti Supabase. Il gateway
e le RPC sono quelli candidati; email e notifiche sono contatori locali.
Il server inietta NEACEA_LOCAL_TEST=true; i frontend rifiutano il flag su host
non loopback e rifiutano loopback senza flag. Host e Origin sono verificati,
CSP limita connect-src a self; Playwright blocca richieste verso altre origini.
Il preload non è un sandbox per codice ostile. Installazioni dipendenze/browser
usano rete; le prove applicative usano soltanto loopback.

Sette sottocasi verificano login, scheda, persistenza visita, conflitto su delete,
modifica generale rifiutata, invito firmato, minore, acquisizione/stampa e ruoli.
Viewport mobile/tablet Chromium non equivale a Safari o a iPad reale. Nessuna
verifica di OTP, deliverability, rate limit Netlify o integrazioni live.
Non esporre questo server su rete, Netlify, Render o Supabase.
