# Rilasci controllati

Per questo mandato il deploy è vietato. Non cambiare branch produzione,
deployment lock, variabili, DNS, protezioni o permessi. Il branch governance
non deve eseguire automazioni operative. Un push non dimostra pubblicazione.

## Procedura per un futuro mandato autorizzato
Registrare sito ID, URL, branch, commit live, deploy ID, stato lock e manifest
precedente prima di modificare. Confrontare candidato sia con base branch sia
con produzione: isolare eventuali modifiche precedenti non ancora pubblicate.
Confermare che frontend e funzioni provengano dallo stesso artefatto.

Il manifest si crea fuori dalla directory degli artefatti:
`python3 governance/tools/control.py manifest DIR --commit SHA --mandate ID --output manifest.json`.
Verificarlo con `control.py verify DIR manifest.json --expected-sha256 HASH`.
Custodire HASH su canale separato protetto: modificare file e manifest insieme
elude un controllo senza radice di fiducia. Firmare attestazioni con identità
organizzativa/KMS o OIDC quando disponibile, senza conservare chiavi in CI.

Prima del deploy: test verdi, audit chiusi/deroghe esplicite, review indipendente,
backup verificato, rollback compatibile con DB, autorizzazione Direzione.
Dopo: salvare deploy ID e hash asset, provare solo homepage e asset statici in
smoke automatico; test applicativi autenticati su fixture autorizzate separati.
Non chiamare endpoint cron, sincronizzazione o invio come health check.

Per distribuire soltanto questa preparazione su un branch, il commit contiene
`[skip ci] [skip netlify]`. Non aprire preview automatica che erediti credenziali.
Workflow manuale: finché non è nel default branch la disponibilità di dispatch
non è garantita; collaudo locale non equivale a esecuzione GitHub Actions.
