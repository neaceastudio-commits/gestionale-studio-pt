# Acquisizione PT — Lead Coaching

Candidato locale sul branch `feature/whatsapp-agenda-pt-v1`, HEAD `233e240`. La versione di Acquisizione pubblicata prima di questo intervento è `c4ef3c9`, deploy `6b1d77f08ca4890776d5463c`.

## Flusso

- I lead attivi con solo il servizio Coaching compaiono automaticamente nella scheda **Coaching**. Per i lead con più servizi la Direzione può scegliere **Sposta in Coaching** dalla scheda e riportare i lead misti in PT. Lo spostamento aggiorna la sezione del lead esistente e conserva stato, servizi, colloquio e anamnesi.
- I lead **Pronti a iniziare** della sezione Coaching possono aprire il [Gestionale Coaching](https://coaching.neacea.com/gestionale/#dashboard) e usare il percorso anamnesi già disponibile in Acquisizione.
- Le conferme del Calendario, le coppie PT 1:2 e la lettura Acquisizione PT dell’Agente Studio usano il perimetro PT. I lead archiviati rimangono consultabili dall’archivio.

## Dati e verifiche

La sezione manuale riusa il marcatore `[ACQUISIZIONE_SEZIONE]` in `acquisizioni.impressioni` e la scrittura protetta esistente con conferma e controllo della revisione. Aggiunto il valore `Coaching`. Il percorso di ingresso al gestionale usa l’autenticazione di NEACEA Coaching.

Riprodotta la presenza di un lead solo Coaching in Attivi PT prima della correzione. Superati 41 controlli su Acquisizione, pianificazione e letture Studio. Chrome e PostgreSQL locali con record sintetici hanno verificato la scheda automatica, lo spostamento misto, la rilettura dopo ricarica e il ritorno alla lista PT. Verificati anche la visibilità dell’anamnesi, il collegamento al gestionale, i conflitti di versione e la risposta HTTP 200 dell’ingresso Coaching.

File principali in `app/acquisizione/index.html`, `netlify/functions/lib/acquisition-pair-activation.js` e `netlify/functions/lib/studio-pt-data.cjs`. Il checkout conserva modifiche locali precedenti e correnti. Per il rilascio, isolare la modifica sulla base effettiva di Acquisizione e verificare separatamente il consumatore Agente Studio. Il flusso riusa lo schema esistente.

## Candidato di pubblicazione Acquisizione

Candidato isolato dal commit online `c4ef3c9`. Include l’interfaccia Acquisizione e il controllo del server per le coppie PT 1:2. Superati 43 controlli sul candidato, compresi browser e PostgreSQL locali, e la build Netlify di Acquisizione con sette funzioni. L’adeguamento della lettura Acquisizione PT dell’Agente Studio rimane nel checkout di lavoro per la pubblicazione del relativo servizio.
