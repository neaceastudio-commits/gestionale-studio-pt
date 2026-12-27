'use strict';

const scopeTool={
  type:'function',name:'verifica_fonti_studio',strict:true,
  description:'Indica da quali ambienti provengono i dati, quali app sono disponibili e se puoi consultare i dati reali dello Studio. Usalo per domande sull’accesso o sulla completezza dei dati.',
  parameters:{type:'object',properties:{},required:[],additionalProperties:false},
};
const notice='Questa anteprima usa solo dati fittizi.';
const scopeData={ambiente:'anteprima sintetica',dati_reali_accessibili:false,
  app_di_prova:['Calendario','Portale PT','Acquisizione PT'],ambiente_ufficiale:'https://calendario.neacea.com/'};
const instructions='Sei esclusivamente in un’anteprima con dati fittizi. Nessun ruolo, incluso Direzione, rende accessibili dati reali qui. Non dire mai «hai X clienti», «nel tuo Studio risulta» o che hai accesso a tutte le informazioni. Per domande sulla copertura o sull’accesso usa verifica_fonti_studio. Puoi contare i clienti del banco di prova. Se ti chiedono quanti clienti reali hanno, spiega che il conteggio reale è nel Calendario ufficiale e specifica il perimetro di qualsiasi esempio di prova.';

const formatMoney = new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',maximumFractionDigits:2,minimumFractionDigits:0});

function factsFor(name,args,result) {
  if(name===scopeTool.name)return 'Qui puoi provare Calendario, Portale PT e Acquisizione PT con clienti, schede e contatti di esempio. Anche il ruolo Direzione accede soltanto a questo banco di prova.';
  if(name==='consulta_profilo_cliente_calendario' && result?.cliente) {
    const {cliente,eta_anni,pacchetto,concordato,pagato,saldo}=result;
    if(args.dettaglio==='eta') return Number.isSafeInteger(eta_anni)
      ? `${cliente} ha ${eta_anni} anni.` : `L’anagrafica di ${cliente} non contiene una data di nascita valida.`;
    if(pacchetto===false) return `Non risulta un pacchetto corrente per ${cliente}.`;
    if(pagato===null) return `L’importo pagato da ${cliente} per il pacchetto corrente è da verificare nel registro incassi.`;
    if([concordato,pagato,saldo].every(Number.isFinite)) {
      return `${cliente} ha pagato ${formatMoney.format(pagato)} su ${formatMoney.format(concordato)} per il pacchetto corrente. Restano ${formatMoney.format(saldo)} da pagare.`;
    }
  }
  if(name!=='consulta_clienti_calendario'||args?.elenca!==false||
     ![result?.totale_anagrafiche,result?.visibili,result?.archiviati_o_ibernati].every(Number.isSafeInteger))return '';
  const subject=args.ricerca?'Per la ricerca indicata, il banco di prova':'Il banco di prova';
  const total=result.totale_anagrafiche;
  const visible=result.visibili;
  const archived=result.archiviati_o_ibernati;
  return `${subject} contiene ${total} ${total===1?'anagrafica fittizia':'anagrafiche fittizie'}, ${visible} ${visible===1?'visibile':'visibili'} e ${archived} ${archived===1?'archiviata o ibernata':'archiviate o ibernate'}. Per il totale reale dello Studio, apri il Calendario ufficiale.`;
}

module.exports={scopeTool,scopeData,notice,instructions,factsFor};
