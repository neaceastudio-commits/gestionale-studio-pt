(()=>{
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
  righe.push({id,foto:req.foto??null,autore:user.id,ruolo:user.ruolo,app:user.app,vista,tipo,chiave,testo:testo(req.testo),storia:[{quando:Date.now(),stato:'Ricevuta'}]})
  return id
 }
 const x=mie.find(x=>x.id===req.id)
 if(!admin||!x||req.op!=='valuta'||!decisioni.includes(req.stato)||x.storia.length!==req.versione)no()
 x.storia.push({quando:Date.now(),stato:req.stato,bozza:testo(req.bozza)})
 return x.id
}
function posizione(app){
 const q=s=>document.querySelector(s)
 const vista=({PT:()=>q('#appShell:not(.hidden):not([inert]) .app-view.active')?.id,Suite:()=>q('#app.show .section.active')?.id.slice(8),Coaching:()=>q('.athlete-ui .athlete-tabs:not([inert]) [aria-current=page]')?.dataset.section,Calendario:()=>q('.topbar-tabs:not([inert]) .topbar-tab.active')?.dataset.view})[app]?.()
 return Object.hasOwn(viste[app]||{},vista)?vista:null
}
function monta(host,app,post,direzione=false){
 const r=host.attachShadow({mode:'open'})
 r.innerHTML=`<style>
 :host{font:16px/1.45 system-ui;color:#153f3d;display:block}*{box-sizing:border-box}button,select,textarea{font:inherit;border:1px solid #aac4c1;border-radius:12px;padding:11px;width:100%;margin:5px 0;background:white;color:inherit}button{background:#103d3c;color:white;font-weight:650;cursor:pointer}button:disabled{opacity:.55}textarea{min-height:96px;resize:vertical}small{display:block;color:#46645f}article{padding:14px 0;border-top:1px solid #cdded9;overflow-wrap:anywhere}p{white-space:pre-wrap}h2{font-size:21px;margin:10px 0}form{margin:12px 0}details[open]{overflow:visible}#preview img{cursor:zoom-in}summary{font-size:14px}details{background:#fff;border:1px solid #c8dcd7;border-radius:18px;padding:16px}summary{cursor:pointer;font-weight:700}output{color:#175649;font-weight:600}</style>
 <button type="button" id="report">Segnala problema</button><details><summary></summary><h2></h2><form><label>Categoria<select required><option value="" disabled selected>Scegli una categoria</option></select></label><div id="preview"></div><label>Note<textarea required maxlength="1000" placeholder="Descrivi il passaggio, senza nomi, dati sanitari o codici."></textarea></label><small>Controlla l’eventuale anteprima. Non scrivere dati personali nella nota.</small><button>Invia segnalazione</button></form><output role="status"></output><h2>Storico</h2><section></section></details>`
 const q=s=>r.querySelector(s), box=q('details'),form=q('form'),out=q('output'),list=q('section')
 const add=(parent,tag,t)=>{const e=document.createElement(tag);e.textContent=t;parent.append(e);return e}
 q('summary').textContent=direzione?'Segnalazioni ricevute':'Segnala o suggerisci'
 form.hidden=direzione
 tipi.forEach((t,i)=>add(q('select'),'option',['Anomalia o malfunzionamento','Miglioria','Note','Altro'][i]).value=t)
 let vista,epoch=0,key,foto=null
 const preview=q('#preview'),report=q('#report'),submit=q('form button')
 report.hidden=true
 function togli(){foto=null;preview.replaceChildren()}
 report.onclick=()=>{togli();box.open=true}
 const category=q('select')
 const canCapture=()=>tipi.slice(0,2).includes(category.value)
 category.onchange=()=>{
 togli()
 if(!canCapture())return
 togli()
 if(!vista||vista!==posizione(app))return reset()
 try{
 foto=cattura(host.getRootNode().host)
 if(!foto)throw Error()
 disegna(preview,foto)
 add(preview,'small','Anteprima protetta · Testi, immagini e campi coperti')
 const del=add(preview,'button','Rimuovi schermata');del.type='button';del.onclick=togli
 }catch{togli();preview.textContent='Cattura non disponibile. Puoi inviare solo la nota.'}
 
 }
 
 function reset(){epoch++;togli();form.reset();key=null;out.textContent='';list.replaceChildren();box.open=false}
 let start=0;async function mostra(){
 const n=++epoch
 list.replaceChildren()
 try{
 const {items:xs,more}=await post({op:'lista',start})
 if(n!==epoch)return
 if(!xs.length)add(list,'small','Nessuna segnalazione.')
 for(const x of xs){
 const a=add(list,'article','')
 add(a,'small','#'+x.id+' · '+x.app+' / '+viste[x.app][x.vista]+' · '+x.ruolo)
 add(a,'strong',x.tipo);add(a,'p',x.testo);if(x.foto)disegna(a,x.foto)
 for(const h of x.storia){
 add(a,'small',new Date(h.quando).toLocaleString('it-IT',{timeZone:'Europe/Rome'})+' · '+h.stato)
 if(h.bozza)add(a,'p','Bozza privata · '+h.bozza)
 }
 if(direzione){
 const f=add(a,'form',''),s=add(f,'select','');s.setAttribute('aria-label','Esito')
 for(const d of decisioni)add(s,'option',d)
 const b=add(f,'textarea','');b.required=true;b.maxLength=1000;b.placeholder='Risposta da valutare, nessun invio';b.setAttribute('aria-label','Bozza privata')
 s.value=decisioni.includes(x.storia.at(-1).stato)?x.storia.at(-1).stato:decisioni[0];b.value=x.storia.at(-1).bozza||'';const btn=add(f,'button','Salva valutazione e bozza')
 f.onsubmit=e=>{e.preventDefault();salva(btn,{op:'valuta',id:x.id,ref:x.ref,versione:x.storia.length,stato:s.value,bozza:b.value})}
 }
 }
 if(start){add(list,'button','Più recenti').onclick=()=>{start=Math.max(0,start-15);mostra()}}
 if(more)add(list,'button','Precedenti').onclick=()=>{start+=15;mostra()}
 }catch{if(n===epoch)out.textContent='Storico non disponibile.'}
 }
 async function salva(btn,req){
 if(btn.disabled)return
 const n=epoch;btn.disabled=true
 try{await post(req);if(n!==epoch)return
 start=0;togli();form.reset();key=null;out.textContent='Salvato. Lo storico può aggiornarsi con qualche secondo di ritardo.';await mostra()
 if(start){add(list,'button','Più recenti').onclick=()=>{start=Math.max(0,start-15);mostra()}}
 if(more)add(list,'button','Precedenti').onclick=()=>{start+=15;mostra()}
 }catch{if(n===epoch)out.textContent='Salvataggio non confermato. Controlla lo storico e la sessione.'}finally{btn.disabled=false}
 }
 form.onsubmit=e=>{e.preventDefault();if(vista!==posizione(app))return reset()
 salva(submit,{op:'nuova',foto:canCapture()?foto:null,tipo:q('select').value,vista,testo:q('textarea').value,chiave:key??=crypto.randomUUID()})}
 box.ontoggle=()=>{sync();if(box.open)mostra();else host.closest('dialog')?.close()}
 function sync(){if(!host.isConnected){observer.disconnect();return}const v=direzione?'direzione':posizione(app);if(v!==vista){if(vista)host.closest('dialog')?.close();reset();vista=v}
 host.style.cssText='position:static;width:100%';host.hidden=!v;host.style.display=v?'block':'none';q('h2').textContent=direzione?'Direzione':app+' · '+(viste[app][v]||'')}
 sync()
 const observer=new MutationObserver(sync)
 observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','inert','aria-current']})
 return ()=>{observer.disconnect();reset();host.remove()}
}

const app='Calendario'
function session(){
 try{
 if(app==='PT')return appState.accessToken
 if(app==='Suite')return sessione()
 if(app==='Coaching')return JSON.parse(localStorage.getItem('neacea-coaching-auth'))?.access_token
  function token(){const direct=new URLSearchParams(location.search).get('access');if(direct)return direct;for(const key of ['neacea-private-read-session','neacea-calendar-audit-session','neacea-studio-audit-session','neacea-acquisition-session-v1']){const v=sessionStorage.getItem(key);if(!v)continue;if(v.startsWith('{')){try{const x=JSON.parse(v);if(x.token)return x.token;}catch{}}else return v;}return '';}
 return token()
 }catch{return null}
}
const wrap=document.createElement('div')
wrap.dataset.segnalaUi=''
document.body.prepend(wrap)
const style=document.createElement('style')
style.textContent='html[data-segnala] #app.show>.nav-tabs{top:calc(58px + var(--segnala-h))!important}html[data-segnala] .studio .topbar:has(.calendar-wordmark){max-height:calc(100dvh - var(--segnala-h))}html[data-segnala] .client-portal-topbar{top:var(--segnala-h)!important}html[data-segnala] .workout-sidebar{top:calc(4rem + var(--segnala-h));max-height:calc(100dvh - 4rem - var(--segnala-h))}html[data-segnala]{--segnala-h:calc(48px + env(safe-area-inset-top,0px));scroll-padding-top:var(--segnala-h)}html[data-segnala] body>.topbar,html[data-segnala] .topbar,html[data-segnala] .sidebar{top:var(--segnala-h)!important}html[data-segnala] .sidebar{max-height:calc(100dvh - var(--segnala-h))}html[data-segnala] [data-segnala-ui]{display:block;height:var(--segnala-h);flex:none;grid-column:1/-1}'
document.head.append(style)
const root=wrap.attachShadow({mode:'open'})
root.innerHTML=`<style>button{font:600 13px system-ui;cursor:pointer;border:1px solid #d6e5e3;border-radius:20px;padding:8px 12px;background:#103d3c;color:white}#feedback{position:fixed;left:0;top:0;width:100%;height:var(--segnala-h);padding:env(safe-area-inset-top,0px) 6px 0;border-radius:0;z-index:150;box-shadow:0 2px 6px #0002}dialog{border:none;border-radius:20px;padding:14px;box-sizing:border-box;width:min(840px,96vw);overflow:auto;overscroll-behavior:contain;max-height:85dvh;color:#103d3c}dialog::backdrop{background:#07262777}header{display:flex;justify-content:space-between;font:600 17px system-ui;align-items:center;margin-bottom:10px}</style><button id="feedback" type="button" hidden>Segnala un problema, una nota o un suggerimento</button><dialog><header><span>Segnalazioni</span><button type="button">Chiudi</button></header><div></div></dialog>`
const button=root.querySelector('#feedback'),modal=root.querySelector('dialog'),area=modal.querySelector('div')
let stop,original
modal.querySelector('button').onclick=()=>modal.close()
function clean(){stop?.();stop=null;original=null;area.replaceChildren()}
modal.onclose=clean
function show(admin){
 if(modal.open)return
 clean()
 const t=session()
 if(!t||!posizione(app))return
 original=t
 const host=document.createElement('div')
 area.append(host)
 stop=monta(host,app,async req=>{
 if(session()!==t)throw Error()
 const res=await fetch('https://calendario.neacea.com/.netlify/functions/segnalazioni',{method:'POST',referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({...req,direzione:admin}),signal:AbortSignal.timeout(15000)})
 if(!res.ok||session()!==t)throw Error()
 return res.json()
 },admin)
 if(admin)host.shadowRoot.querySelector('details').open=true
 else host.shadowRoot.querySelector('#report').click()
 modal.showModal()
 if(!admin)host.shadowRoot.querySelector('select').focus({preventScroll:true})
}
button.onclick=()=>show(false)
let owner,last,allowed=false
async function verifyOwner(t){
 last=t;allowed=false
 if(!t)return
 try{
 const r=await fetch('/.netlify/functions/segnalazioni',{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({op:'accesso'}),redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'})
 if(r.ok&&await r.json()===true&&t===session()&&last===t){allowed=true;owner.hidden=false;owner.style.display='inline-flex'}
 }catch{}
}
if(app==='Calendario'){
 const msg=document.getElementById('messages-tab')
 owner=document.createElement('button');owner.type='button';owner.textContent='Segnalazioni';owner.hidden=true;owner.style.display='none';owner.className='neacea-help-trigger';owner.setAttribute('aria-label','Segnalazioni');owner.onclick=()=>show(true)
 msg.after(owner)
}
function update(){
 const v=posizione(app),t=v&&session()
 if(button.hidden!==!t)button.hidden=!t
 document.documentElement.toggleAttribute('data-segnala',!!t)
 if(owner){if(last!==t)verifyOwner(t);const hide=!t||!allowed;if(owner.hidden!==hide){owner.hidden=hide;owner.style.display=hide?'none':'inline-flex'}}
 if(original&&t!==original)modal.close()
}
let waiting=false
const observer=new MutationObserver(()=>{if(!waiting){waiting=true;requestAnimationFrame(()=>{waiting=false;update()})}})
observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','inert','hidden','aria-current']})
addEventListener('storage',update);addEventListener('pageshow',update);addEventListener('pagehide',()=>{modal.close();clean()})
update()

})()