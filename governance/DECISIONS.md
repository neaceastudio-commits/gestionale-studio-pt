# Decisioni

| ID | Decisione | Motivo / stato |
|---|---|---|
| ADR-001 | Preservare documenti precedenti; aggiungere indice centrale | Evitare duplicazione e perdita del contesto |
| ADR-002 | Report riservato separato da repository pubblico | Inventario sicurezza e costi non devono diventare pubblici |
| ADR-003 | Preparazione locale, nessun deploy o permesso nuovo | Continuità operativa e mandato attuale |
| ADR-004 | Test sintetici selezionati e credenziali assenti | Evitare effetti esterni; dichiarare copertura parziale |
| ADR-005 | SHA-256 con hash atteso separato; firme/attestazioni future | Integrità distinta da provenienza e sicurezza |
| ADR-006 | Workflow manuale prima di enforcement | Misurare regressioni e falsi positivi prima di bloccare rilasci |
| ADR-007 | RTO/RPO sono obiettivi da misurare | Backup e restore completo non dimostrati |
| ADR-008 | Dashboard statica privata iniziale, backend Direzione proposto | Nessun nuovo hosting o database nel censimento |

| ADR-009 | Accessi legacy via backend e versioni attese | Preservare dati e rilevare conflitti; regola referente confermata dai sorgenti |
| ADR-010 | Capability consensi con durata e scopo limitati | Nessuna associazione fidata dalla query browser; niente sovrascrittura |
| ADR-011 | Claim notifica persistente, ambiguità da revisionare | Evitare duplicazione automatica dopo timeout, senza promettere consegna esattamente una volta |
| ADR-012 | PostgreSQL test fissato nel repository | Riproducibilità senza dipendere dalla sessione o da un percorso privato locale |

## 004 — collaudi senza infrastrutture aggiuntive
Usare un laboratorio loopback con dati sintetici per chiudere la lacuna browser
senza aprire branch Supabase o preview collegati alla produzione. Simulare solo
login provider/notifiche e adattatore PostgREST; mantenere gateway e RPC reali.
Dimostrare separatamente il recupero del database sintetico intero, con chiave
effimera: non equipararlo al disaster recovery Supabase. Tenere il requisito
di configurazione GAS esplicito, anziché consentire fallback in codice.

### Riconciliazione 004
La produzione osservata è avanzata a f909932b1e0a41d2161edeff649df3eb34814ee5
fuori da questo mandato. Preservare il candidato 004 e creare 004-reconciled
con entrambi i genitori e test ripetuti. Nessuna promozione o migrazione live.
