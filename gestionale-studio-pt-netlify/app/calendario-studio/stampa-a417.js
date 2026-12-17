(()=>{
 if(window.__neaceaA4)return
 window.__neaceaA4=true
 let undo=[]
 const reset=()=>{while(undo.length)undo.pop()()}
 function attr(el,key){el.setAttribute(key,'');undo.push(()=>el.removeAttribute(key))}
 function message(el,text){
  const n=document.createElement('p');n.setAttribute('data-a4hint','');n.textContent=text;el.before(n);undo.push(()=>n.remove())
 }
 function visible(e){return !!e.getClientRects().length&&getComputedStyle(e).visibility==='visible'}
 addEventListener('beforeprint',()=>{
  reset()
  if([...document.querySelectorAll('#login-screen,#loginScreen,#access-gate,#login,.login-shell,.client-login-shell')].some(el=>visible(el)&&!el.closest('[hidden],.hidden')&&el.offsetHeight>0)){
   attr(document.body,'data-a4locked');return
  }
  const modal=[...document.querySelectorAll('dialog[open],.modal-backdrop,.modal-overlay,[aria-modal=true]')].filter(visible).pop()
  if(modal){
   for(let p=modal;p&&p!==document.body;p=p.parentElement){
    for(const child of p.parentElement.children)if(child!==p)attr(child,'data-a4skip')
    attr(p,'data-a4flow')
   }
  }
  for(const frame of document.querySelectorAll('iframe')){
   if(!visible(frame)||frame.offsetWidth<60)continue
   if(frame.id==='tool-frame'||frame.closest('#fattura-stampa')){
    try{
     const doc=frame.contentDocument
     if(!doc||doc.location.origin!==location.origin&&doc.location.href!=='about:blank')throw Error()
     const h=Math.max(doc.documentElement.scrollHeight,doc.body.scrollHeight)
     if(h>0){const prev=frame.style.cssText;frame.style.cssText+=';height:'+h+'px!important;max-height:none!important;width:100%!important';undo.push(()=>frame.style.cssText=prev)}
    }catch{message(frame,'Apri il documento e usa il suo comando Stampa.')}
   }
  }
  for(const el of document.querySelectorAll('textarea,input,select')){
   if(!visible(el)||el.closest('[inert],[hidden],.hidden,[aria-hidden=true],#login-screen,.login-screen,#login,[data-a4skip]'))continue
   if(/password|one-time-code|current-password|secret|token|pin\b|login|codice.accesso/i.test([el.type,el.autocomplete,el.id,el.name].join(' '))){attr(el,'data-a4skip');continue}
   if(!['textarea','text','number','select-one'].includes(el.type)||!el.value)continue
   const value=el.type==='select-one'?el.selectedOptions[0]?.textContent:el.value
   if(!value)continue
   const n=document.createElement('span');n.textContent=value;n.setAttribute('data-a4value','');el.after(n);attr(el,'data-a4skip');undo.push(()=>n.remove())
  }
  for(const el of document.querySelectorAll('div,article,section,aside,main,header,footer,ul,ol,pre')){
   if(!visible(el))continue
   const s=getComputedStyle(el)
   if(['sticky','fixed'].includes(s.position)||(['scroll','auto','hidden'].includes(s.overflowY)&&el.scrollHeight>el.clientHeight+1)||(['scroll','auto'].includes(s.overflowX)&&el.scrollWidth>el.clientWidth+1))attr(el,'data-a4flow')
  }
 })
 addEventListener('afterprint',reset)
})()
