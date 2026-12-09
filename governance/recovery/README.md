# Prova di recupero — mandato 004

La prova esporta un database sintetico intero con pg_dump in formato custom e
i ruoli con pg_dumpall --roles-only --no-role-passwords. Aggiunge un file storage
e una configurazione sintetici. Cifra i quattro componenti e ripristina in un
secondo cluster vuoto. Non accetta URL o credenziali di database esterni.

Prerequisiti: laboratorio descritto in ../lab/README.md e client PostgreSQL 17
verificati dalla distribuzione ufficiale. PG_TOOLS_BIN deve contenere pg_dump,
pg_dumpall, pg_restore, psql. PG_TOOLS_LIB è opzionale se libpq è già installata.
Comando, da root e con percorsi locali assoluti:

```sh
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ=Europe/Rome PG_TOOLS_BIN=/percorso/postgresql/17/bin PG_TOOLS_LIB=/percorso/lib node --require ./governance/tools/loopback-only.cjs --test governance/recovery/recovery.test.cjs
```

Il test usa PostgreSQL server 17.6 e client 17.12 nella verifica del 9 dicembre.
Confronta righe, schema, RLS, ACL, definizioni funzioni e sequenze; riprova il
diniego anonimo e il replay idempotente. Verifica checksum di storage/config.
Il tempo del campione non è un RTO di produzione. Non copre Auth Supabase,
oggetti storage reali, Blobs, Edge Functions, DNS, webhook, segreti o volumi reali.

encrypted-bundle.cjs è un modulo sperimentale offline: seal(directory,keyFile,
output) restituisce manifest e SHA-256; open(bundle,keyFile,destination,sha256)
richiede l'impronta attesa da un registro protetto. AES-256-GCM, nonce casuale,
chiave di 32 byte in file privato separato, validazione prima dell'estrazione,
rifiuto symlink/traversal/duplicati e destinazione già esistente. Limite 100 MiB
di contenuto: non adatto a backup produttivi di dimensioni arbitrarie. Usare
directory locali private, senza altri processi che possano modificarle.

Il test genera e distrugge la chiave; NON è custodia operativa delle chiavi.
Prima dell'uso reale: revisione indipendente del formato, vault esistente,
seconda custodia e prova recupero chiave, retention, separazione accessi, hash
protetti e backup fuori dal dominio di guasto. Integrità non è certificazione.

Per il collaudo completo servono inventario backup disponibili e retention,
set consistente DB/storage/Blobs/config/codice, copia isolata senza cron/invii,
confronti autorizzati e misura RTO/RPO. Non fare restore sulla produzione.
