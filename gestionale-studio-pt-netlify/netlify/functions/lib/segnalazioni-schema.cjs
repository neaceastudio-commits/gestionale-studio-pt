// Display list chiusa: nessun pixel originale, testo libero, URL o attributo copiato.
const comandi=['','Salva','Annulla','Avanti','Indietro','Aggiungi','Modifica','Conferma','Chiudi','Riepilogo','Giorno','Settimana','Programmi','Oggi','Home','Elimina','Profilo','Progressi','Scheda','Calendario','Clienti','Esercizi','Aiuto','Nuovo programma','Dashboard','Monitoraggio','Archivio','Cestino','Compilazione','Usa scheda','Hand Grip','Sala','Disponibilità','Situazione','Operatori','Messaggi','Diario','Nutrizione','Coaching','Personal','Note','Annulla modifiche','Cerca','Filtri','Aggiungi cliente','Rinnovi','Appuntamenti','Pagamenti','Indietro','Salva modifiche','Nuovo','Elenco','Carica','Sposta','Aiuto e guida','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica','Serie','Ripetizioni','Recupero','Carico','Durata','Allenamento','Programma','Settimane','Esercizio','Data','Orario','Inizio','Fine','Stato','Azioni','Dettagli','Seleziona','Modifica programma','Schede','Oggi','Precedente','Successivo','Esci','Aggiorna','Chiudi','Impostazioni','Nuovo appuntamento','Storico','Check-in','Profilo','Agenda','Trainer']
function valida(f){
 if(!Array.isArray(f)||f.length!==3)return false
 const [w,h,items]=f
 return [w,h].every(n=>Number.isInteger(n)&&n>=1&&n<=8192)&&Array.isArray(items)&&items.length>0&&items.length<=1200&&items.every(a=>Array.isArray(a)&&a.length===6&&a.every(Number.isSafeInteger)&&a[0]>=0&&a[1]>=0&&a[2]>0&&a[3]>0&&a[0]+a[2]<=w&&a[1]+a[3]<=h&&a[4]>=0&&a[4]<=5&&a[5]>=0&&a[5]<(a[4]>=4?105:a[4]===2?comandi.length:1))
}
function cattura(host){
 const w=innerWidth,h=innerHeight,items=[],front=[];let floating=false
 function box(b,k,n=0){
 const x=Math.max(0,Math.floor(b.left)),y=Math.max(0,Math.floor(b.top)),dx=Math.min(w,Math.ceil(b.right))-x,dy=Math.min(h,Math.ceil(b.bottom))-y
 if(dx>0&&dy>0&&items.length+front.length<1200)(floating?front:items).push([x,y,dx,dy,k,n])
 }
 function visita(e){
 if(e===host||e.hasAttribute('data-segnala-ui')||items.length>=1200||e.matches('script,style,template,noscript,[hidden],[inert]'))return
 const s=getComputedStyle(e)
 if(s.display==='none'||s.visibility==='hidden'||s.opacity==='0')return
 const b=e.getBoundingClientRect()
 if(e.matches('input,textarea,select,img,picture,video,iframe,canvas,svg,object,embed,[contenteditable],[data-private],[data-sensitive],[data-personal],[autofill]')||e.shadowRoot){box(b,3);return}
 if(e.matches('button,a,[role=button]')){
 const n=Number(e.dataset.operationalWeek)
 if(e.matches('#builderWeekNavigator button.week-button,#operationalWeekNavigator button.week-button')&&Number.isInteger(n)&&n>=0&&n<104)box(b,e.getAttribute('aria-pressed')==='true'?5:4,n+1)
 else box(b,2,Math.max(0,comandi.indexOf(e.textContent.trim())))
 return
 }
 if(s.backgroundColor!=='rgba(0, 0, 0, 0)'||parseFloat(s.borderTopWidth)>0)box(b,1)
 for(const node of e.childNodes){
 if(node.nodeType===1){const prev=floating;floating=prev||['sticky','fixed'].includes(getComputedStyle(node).position);visita(node);floating=prev}
 else if(node.nodeType===3&&node.textContent.trim()){
 const range=document.createRange();range.selectNodeContents(node)
 const label=comandi.indexOf(node.textContent.trim())
 const rects=Array.from(range.getClientRects?.()||[])
 for(const rect of rects)if(label>0&&rects.length===1&&e.matches('h1,h2,h3,h4,label,th,legend,summary,nav,[role=tab],.topbar-brand,.section-title'))box(rect,2,label);else box(rect,0)
 }
 }
 }
 visita(document.body)
 const f=[w,h,items.concat(front)]
 return valida(f)?f:null
}
function disegna(p,f){
 if(!valida(f))return
 const [w,h,items]=f,c=document.createElement('canvas'),scale=Math.min(2,1800/Math.max(w,h))
 c.width=Math.ceil(w*scale);c.height=Math.ceil(h*scale)
 const g=c.getContext('2d');g.scale(scale,scale);g.fillStyle='#f3f6f7';g.fillRect(0,0,w,h)
 for(const [x,y,a,b,k,n] of items){
 g.fillStyle=['#536471','#ffffff','#d2ebe5','#384852','#e8eef2','#066454'][k]
 if(k===0||k===3){g.fillStyle='#d5dee3';g.fillRect(x,y+b*.22,a,b*.56);continue}
 g.fillRect(x,y,a,b)
 if(k===1){g.strokeStyle='#cddade';g.strokeRect(x,y,a,b)}
 if(n){g.fillStyle=k===5?'white':'#153f3d';g.textAlign='center';g.textBaseline='middle';g.font='bold '+Math.min(16,b*.85)+'px sans-serif';g.fillText(k>=4?'Sett. '+n:comandi[n],x+a/2,y+b/2,a)}
 }
 const img=document.createElement('img');img.src=c.toDataURL();img.alt='Anteprima protetta';img.style.cssText='display:block;width:100%;height:auto;border:1px solid #ccd;margin:6px 0';p.append(img)
}
const viste={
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
