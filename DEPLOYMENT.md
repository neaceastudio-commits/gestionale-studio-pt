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

## Blocchi specifici del candidato 003
Non distribuire il branch: lo SQL è solo laboratorio, non una migrazione reale.
Per staging servono database e chiave `PT_ACCESS_SECRET` dedicati (minimo 32 caratteri
casuali), frontend configurati sul backend staging e nessuna credenziale produzione.
Le URL frontend attuali seguono i servizi esistenti: una preview non isolata potrebbe
raggiungerli. Non aprirla né eseguire invii fuori dai test con trasporto simulato.
`CONSENT_NOTIFICATIONS_ENABLED` è false per default. Attivazione solo in ambiente
di prova e con recapito autorizzato; provider, timeout e contratto di risposta da collaudare.
Distribuire in futuro backend e frontend coordinati, inclusi scheda e sito consensi
separati; poi validare tutti i consumer prima di revocare accessi diretti.
I vecchi URL consensi con ID/cliente in query richiedono invito firmato rigenerato.

## Prerequisiti aggiunti dal candidato 004
form-notify richiede GAS_WEBAPP_URL e GAS_SECRET_TOKEN nel contesto server di
ogni sito consumatore. URL HTTPS script.google.com, nessun fallback nel sorgente;
configurazione mancante o non valida causa 503 senza contatto col provider.
Prima di qualsiasi futuro rilascio verificare disponibilità per sito/contesto
e collaudare un provider isolato autorizzato. La rotazione di credenziali già
presenti nella cronologia deve essere coordinata separatamente e autorizzata.
Non distribuire governance/lab, fixture, chiavi o dossier riservati. Gli endpoint
predefiniti dei frontend restano produttivi: solo il laboratorio esplicitamente
locale li sostituisce. Nessun deploy candidato effettuato in questo mandato.

### Deriva della baseline osservata nel mandato 004
Durante il collaudo è stato rilevato un nuovo commit pubblicato da un altro
flusso: f909932b1e0a41d2161edeff649df3eb34814ee5. Il branch 004 conserva
la base 003. Il branch 004-reconciled combina invece quella release con il
candidato 004 mediante merge locale, senza conflitti. Le 32 suite includono
i due test della nuova regola orari fissi. La migrazione aggiunta dalla release
è preservata nel codice e testata su fixture; stato live non modificato né
ricertificato. Prima di rilasciare ricontrollare eventuale ulteriore deriva.
