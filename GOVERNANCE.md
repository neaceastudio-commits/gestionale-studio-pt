# NEACEA Software Governance, Security & Recovery

Versione 0.1 — mandato NEACEA-GSR-20261209-001, 9 dicembre 2026.
Pilota: Calendario. Questo branch prepara il sistema; non abilita deploy, cron,
migrazioni o nuovi permessi. Registro riservato dell'ecosistema separato dal
repository pubblico. Non inserire qui vulnerabilità dettagliate o dati reali.

## Percorso di una modifica
Mandato → rischio/dipendenze → criteri di accettazione → branch isolato →
implementazione minima → test → review → manifest → approvazione Direzione →
deploy → smoke test → chiusura o rollback. Una fase non verificata resta aperta.
Usare ID `NEACEA-GSR-AAAAMMGG-NNN`. Stato ammesso: verified,
implemented_unverified, planned, blocked, failed. Ogni risultato cita commit,
comando, data, ambiente, exit code ed evidenza con hash. Non trasformare i
risultati storici in verifiche attuali. Vedi governance/mandates e features.json.

La Direzione approva ambito, rischi residui e produzione. L'implementatore
documenta e testa. Un revisore distinto controlla il diff e le evidenze; se non
disponibile, registrare il blocco, senza etichettare l'autore come indipendente.
L'operatore del rilascio conferma sito, base e punto di ripristino.

## Controlli
`python3 governance/tools/control.py validate` valida documenti e riferimenti.
`python3 governance/tools/test_control.py` prova i controlli anche in negativo.
`python3 governance/tools/run_checks.py /tmp/neacea-checks` esegue suite sintetiche.
Il workflow proposto è solo manuale e non obbligatorio. Prima dell'enforcement:
tre candidati isolati, test negativo dei blocchi e revisione indipendente.

Blocco proposto: test/build falliti, segreto confermato, rischio critico aperto,
migrazione priva di prova di ripristino, evidenze mancanti o approvazione assente.
Il gate locale valuta un registro; non verifica l'identità di chi lo compila e
non è una barriera infrastrutturale. Ruleset/protected environment e firme sono
necessari prima di considerarlo obbligatorio. Nessuna eccezione implicita.
