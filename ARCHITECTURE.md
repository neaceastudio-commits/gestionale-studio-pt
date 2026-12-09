# Architettura del Calendario

Sorgenti verificati nel branch di lavoro; identità della release online nel
registro riservato. `main`, ultimo commit di release e deploy non sono sinonimi.

| Componente | Percorso / responsabilità |
|---|---|
| Interfaccia | gestionale-studio-pt-netlify/app/calendario-studio |
| Backend | gestionale-studio-pt-netlify/netlify/functions |
| Autorizzazione | netlify/functions/lib/calendar-audit-auth.js |
| Accesso dati privati | lib/studio-private-endpoint.cjs e studio-private-read.cjs |
| SQL e transazioni | gestionale-studio-pt-netlify/supabase/migrations |
| Packaging | netlify.toml e tools/prepare-calendar-shared-function.cjs |
| Agent runtime | tools/calendar-agent-runtime, dipendenze autonome |
| Apple | tools/apple-caldav-production, sito separato |
| Email agenda | tools/email-agenda-production, sito separato |
| WhatsApp | lib/whatsapp-messages-handler.mjs, delivery e store Netlify Blobs |

Il browser passa le richieste ai gateway; questi verificano la sessione firmata
e rileggono identità/ruoli correnti. Il backend usa una chiave server Supabase.
Le operazioni applicative delegano a RPC PostgreSQL. Alcuni moduli JS condivisi
vengono copiati nel pacchetto backend: preservare la parità durante la build.
Il runtime dell'agente è installato da lockfile separato.

Confini di fiducia: browser non fidato; funzioni privilegiate; database con RLS,
grant e funzioni definer da valutare insieme; provider esterni; CI. I test usano
fixture e store in memoria. Gli ambienti di preview non devono ereditare chiavi
operative. Nessuna equivalenza fra nome staging e isolamento effettivo.

Non mettere la dashboard di governance nella cartella pubblicata del Calendario.
La proposta centrale riutilizza account esistenti, con repository privato per
rapporti e metadati, backend con autorizzazione Direzione e nessun dato cliente.

## Candidato 003: archivi legacy e consensi
La vecchia scheda usa `calendar-private-data` e la RPC server `studio_legacy_access`.
Il browser conserva le versioni realmente mostrate; il database decide autorizzazione,
conflitto e atomicità. Non esiste fallback pubblico per le letture o scritture migrate.
Il consenso usa `consent-gateway`, capability con scopo separato, ricevuta persistente
e RPC transazionale. La stampa usa il trasporto privato. Inviti Direzione limitati
a cliente e ID, durata un'ora; link in fragment. Vedi `governance/candidates/README.md`.

## Estensione di collaudo 004
Il laboratorio serve frontend reali → gateway reali → adattatore DB limitato →
PostgreSQL locale. Login e notifica restano simulati, dati e chiavi effimeri.
Non è aggiunta alcuna componente all'architettura produttiva. Il recovery usa
un secondo cluster locale e file storage/config sintetici.
