(() => {
  const loadIssue = ['Impossibile completare il caricamento del Calendario',
    'L’app non è riuscita a caricare i dati della sessione o del Calendario.',
    'Controlla la connessione e premi Riprova. Se compare un errore di accesso, rientra dal Launcher o dal Portale PT.'];
  const conflict = ['Conflitto di orario',
    'L’orario può sovrapporsi a un appuntamento, a un blocco o alla disponibilità indicata.',
    'Leggi quali risorse sono coinvolte, poi verifica un altro orario, PT o spazio tra quelli disponibili.'];
  const uncertainSave = ['Il salvataggio non è confermato',
    'La risposta dell’app è mancata oppure l’operazione è stata rifiutata.',
    'Verifica se l’appuntamento compare già con i dati attesi prima di ripetere il salvataggio.'];
  const packageIssue = ['Residuo da riallineare',
    'Il residuo registrato differisce da quello calcolato con le sedute e le rettifiche del ciclo.',
    'Apri l’avviso nella lista Clienti per leggere i conteggi. Verifica prima il ciclo, le sedute svolte e le assenze scalate. Chiedi alla Direzione di verificare eventuali rettifiche.'];

  const guides = {
    dashboard: {
      title: 'Riepilogo',
      steps: ['Controlla gli appuntamenti in evidenza e apri il dettaglio di una seduta dalla sua riga.',
        'Premi un avviso cliente per leggere la spiegazione, i controlli da fare e l’eventuale collegamento alla schermata interessata.'],
      issues: [loadIssue],
    },
    day: {
      title: 'Giorno',
      steps: ['Seleziona la data per consultare lezioni e impegni. Apri una seduta per verificare orario, PT, partecipanti e stato.',
        'Per creare una seduta usa + Appuntamento. Controlla data, servizio, spazio e persone prima di salvare.'],
      issues: [conflict, uncertainSave],
    },
    week: {
      title: 'Settimana',
      steps: ['Scorri le settimane per controllare appuntamenti e distribuzione per giorno.',
        'Premi la data di un giorno per passare alla vista Giorno e consultare le singole sedute.'],
      issues: [conflict],
    },
    clients: {
      title: 'Clienti',
      steps: ['Cerca il cliente e apri il Quadro pacchetto per vedere sedute, residuo e storico disponibili.',
        'Premi un avviso accanto al cliente per vedere la spiegazione e i controlli da fare.',
        'Usa i filtri per ritrovare i profili. Le azioni disponibili dipendono dal tuo profilo e dallo stato del cliente.'],
      issues: [packageIssue, ['Non trovo un cliente', 'La ricerca e i permessi determinano quali profili sono visibili.',
        'Controlla filtri e grafia. Se il cliente dovrebbe comparire, verifica con la Direzione a chi è assegnato.']],
    },
    room: {
      title: 'Sale',
      steps: ['Consulta l’occupazione degli spazi e apri il giorno interessato per verificare le singole prenotazioni.'],
      issues: [conflict],
    },
    availability: {
      title: 'Disponibilità',
      steps: ['Verifica le fasce orarie dei PT. Controlla la persona e il periodo prima di aggiornare gli orari, se il profilo lo consente.'],
      issues: [['Una fascia non compare', 'La vista può mostrare un periodo o un operatore diverso da quello atteso.',
        'Verifica l’operatore selezionato e il periodo prima di inserire una nuova fascia.']],
    },
    situation: {
      title: 'Situazione clienti',
      steps: ['Consulta gli indicatori dei clienti visibili per individuare situazioni che richiedono un controllo.',
        'Per approfondire una segnalazione, verifica le sedute e il ciclo nel Quadro pacchetto del cliente.'],
      issues: [packageIssue],
    },
    operators: {
      title: 'Staff',
      steps: ['Consulta gli operatori e apri la scheda della persona per controllarne i dati e le opzioni disponibili.'],
      issues: [['Operatore assente dalla lista', 'L’operatore potrebbe essere fuori dal filtro corrente o avere uno stato diverso da quello atteso.',
        'Controlla i filtri e l’anagrafica prima di creare una nuova voce.']],
    },
    messaggi: {
      title: 'Messaggi',
      steps: ['Apri Comunicazioni dalla vista Messaggi per consultare le bozze e gli esiti disponibili.',
        'Verifica destinatari, contenuto e anteprima prima di confermare un eventuale invio.'],
      issues: [['Esito non disponibile', 'Il servizio può non aver ancora restituito l’esito di consegna.',
        'Aggiorna gli esiti e verifica il registro prima di ripetere l’invio.']],
    },
    appointment: {
      title: 'Appuntamento',
      steps: ['Verifica data, orario, servizio, operatore e partecipanti. Per una lezione 1:2 controlla entrambi i clienti.',
        'Apri il dettaglio della seduta per verificare stato e azioni disponibili. Se registri un’assenza, controlla il suo effetto sulle sedute residue.'],
      issues: [conflict, uncertainSave],
    },
    package: {
      title: 'Quadro pacchetto',
      steps: ['Controlla la decorrenza del ciclo e confronta sedute acquistate, programmate e residue.',
        'Consulta lo storico per distinguere le sedute del ciclo attuale da quelle dei cicli precedenti.'],
      issues: [packageIssue, ['Sedute da programmare', 'Il residuo del ciclo comprende sedute senza un appuntamento associato.',
        'Controlla prima le prenotazioni già presenti in agenda. Verifica anche il secondo partecipante nelle sedute 1:2.']],
    },
  };

  function canShow(topic) {
    if (!['availability', 'operators', 'messaggi'].includes(topic)) return true;
    const ptMode = typeof App !== 'undefined' && App.isPortalPtMode();
    return !ptMode && Boolean(document.getElementById('calendar-audit-button'));
  }

  NeaceaHelp.mount({
    guides,
    current: () => {
      const topic = document.querySelector('.view-panel.active')?.id.replace('view-', '') || 'dashboard';
      return canShow(topic) ? topic : 'dashboard';
    },
    topics: () => [...document.querySelectorAll('.topbar-tabs [data-view]:not([hidden])')]
      .map(button => button.dataset.view).filter(canShow),
  });
})();
