# Sicurezza e gestione delle segnalazioni

Rapporti e prove sensibili vanno nel registro riservato della Direzione, mai in
issue pubbliche. Il codice di questo repository è pubblico: non inserirvi chiavi,
URL con segreti, estratti di produzione, informazioni sanitarie o fixture reali.

## Modello delle minacce
Valutare accessi anonimi, PT fuori perimetro, escalation Direzione, replay,
concorrenza, webhook falsificati, dipendenze compromesse e credenziali sottratte.
Per Supabase verificare insieme schema esposto, grant, RLS, policy, viste e RPC.
RLS attiva non prova isolamento. RLS senza policy può essere deny-by-default.
`verify_jwt=false` sulle Edge Functions richiede verifica della protezione nel
codice; da solo non prova accesso non autorizzato.

Test obbligatori per modifiche di accesso: anonimo rifiutato, PT autorizzato,
PT diverso rifiutato, token alterato/scaduto, revoca ruolo e payload falsificato.
Per webhook: firma del corpo, timestamp/replay, idempotenza, limite dimensioni e
autorizzazione lato server. CORS non è autorizzazione. Non attivare prove di invio.

## Audit e dipendenze
`control.py scan` è un controllo a pattern sul working tree tracciato, con output
redatto. Non copre tutta la cronologia o ogni formato di segreto. Integrare uno
scanner completo, verificandone versione e checksum, prima dell'enforcement.
Eseguire `npm audit --json` per tutti i cinque lockfile. Non usare aggiornamenti
automatici forzati. L'esito dipende dall'advisory database al momento della prova.
SAST approfondita, DAST autenticata e scansione storica restano fasi distinte.

Segnalazione: ID, evidenza, gravità, probabilità 1–5, impatto 1–5, priorità,
proprietario, mitigazione, verifica negativa e rischio residuo. P0 per possibile
accesso/modifica anonima di dati sensibili; confermare il perimetro senza estrarli.
Ogni modifica critica a permessi richiede autorizzazione e test isolati.
SHA-256 verifica integrità, non sicurezza, identità dell'autore o assenza di bug.

## Confini del candidato 003
RPC server `SECURITY INVOKER`, search_path vuoto, nomi tabella su allowlist e parametri
SQL vincolati. Identità e referenza vengono rilette; il ruolo dichiarato dal client
non viene usato. I test di autorizzazione non sono una certificazione di sicurezza.
Le capability consensi sono bearer, durano un'ora e non sono una prova d'identità.
Non loggare token, firme, risposte sanitarie o contenuti del consenso. Conservare
ricevute e audit nel perimetro riservato. Rate limit Netlify preparato, non verificato
sul provider; contrasto spam e revoca selettiva inviti restano da valutare.

## Candidato 004
Credenziali di integrazione richieste da configurazione server, senza fallback
incorporato; presenza storica richiede gestione e rotazione separata. Il test di
configurazione verifica mancato invio quando assente e acknowledgement simulato.
Le difese del laboratorio limitano egress e accesso locale; non sono hardening
produttivo completo. La cifratura del bundle è una prova sperimentale, soggetta
a revisione indipendente prima di uso operativo. Le lacune reali restano aperte.
