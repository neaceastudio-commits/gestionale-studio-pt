# Calendario Studio — Rigenerazione dopo il cambio formato PT

Il salvataggio del passaggio tra PT 1:1 e PT 1:2 apre la rigenerazione nel quadro pacchetto. Il modulo riprende gli orari già registrati e prepara l’anteprima quando tutti sono disponibili. Si può riaprire in seguito da **Rigenera lezioni PT**, anche se le vecchie prenotazioni sono già state annullate. Nella scheda, selezionare un formato PT deseleziona l’altro.

L’anteprima include le nuove lezioni, le prenotazioni del formato precedente da sostituire e i partecipanti interessati. Per una coppia attiva con lo stesso PT, il numero di nuove lezioni condivise è limitato dal residuo libero di entrambi. Gli appuntamenti già compatibili continuano a coprire il residuo. Storico, crediti acquistati e incassi sono conservati. Il comando esistente per spostare appuntamenti mantiene il proprio percorso.

La richiesta passa dalla funzione Calendario della Direzione autenticata. La migrazione `20261206182000_calendar_regenerate_pt_schedule.sql` calcola il piano sui pacchetti correnti, controlla che corrisponda all’anteprima e registra annullamenti e creazioni con il registro esistente in una transazione. Una ricevuta permette il reinvio della stessa conferma. La rigenerazione riguarda il ciclo corrente e gestisce i rinnovi successivi compatibili con le regole già presenti.

## Verifiche locali

- La riproduzione SQL sui dati sintetici falliva con le migrazioni precedenti. Con la correzione sono passati entrambi i sensi del cambio, il caso con le prenotazioni di coppia già annullate, il rifiuto della conferma superata, il rollback atomico, la rilettura e il reinvio.
- Con Node 24.14.1 sono passati 24 test mirati su rigenerazione, gestione orari, riattivazione e autorizzazioni. Passati anche i tre scenari Chromium sul database di test, con riapertura del quadro e prova di risposta persa. Le richieste del browser sono state intercettate per usare solo dati sintetici.
- La suite completa passa i primi 27 test e si ferma sul conteggio del pacchetto Netlify del checkout, con 15 funzioni su 16 attese, come già documentato nel censimento del Calendario. Il controllo statico separato si ferma sulla firma del precedente flusso di trasferimento PT, sostituito dalle lavorazioni preesistenti. Entrambi i controlli restano aperti per il rilascio.

## Stato

Checkout `feature/whatsapp-agenda-pt-v1`, revisione di riferimento `233e240`. La modifica è locale, insieme alle lavorazioni preesistenti. La mappa e il Portafoglio NEACEA sono stati rigenerati dallo stesso checkout. Prima della pubblicazione occorrono un candidato isolato dalla revisione online, la chiusura dei controlli di rilascio e l’applicazione autorizzata della migrazione seguita dal deploy del Calendario. La prova non ha scritto dati in produzione.
