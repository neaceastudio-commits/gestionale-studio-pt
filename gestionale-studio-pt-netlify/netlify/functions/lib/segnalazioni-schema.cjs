// Display list chiusa: nessun pixel originale, testo libero, URL o attributo copiato.
const comandi=['','Salva','Annulla','Avanti','Indietro','Aggiungi','Modifica','Conferma','Chiudi','Riepilogo','Giorno','Settimana','Programmi','Oggi','Home','Elimina','Profilo','Progressi','Scheda','Calendario','Clienti','Esercizi','Aiuto','Nuovo programma','Dashboard','Monitoraggio','Archivio','Cestino','Compilazione','Usa scheda','Hand Grip','Sala','Disponibilità','Situazione','Operatori','Messaggi','Diario','Nutrizione','Coaching','Personal','Note','Annulla modifiche','Cerca','Filtri','Aggiungi cliente','Rinnovi','Appuntamenti','Pagamenti','Indietro','Salva modifiche','Nuovo','Elenco','Carica','Sposta','Aiuto e guida','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica','Serie','Ripetizioni','Recupero','Carico','Durata','Allenamento','Programma','Settimane','Esercizio','Data','Orario','Inizio','Fine','Stato','Azioni','Dettagli','Seleziona','Modifica programma','Schede','Oggi','Precedente','Successivo','Esci','Aggiorna','Chiudi','Impostazioni','Nuovo appuntamento','Storico','Check-in','Profilo','Agenda','Trainer']
comandi.push(...["#", "+", "+ Appuntamento", "-", "=", "?", "Accedi alla Suite", "Accedi come atleta", "Accesso Direzione richiesto.", "Accesso Personal Trainer", "Accesso rapido", "Agenda", "Agenda settimanale", "Agente AI", "Agente AI del Calendario", "Aggiorna", "Aggiorna archivio", "Aggiorna cestino", "Aggiorna relazioni", "Aggiornamenti dal tuo coach", "Aggiungi cliente", "Aggiungi esercizio", "Aggiungi esercizio a", "Aggiungi settimana", "Aggiunta a", "Aiuto", "Aiuto accesso", "Allenamenti:", "Allenamento A", "Allenamento B", "Allenamento C", "Allenamento D", "Altri servizi", "Altro", "Anagrafica", "Anagrafica assegnata", "Annulla", "Anteprima modello", "Anteprima stile", "Anteprima · dati fittizi", "Apple Calendar", "Apri / chiudi", "Apri il Calendario ufficiale", "Apri il riepilogo del piano", "Apri programma", "Archivio", "Archivio Programmi", "Archivio studio", "Area di lavoro", "Assegna dall’Archivio Programmi", "Assente", "Autorizzo anche l’utilizzo delle foto di monitoraggio all’interno della mia cartella personale del percorso.", "Azioni", "Bentornato/a", "Bozza pronta", "Calendario", "Calendario Studio", "Calendario studio", "Cambia cliente", "Capienza delle sale", "Carica CSV e genera bozza", "Caricamento del Calendario…", "Cartella", "Cerca", "Cerca cliente", "Cerca nell’archivio generale", "Cestino", "Check-in", "Check-in fatti", "Check-in settimanale", "Chiudi", "Chiudi anteprima", "Cliente", "Cliente a cui intestare il programma", "Cliente selezionato", "Clienti", "Clienti / - / Scheda interna", "Clienti attivi", "Codice / password", "Cognome", "Collega un profilo Baiobit esistente", "Come vuoi creare il programma?", "Compila carichi, ripetizioni e note della seduta.", "Compila il programma e scegli la destinazione al momento del salvataggio.", "Completa seduta", "Comunicazioni", "Conferma", "Conferma operazione", "Configurazione iniziale", "Consenso informato", "Consulta i documenti disponibili", "Contatti", "Cosa vuoi consultare?", "Crea", "Crea copia allenamento", "Crea o modifica programma", "Crea programma", "Crea una cartella qui", "Crea una copia modificabile per questo cliente. Le registrazioni delle sedute restano nell’originale.", "Data del test", "Dati del paziente", "Dati personali", "Dati scheda, settimane e duplicazione", "Descrizione", "Descrizione per i PT", "Deseleziona", "Destinazione", "Destinazione al salvataggio", "Dettagli", "Direzione", "Disponibilità", "Dom", "Domani", "Domenica", "Duplica", "Duplica allenamento", "Duplica allenamento selezionato", "Duplica programma completo", "Durata", "Editor programmi", "Editor programmi NEACEA", "Elimina allenamento", "Elimina cartella", "Email", "Email PT", "Email o password non valide. Contatta il tuo coach.", "Entra nel portale", "Esci", "Esercizi e progressioni", "Esercizi nell'allenamento", "Esercizio", "Filtra l'archivio, scegli la progressione e inserisci l'esercizio nella scheda.", "Fine", "Firma e invia consenso", "Forza della presa · Hand Grip", "Foto e consenso", "Frequenza", "G", "Gestione", "Gestisci archivio esercizi studio", "Gio", "Giorno", "Giovedì", "Grafico e storico dei check-in", "Gruppo", "Hai ricevuto la password via mail dal tuo coach.", "Hand Grip", "Ho letto e accetto il consenso informato per il percorso nutrizionale.", "Ho verificato che nomi e note tecniche non contengano informazioni personali del cliente.", "Home", "I miei clienti", "IL TUO PERCORSO", "Ieri", "Il programma sarà disponibile a tutti i PT dello studio. Le copie cliente restano indipendenti.", "Il tuo percorso personale", "Include i clienti del referente e quelli con sedute assegnate da completare.", "Inizio", "Inserisci email e codice ricevuti via mail per aprire la scheda PT studio.", "Inserisci email e password ricevuta via mail dal tuo coach", "Inserisci esercizio", "Inserisci il miglior valore ottenuto per ogni mano.", "Integratori", "Intensita", "Invia", "Invia codice via e-mail", "La copia resterà nel programma aperto. Carichi e registrazioni delle sedute non verranno copiati.", "La giornata di oggi", "La tua area personale", "Le modifiche si salvano automaticamente. Puoi confermarle anche qui.", "Leggi gli aggiornamenti dello studio", "Linea", "Linea di lavoro", "Lista esercizi", "Livello", "Lun", "Lunedì", "Mano destra (kg)", "Mano dominante", "Mano sinistra (kg)", "Mar", "Martedì", "Mer", "Mercoledì", "Mese di riferimento", "Mese successivo dall'aperto", "Messaggi", "Messaggio", "Messaggio dal coach", "Miglioria", "Modelli condivisi dello studio", "Modifica struttura programma", "Monitoraggio", "Monitoraggio Direzione", "Monitoraggio schede e salvataggi", "Mostra programmi di tutte le cartelle", "N", "NEACEA", "NEACEA Coaching", "NEACEA Suite", "NEACEA Suite · Area personale", "NEACEA — Calendario Gestionale", "Nessun cliente", "Nessun risultato", "Nome", "Nome cartella", "Nome del programma", "Nome della copia", "Nome della scheda", "Nome e cognome per firma", "Nome esercizio", "Nome programma", "Non ancora disponibili nella Suite", "Note", "Note default", "Note interne studio", "Note trainer", "Numero di allenamenti", "Nuova", "Nuova cartella", "Nuova conversazione", "Nuova misurazione", "Nuova scheda", "Nuovo allenamento", "Nuovo appuntamento", "Nuovo esercizio", "Nuovo programma", "Nuovo programma in archivio", "Nutrizione", "Obiettivo", "Oggi", "Ogni controllo resta memorizzato e viene confrontato con la prima misurazione.", "Operatore", "Operatori", "Orari", "Orari dei trainer", "Orari e sedute", "Orario", "PT", "Pacchetto", "Parole chiave", "Password", "Percorsi e continuità", "Periodo", "Personal Trainer", "Personal Training", "Personal Training · Coaching · Visbody · Baiobit", "Personal trainer", "Peso attuale", "Posizione del test", "Posti disponibili", "Prescrizione del modello in sola lettura. Seleziona una settimana per verificare tutte le progressioni.", "Presente", "Profili e pacchetti", "Programma", "Programma dell’archivio", "Programma mensile aperto", "Programmi eliminati", "Progressi", "Progressione", "Protocollo per confronti affidabili:", "Recupero", "Recupero default", "Registra peso, energia e sonno", "Relazione Baiobit", "Ricarica archivio", "Riepilogo", "Riepilogo proposta", "Rimuovi ultima settimana", "Rinnovi", "Rinnovi previsti", "Rinomina cartella", "Rinomina scheda", "Riscaldamento", "Riscaldamento generale", "SUITE", "Sab", "Sabato", "Sale", "Salva bozza", "Salva cartella", "Salva come nuova copia", "Salva in archivio", "Salva in archivio generale", "Salva modifiche", "Salva nello storico", "Salva nell’Archivio", "Salva nome", "Salva ora", "Salva per tutti i PT", "Salva programma in archivio", "Salva scheda", "Salvato", "Scadenza piano", "Scarta proposta", "Scegli Archivio generale per togliere i programmi dalla cartella. Il contenuto dei programmi resta identico.", "Scegli esercizio", "Scegli l'esercizio e la progressione. L'inserimento avviene nella scheda attiva del cliente selezionato.", "Scheda PT NEACEA Studio", "Scheda attuale e storico", "Scheda da duplicare", "Scheda operativa ·", "Schede", "Schede del cliente", "Schede e storico", "Se non hai il codice, inserisci la tua email e richiedilo qui.", "Sedute", "Seleziona prima un cliente dall'area Clienti.", "Seleziona tutti i programmi visibili", "Seleziona un cliente per creare o aggiornare la sua scheda di allenamento.", "Seleziona un cliente. Da qui potrai poi aprire la sua scheda o gestire tutti i programmi.", "Servizio", "Sessioni", "Settimana", "Settimana — di —", "Settimane", "Settimane di progressione", "Situazione clienti", "Sposta", "Sposta programmi", "Staff", "Stai modificando solo il programma nell’archivio. Le schede già assegnate ai clienti non cambiano.", "Stampa", "Stato", "Storico Hand Grip", "Strumenti", "Studio", "Studio personal", "Svuota cestino", "Team dello studio", "Telefono", "Tentativi per mano", "Togli ultima settimana", "Torna alla compilazione", "Torna indietro", "Trascina o seleziona i CSV della valutazione", "Trattamento nutrizionale", "Tutti", "Tutti i check-in", "Tutti i clienti", "Usa scheda", "Uso durante l'allenamento", "Vai agli esercizi", "Valutazioni e relazioni Baiobit", "Vedi compilazione", "Ven", "Venerdì", "Visita", "Vista compatta", "kg", "x", "·", "×", "—", "—%", "›", "⚖️", "⚖️ Peso corporeo", "⚡", "⚡ Livello di energia", "✅", "✅ Salva check-in", "💬 Come è andata questa settimana?", "📅", "📈 Andamento peso", "😴 Ore di sonno"])
function jpeg(f){return typeof f==='string'&&f.length<=245000&&f.startsWith('data:image/jpeg;base64,/9j/')&&/^[a-zA-Z0-9+/]+={0,2}$/.test(f.slice(23))}
function valida(f){
 if(jpeg(f))return true
 if(!Array.isArray(f)||f.length!==3)return false
 const [w,h,items]=f
 return [w,h].every(n=>Number.isInteger(n)&&n>=1&&n<=8192)&&Array.isArray(items)&&items.length>0&&items.length<=1200&&items.every(a=>Array.isArray(a)&&a.length===6&&a.every(Number.isSafeInteger)&&a[0]>=0&&a[1]>=0&&a[2]>0&&a[3]>0&&a[0]+a[2]<=w&&a[1]+a[3]<=h&&a[5]>=0&&((a[4]>=0&&a[4]<=5&&a[5]<(a[4]>=4?105:a[4]===2?comandi.length:1))||([6,7].includes(a[4])&&a[5]<1073741824)||(a[4]===8&&Math.floor(a[5]/2147483648)>0&&Math.floor(a[5]/2147483648)<comandi.length&&Math.floor(a[5]/33554432)%64>=10&&Math.floor(a[5]/33554432)%64<=42)))
}
function cattura(host){
 const w=innerWidth,h=innerHeight,items=[],front=[]
 let floating=false
 const viewport={left:0,top:0,right:w,bottom:h}
 function clip(a,b){return {left:Math.max(a.left,b.left),top:Math.max(a.top,b.top),right:Math.min(a.right,b.right),bottom:Math.min(a.bottom,b.bottom)}}
 function box(b,k,n=0){
  const x=Math.floor(b.left),y=Math.floor(b.top),dx=Math.ceil(b.right)-x,dy=Math.ceil(b.bottom)-y
  if(b.right>b.left&&b.bottom>b.top&&dx>0&&dy>0)(floating?front:items).push([x,y,dx,dy,k,n])
 }
 function rgb(s){
  const a=s.match(/[\d.]+/g)?.map(Number)
  return !a||a[3]===0?null:(a[0]<<16)|(a[1]<<8)|a[2]
 }
 function visita(e,bounds){
  if(e===host||e.matches('script,style,template,noscript,[hidden],[data-segnala-ui]'))return
  const s=getComputedStyle(e)
  if(s.display==='none'||s.visibility==='hidden'||s.opacity==='0')return
  if(s.position==='fixed')bounds=viewport
  const rect=e.getBoundingClientRect(),b=clip(rect,bounds)
  if(e.matches('input,textarea,select,img,picture,video,iframe,canvas,svg,object,embed,[contenteditable],[data-private],[data-sensitive],[data-personal],[autofill]')||e.shadowRoot){box(b,3);return}
  if(e.matches('#builderWeekNavigator button.week-button,#operationalWeekNavigator button.week-button')){
   const n=Number(e.dataset.operationalWeek)
   if(Number.isInteger(n)&&n>=0&&n<104){box(b,e.getAttribute('aria-pressed')==='true'?5:4,n+1);return}
  }
  const bg=rgb(s.backgroundColor),radius=Math.min(32,parseInt(s.borderRadius)||0)
  if(bg!=null)box(b,6,bg*64+radius)
  if(parseFloat(s.borderTopWidth)>0)box(b,7,(rgb(s.borderTopColor)??0xdbe4ea)*64+radius)
  const inner=clip(bounds,{left:s.overflowX==='visible'?0:rect.left,right:s.overflowX==='visible'?w:rect.right,top:s.overflowY==='visible'?0:rect.top,bottom:s.overflowY==='visible'?h:rect.bottom})
  for(const node of e.childNodes){
   if(node.nodeType===1){const prev=floating;floating=prev||['sticky','fixed'].includes(getComputedStyle(node).position);visita(node,inner);floating=prev}
   else if(node.nodeType===3&&node.textContent.trim()){
    const raw=node.textContent.trim().replace(/\s+/g,' ')
    const id=comandi.indexOf(raw)
    const range=document.createRange();range.selectNodeContents(node)
    const rects=Array.from(range.getClientRects())
    if(id>0&&rects.length){
     const u=clip(range.getBoundingClientRect(),inner)
     const size=Math.max(10,Math.min(42,Math.round(parseFloat(s.fontSize))))
     box(u,8,((id*64+size)*2+Number(parseInt(s.fontWeight)>=550))*16777216+(rgb(s.color)??0x153f3d))
    }else for(const r of rects)box(clip(r,inner),0)
   }
  }
 }
 visita(document.body,viewport)
 const f=[w,h,items.concat(front)]
 return valida(f)&&JSON.stringify(f).length<=42000?f:null
}
function disegna(p,f){
 if(!valida(f))return
 if(jpeg(f)){
  const image=document.createElement('img');image.alt='Schermata allegata';image.src=f
  return visualizza(p,image,0)
 }
 const [w,h,items]=f,c=document.createElement('canvas'),scale=Math.min(2,1800/Math.max(w,h))
 c.width=Math.ceil(w*scale);c.height=Math.ceil(h*scale)
 const g=c.getContext('2d');g.scale(scale,scale);g.fillStyle='#f3f6f7';g.fillRect(0,0,w,h)
 for(const [x,y,a,b,k,n] of items){
 if(k===6||k===7){
  const color='#'+Math.floor(n/64).toString(16).padStart(6,'0')
  g.beginPath();if(g.roundRect)g.roundRect(x,y,a,b,Math.min(n%64,a/2,b/2));else g.rect(x,y,a,b)
  if(k===6){g.fillStyle=color;g.fill()}else{g.strokeStyle=color;g.stroke()}continue
 }
 if(k===8){
  const style=Math.floor(n/16777216),size=Math.floor(style/2)%64
  g.save();g.beginPath();g.rect(x,y,a,b);g.clip()
  g.fillStyle='#'+(n%16777216).toString(16).padStart(6,'0')
  g.font=(style%2?'700 ':'400 ')+size+'px system-ui';g.textAlign='left';g.textBaseline='middle'
  const lines=['']
  for(const word of comandi[Math.floor(style/128)].split(' ')){
   const t=(lines.at(-1)+' '+word).trim()
   if(lines.at(-1)&&g.measureText(t).width>a+3&&b>(lines.length+.5)*size)lines.push(word)
   else lines[lines.length-1]=t
  }
  lines.forEach((v,i)=>g.fillText(v,x,y+b*(i+.5)/lines.length,a));g.restore();continue
 }
 g.fillStyle=['#536471','#ffffff','#d2ebe5','#384852','#e8eef2','#066454'][k]
 if(k===0||k===3){g.fillStyle='#d5dee3';g.fillRect(x,y+b*.22,a,b*.56);continue}
 g.fillRect(x,y,a,b)
 if(k===1){g.strokeStyle='#cddade';g.strokeRect(x,y,a,b)}
 if(n){g.fillStyle=k===5?'white':'#153f3d';g.textAlign='center';g.textBaseline='middle';g.font='bold '+Math.min(16,b*.85)+'px sans-serif';g.fillText(k>=4?'Sett. '+n:comandi[n],x+a/2,y+b/2,a)}
 }
 const img=document.createElement('img');img.src=c.toDataURL();img.alt='Anteprima protetta';img.style.cssText='display:block;width:100%;height:auto;border:1px solid #ccd;margin:6px 0';const pane=document.createElement('div');pane.style.cssText='max-width:100%;overflow:auto;max-height:58dvh'
 img.style.boxSizing='border-box';img.tabIndex=0;img.setAttribute('role','button');img.title='Tocca per ingrandire o ridurre'
 img.onclick=()=>{const zoom=img.style.width==='100%';img.style.width=zoom?Math.max(w,pane.clientWidth*2)+'px':'100%';img.style.cursor=zoom?'zoom-out':'zoom-in'}
 img.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();img.click()}}
 pane.append(img);p.append(pane)
}
const viste={Atleta:{home:'Schede PT'},Dashboard:{home:'Dashboard'},Cruscotto:{home:'Cruscotto'},Preventivi:{home:'Preventivi'},Acquisizione:{home:'Acquisizione'},Gestionale:{home:'Coaching gestionale'},
 PT:{summaryView:'Riepilogo',clientsView:'Clienti',monitorView:'Monitoraggio',programsView:'Programmi',apEditorView:'Editor programmi',templatesView:'Archivio',trashView:'Cestino',builderView:'Compilazione',sheetView:'Usa scheda',gripView:'Hand Grip',libraryView:'Esercizi'},
 Suite:{home:'Home',dashboard:'Nutrizione',checkin:'Check-in',storico:'Progressi',foto:'Foto e consenso',messaggi:'Messaggi',profile:'Profilo',calendar:'Calendario',pt:'Personal',coach:'Coaching'},
 Coaching:{diario:'Oggi',scheda:'Scheda',progressi:'Progressi',profilo:'Profilo'},
 Calendario:{dashboard:'Riepilogo',day:'Giorno',week:'Settimana',clients:'Clienti',room:'Sala',availability:'Disponibilità',situation:'Situazione',operators:'Operatori',messaggi:'Messaggi'}
}
const tipi=['Malfunzionamento','Suggerimento','Nota','Altro']
const decisioni=['In verifica','Funzionamento previsto','Istruzioni d’uso','Correzione prevista','Suggerimento accolto','Risolto','Chiuso']
function gestisci(user,req,righe){
 const no=()=>{throw Error('Operazione non disponibile')}
 if(!user?.attivo||!user.id||!['cliente','pt','direzione'].includes(user.ruolo))no()
 const admin=user.ruolo==='direzione'&&user.titolare===true
 const testo=s=>typeof s==='string'&&s.trim().length>0&&s.length<=1000?s.trim():no()
 const mie=righe.filter(x=>admin||x.autore===user.id&&x.app===user.app&&x.ruolo===user.ruolo)
 if(req.op==='lista')return mie.map(({autore,chiave,...x})=>({...x,storia:x.storia.map(({bozza,...evento})=>admin?{...evento,bozza}:evento)})).reverse()
 if(req.op==='nuova'){
  const {vista,tipo,chiave}=req
  if(user.ruolo==="direzione"||req.foto!=null&&!valida(req.foto)||!Object.hasOwn(viste,user.app)||!Object.hasOwn(viste[user.app],vista)||!tipi.includes(tipo)||typeof chiave!=='string'||!/^[a-z0-9-]{16,64}$/i.test(chiave))no()
  const prior=mie.find(x=>x.chiave===chiave)
  if(prior)return prior.id
  const id=righe.length+1
  righe.push({id,foto:tipi.slice(0,2).includes(tipo)?(req.foto??null):null,autore:user.id,ruolo:user.ruolo,app:user.app,vista,tipo,chiave,testo:testo(req.testo),storia:[{quando:Date.now(),stato:'Ricevuta'}]})
  return id
 }
 const x=mie.find(x=>x.id===req.id)
 if(!admin||!x||req.op!=='valuta'||!decisioni.includes(req.stato)||x.storia.length!==req.versione)no()
 x.storia.push({quando:Date.now(),stato:req.stato,bozza:testo(req.bozza)})
 return x.id
}
module.exports={gestisci,viste,decisioni}
