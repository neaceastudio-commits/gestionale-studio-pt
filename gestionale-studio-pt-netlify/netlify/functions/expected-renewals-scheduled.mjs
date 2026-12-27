import auth from './lib/calendar-audit-auth.js';
import renewals from './lib/expected-renewals.js';
export const config = { schedule: '*/10 * * * *' };
const checks = new Map([
 ["Registro cicli incompleto o duplicato.",'ciclo_1'],
 ["Identificativo o data del ciclo mancanti o duplicati.",'ciclo_2'],
 ["Riferimento al ciclo mancante nella proposta. Verifica il pacchetto di origine prima di rinnovare.",'ciclo_3'],
 ["Data o identificativo del rinnovo incompatibili con il ciclo aperto.",'ciclo_4'],
 ["Più rinnovi aperti sul ciclo corrente.",'ciclo_5'],
 ["Completa la decorrenza e i giorni della proposta",'proposta_6'],
 ["Scegli giorni distinti",'proposta_7'],
 ["Orario, PT o durata non validi",'proposta_8'],
 ["Numero lezioni o importo non valido",'proposta_9'],
 ["La proposta condivisa richiede lo stesso numero di lezioni; i residui precedenti restano separati",'proposta_10'],
 ["Non sono disponibili abbastanza date nel periodo della proposta",'proposta_11'],
 ['Registro cicli illeggibile.','registro_illeggibile'],
 ['Il secondo profilo è inattivo, separato o su un ciclo diverso. Verifica il legame corrente.','partecipanti'],
 ['Il rinnovo del ciclo attuale ha un pacchetto o partecipanti diversi. Verifica il legame prima di procedere.','pacchetto'],
 ['Riferimento al ciclo mancante o discordante. Verifica il pacchetto di origine prima di rinnovare.','ciclo'],
 ['Serve un solo ciclo aperto. Verifica le chiusure.','ciclo']
]);
const scheduleChecks=[
 "Quadro pacchetto → Orari abituali: data non valida",
 "Quadro pacchetto → Orari abituali: orari mancanti",
 "Quadro pacchetto → Orari abituali: durata da verificare",
 "Quadro pacchetto → Orari abituali: registro pacchetto assente o ambiguo",
 "Quadro pacchetto → Orari abituali: pacchetto non univoco",
 "Quadro pacchetto → Orari abituali: proposta precedente da verificare",
 "Quadro pacchetto → Orari abituali: orari di un altro pacchetto",
 "Quadro pacchetto → Orari abituali: orari o durata discordanti",
 "Quadro pacchetto → Orari abituali: partecipanti non validi",
 "Quadro pacchetto → Orari abituali: coppia incompleta",
 "Quadro pacchetto → Orari abituali: numero lezioni da verificare",
 "Quadro pacchetto → Orari abituali: orari assenti o ambigui",
 "Quadro pacchetto → Orari abituali: ciclo ambiguo",
 "Quadro pacchetto → Orari abituali: PT mancante o discordante",
 "Quadro pacchetto → Orari abituali: decorrenza ambigua",
 "Quadro pacchetto → Orari abituali: nessuna decorrenza esplicita valida",
 "Quadro pacchetto → Orari abituali: orari della coppia discordanti",
 "Quadro pacchetto → Orari abituali: periodo troppo lungo",
 "Quadro pacchetto → Orari abituali: orari della coppia discordanti nel periodo",
 "Quadro pacchetto → Orari abituali: proposta incompleta",
 "Quadro pacchetto → Orari abituali: ciclo o partecipanti discordanti",
 "Quadro pacchetto → Orari abituali: seleziona almeno una fascia valida",
 "Quadro pacchetto → Orari abituali: periodi obsoleti",
 "Quadro pacchetto → Orari abituali: proposta incompatibile",
 "Quadro pacchetto → Orari abituali: date presenti incompatibili"
];
scheduleChecks.forEach((s,i)=>checks.set(s,'orari_'+(i+1)));
function valid(p){
 if(!p||typeof p.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(p.date))return false;
 const d=new Date(p.date);
 return Number.isFinite(+d)&&d.toISOString().slice(0,10)===p.date&&
 typeof p.start_time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.start_time)&&
 Number.isInteger(p.duration_min)&&p.duration_min>=15&&p.duration_min<=240&&p.duration_min%15===0;
}
export async function inspect(run){
 let results;
 try{({results}=await run());if(!Array.isArray(results))throw Error()}
 catch{throw Error('RINNOVI_LETTURA')}
 let covered=0, previews=0, review=0, failures=0;
 const reasons={};
 for(const r of results){
   if(r&&!Object.hasOwn(r,'error')&&Array.isArray(r.preview)&&r.preview.length&&Array.from(r.preview).every(valid)){previews++;continue}
   if(r?.id && !Object.hasOwn(r,'preview') && !Object.hasOwn(r,'error')){
    if(r.reservation==='covered'){covered++;continue}
    if(['review','conflict'].includes(r.reservation)){
     const reason=r.reservation==='review'?'verifica_riserve':'conflitto_riserve'
     reasons[reason]=(reasons[reason]||0)+1;review++;continue
    }
   }
   const known=checks.get(r?.error);
   const code=known||(!r?.error?'formato':Array.isArray(r.clients)?'guasto_ciclo':r.id?'guasto_validazione':'guasto_anteprima');
   reasons[code]=(reasons[code]||0)+1;
   if(!known||known==='registro_illeggibile'||known==='ciclo_1'||known==='ciclo_2'||Object.hasOwn(r,'preview'))failures++;
   else review++;
 }
 const summary={previews,covered,review,failures,reasons};
 const blocked=results.length>0&&previews===0&&covered===0;
 if(review||failures)console.warn('RINNOVI_DIAGNOSI',{...summary,blocked});
 if(failures||blocked)throw Error(blocked?'RINNOVI_ZERO_UTILI':'RINNOVI_GUASTO');
 return Response.json(summary,{status:review?207:200});
}
// Disabled in this release. Activation requires a reviewed database migration.
const reserveRelease = process.env.I011_SCHEMA_APPROVED === 'rpc-20261226-v1';
export default async () => {
 if (reserveRelease && process.env.I011_RESERVE_NEXT === '1') {
  const {default: runReserve} = await import('./lib/i011-reserve.mjs');
  return runReserve();
 }
 return inspect(()=>renewals.createService({db:auth.db}).run());
};

