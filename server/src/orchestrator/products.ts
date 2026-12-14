// Reviewed product facts only. No proposal amounts, client files, private contact data or credentials.
export const edition = '2026-12-14.1';
const base = 'https://www.ecowastemanagement.it/';
const references: Record<string, [string, string?]> = {
  E: ['EWM · Soluzioni', 'soluzioni/'],
  P: ['EWM · Utenze e porta a porta', 'soluzioni/utenze-pap/'],
  U: ['EWM · Utenze e contenitori', 'soluzioni/utenze-pap/gestione-utenze/'],
  C: ['EWM · Centro comunale di raccolta', 'soluzioni/ccr/'],
  A: ['EWM · App cittadini e operatori', 'soluzioni/app-cittadino/'],
  T: ['EWM · Qualità ARERA e TQRIF', 'soluzioni/software-tqrif-arera/'],
  I: ['EWM · Contact Center AI', 'soluzioni/contact-center-ai/'],
  Q: ['EWM · Certificazioni', 'certificazioni/'],
  G: ['Funzionalità piattaforma EWM per gara · presentazione interna'],
  F: ['Checklist produzione FIR · integrazione RENTRI'],
  M: ['Piattaforma nuova · modulo MUD'],
  H: ['Hotel Rifiuti Zero · tracciato pesate e lettura SFTP'],
  S: ['Ecoisola aeroportuale · flusso dimostrativo'],
  D: ['Mappa funzionale della piattaforma EWM'],
};
// id | topic | product | matching vocabulary | proven capability | discovery | demo | boundary | reference
const material = `
EWM|Direzione|Piattaforma EWM|eco waste management,igiene urbana,soluzioni,prodotti,gestore,servizi ambientali|Collega dati di territorio, squadre, mezzi e centri ai servizi al cittadino e alla rendicontazione per Comune e gestore.|Quali servizi gestite e quali dati dovete consegnare al Comune?|Seguire un ordine fino al cruscotto e al report.|Proposta modulare. Delimitare sedi, utenze, ruoli e sistemi esistenti prima dell’offerta.|E
KPI|Direzione|Cruscotto operativo|dashboard,cruscotto,kpi,raccolta differenziata,mappa operativa|Mostra andamento delle raccolte, differenziata e mappa di zone, mezzi e contenitori.|Che cosa controllate a inizio turno e a fine mese?|Filtrare periodo e zona, poi verificare una variazione sulle raccolte.|Attendibilità e aggiornamento dipendono dai flussi acquisiti.|G
DEC|Direzione|Rendicontazione al DEC|dec,direttore esecuzione,controllo appalto,rendicontazione,report mensile|Cruscotto mensile ed esportazione CSV del servizio e del dettaglio raccolte per chi verifica l’esecuzione.|Quali prove richiede il capitolato per ciascun servizio?|Confrontare consuntivo del mese e righe di raccolta esportate.|Verificare il tracciato richiesto e le regole contrattuali per le penali.|G
ACCESSI|Direzione|Aree di lavoro e autorizzazioni|ruoli,permessi,workspace,multi comune,multicomune,accessi utenti|Configura utenti, ruoli e autorizzazioni per distinguere organizzazioni e responsabilità.|Quali dati deve consultare ogni Comune rispetto al gestore?|Confrontare due profili e le rispettive viste.|Provare la matrice di accesso richiesta prima di attestare la segregazione.|D
AUDIT|Direzione|Attività e automazioni|audit,registro attivita,log,automazioni,storico modifiche|Consente di consultare operazioni tracciate e gestire le automazioni disponibili.|Quali eventi, tempi di conservazione e controlli servono?|Cercare un evento tracciato e mostrarne il contesto.|Non assicurare copertura universale, immutabilità o conservazione illimitata.|G
UTENZE|Territorio|Anagrafiche utenze|utenze,anagrafiche,domestiche,non domestiche,cessazioni,attivazioni,immobili|Organizza utenze domestiche e attività, indirizzi, dotazioni e variazioni.|Qual è la fonte anagrafica e come ricevete le variazioni?|Dalla scheda utenza alle dotazioni e allo storico svuotamenti.|Concordare chiavi di abbinamento, qualità e frequenza dei dati.|U
PAP|Territorio|Porta a porta|pap,p a p,porta a porta,mancato ritiro,svuotamenti,raccolta domiciliare|Collega giri, utenze e svuotamenti. Il registro consente di verificare le raccolte da abbinare e le anomalie.|Come dimostrate un passaggio contestato?|Dal giro al contenitore e alla segnalazione con foto disponibile.|Una mancata lettura richiede verifica sul campo.|P
RFID|Territorio|Cintura RFID e mastelli|rfid,cintura,tag,transponder,mastelli,mastello,lettore indossabile|Il dispositivo indossato legge il tag sul mastello con riscontro per l’operatore. L’evento alimenta lo storico associato.|Quali tag e lettori sono installati e con quali frequenze?|Associare mastello e utenza, leggere il tag e ritrovare lo svuotamento.|Provare distanze e compatibilità. Una lettura identifica un evento, non il peso.|U
SMART|Territorio|Cassonetti ed ecoisole|ecoisola,ecoisole,eco isole,smart bin,cassonetti,condominiali,cestini,riempimento|Punti condivisi e pubblici su mappa. Con dispositivi integrati si possono rilevare accessi, pesi, livelli e allarmi.|Che cosa invia il controller e come identifica chi conferisce?|Mostrare un accesso associato al punto e un allarme di riempimento.|I sensori, il controllo apertura e il peso individuale dipendono dalla dotazione.|U
BUSTE|Territorio|Buste identificate|buste,sacchi,sacchetti,busta qr,busta rfid|Le buste QR consentono controlli tramite scansione. Quelle RFID possono registrare il conferimento o abilitare l’apertura.|Dove avviene la lettura e come distribuite le buste?|Seguire il codice consegnato fino alla lettura.|Validare materiali, lettore e meccanismo di apertura.|U
WORM|Territorio|WormApp e postazioni itineranti|wormapp,itinerante,itineranti,ecopunto mobile,fermate,ecocentro mobile|Pianifica fermate, date e orari. Registra conferimenti per utenza e controlla i duplicati nella stessa fermata e giornata.|Quali fermate, orari e frazioni sono previsti?|Aprire una fermata e provare una seconda registrazione.|Verificare regole per altre fermate e giornate, connessione e dispositivi.|U
TARIP|Territorio|Dati per tariffazione puntuale|tarip,tariffa puntuale,tariffazione puntuale,tari,tariffazione corrispettiva,tarif,tariffa corrispettiva|Unisce dotazioni, svuotamenti e conferimenti CCR per ricostruire il servizio per utenza e alimentare il gestionale tributario.|Il regolamento considera volume, numero di svuotamenti o peso?|Ricostruire un mese di una singola utenza e controllare l’export.|Distinguere dati misurati da calcolo tariffario. Verificare regolamento e tracciato.|U
TRIBUTI|Territorio|Servizi tributari da configurare|tributi,tributario,bollettazione,avvisi di pagamento,incassi,solleciti,bollette,calcolo tariffa|L’offerta pubblica descrive superfici, nucleo, quote, riduzioni, avvisi e incassi.|Chi calcola gli importi e quale sistema emette gli avvisi oggi?|Disegnare il passaggio da evento a posizione economica con l’ufficio tributi.|Confermare disponibilità del modulo, versione e integrazioni prima di proporre emissione o riscossione.|U
ZONE|Operazioni|Zone, percorsi e copertura|percorsi,zone,gis,civici,ottimizzazione,cartografia,territorio|Associa strade, civici, dotazioni e squadre alle zone. Permette di confrontare percorsi e copertura.|Quali vincoli hanno mezzi, turni e viabilità?|Passare dalla mappa a un giro e confrontarlo con la copertura.|Validare basi cartografiche. Nessuna percentuale di risparmio garantita.|P
ODS|Operazioni|Ordini di servizio e giri|ods,ordini di servizio,ordine di servizio,giri,ricorrenze,parchi,turni,programmazione|Pianifica attività ordinarie, straordinarie e ricorrenti per zona, turno e squadra fino al resoconto.|Come gestite assenze e variazioni durante il turno?|Creare una ricorrenza, assegnare un ordine e verificare la chiusura.|Concordare ricorrenze, sostituzioni e criteri di consuntivazione.|G
SQUADRE|Operazioni|Personale, squadre e scadenze|personale,presenze,dpi,patenti,squadre,assenze,qualifiche,formazione personale|Gestisce composizione e sostituzioni, presenze, assenze e scadenze di patenti, corsi e DPI.|Quali abilitazioni e sostituzioni controllate prima dell’uscita?|Mostrare il calendario, una scadenza e una sostituzione giornaliera.|Verificare interfacce con presenze e paghe, accessi e dati trattati.|G
FLOTTA|Operazioni|Flotta, GPS e telemetria|flotta,gps,blackbox,black box,telemetria,localizzazione,mezzi,veicoli|Visualizza stato, posizione, storico dei percorsi e parametri disponibili dai dispositivi di bordo.|Quali apparati e segnali sono già disponibili sui mezzi?|Seguire un mezzo dalla mappa alla cronologia del turno.|Confermare frequenza, connettività, segnali, accessi e vincoli di localizzazione.|P
COSTI|Operazioni|Costi e manutenzione mezzi|manutenzione,tagliandi,pneumatici,costi flotta,centro di costo,ore motore,assicurazioni|Programma interventi e scadenze per data, chilometri o ore e confronta utilizzi e costi per mezzo e periodo.|Quali costi sono misurati e quali derivano da tariffe?|Aprire una scheda mezzo, una scadenza e il relativo centro di costo.|Separare costi effettivi da valori calcolati dalle tariffe impostate.|P
SPAZZ|Operazioni|Spazzamento stradale|spazzamento,spazzatrice,spazzole,metri spazzati,pulizia strade|Confronta programma, GPS e segnali dell’attrezzatura per verificare il lavoro lungo le strade.|Avete il segnale di spazzole attive o solo la posizione?|Distinguere transito e lavorazione lungo un tratto programmato.|La sola traccia GPS non dimostra lo spazzamento effettivo.|P
CCR|Centri|Centro comunale di raccolta|ccr,ecocentro,centro comunale di raccolta,centri di raccolta,centro di raccolta,isola ecologica,tessera sanitaria|Identifica utenze e imprese tramite anagrafica, tessera sanitaria, RFID o QR. Registra più frazioni e produce ricevute.|Chi può accedere e quali frazioni e limiti valgono per ciascuna utenza?|Registrare due frazioni e recuperare la ricevuta numerata.|Confermare regole d’accesso, lettori e autorizzazioni del centro.|C
PESE|Centri|Bilance e pese a ponte|peso,pesi,pese,pesa a ponte,bilancia,bilance,pesatura,pesature,doppia pesata,tara|Integra la postazione con strumenti di pesatura e collega pesi, frazioni e operazioni.|Marca, modello, interfaccia e tracciato della pesa? Singola o doppia pesata?|Acquisire un peso campione e verificarlo sulla ricevuta.|Richiedere un campione tecnico e prova sul dispositivo. Verificare unità, tara e requisiti metrologici.|C
MASSA|Centri|Giacenze e bilancio di massa|giacenze,giacenza,bilancio di massa,eer,cer,scostamenti,uscite|Confronta entrate, uscite e giacenze per frazione e codice EER con soglie e segnalazione di anomalie.|Come rilevate il peso in uscita e quello a destino?|Ricostruire una frazione e spiegare lo scostamento in kg e percentuale.|Verificare giacenza iniziale, tolleranze e rettifiche prima di interpretare gli scarti.|C
RIUSO|Centri|Centro del riuso|riuso,riutilizzo,beni riutilizzabili|Registra e rende consultabili i conferimenti al centro del riuso.|Quali beni accettate e quali passaggi documentate?|Cercare e consultare una registrazione di conferimento.|Verificare a parte inventario, prenotazioni e riassegnazione dei beni.|G
PREMI|Centri|Punti e premialità|premialita,ecopunti,premi,punti maturati,incentivi,riduzioni tariffarie|Collega frazioni e quantità ai punti, ai saldi e ai benefici consultabili dal cittadino.|Quali regole, soglie, scadenze e soggetti approvano le riduzioni?|Seguire un conferimento fino allo storico punti dell’app.|Confermare regolamento, configurazione e integrazione tributaria.|C
FIR|Tracciabilità|FIR digitale e RENTRI|fir,xfir,x fir,rentri,formulari,formulario,vidimazione|Gestisce il flusso del formulario, soggetti, rifiuto, trasporto, stati, firme e peso a destino. Esiste integrazione in ambiente dimostrativo.|Chi opera come produttore, trasportatore e destinatario? Quali credenziali sono abilitate?|Mostrare un esempio in DEMO e seguire gli stati fino alla ricezione.|L’emissione reale richiede abilitazioni, certificati e collaudo di produzione. Non promettere firma automatica.|F
REG|Tracciabilità|Registro di carico e scarico|registro carico,carico e scarico,carico scarico,registri,registro cronologico|Consultazione delle registrazioni, dettaglio e stampa del registro.|Quali unità locali, movimenti e soggetti sono coinvolti?|Riscontrare una registrazione con il relativo movimento.|Verificare trasmissione, rettifiche e conservazione richieste nella specifica configurazione.|G
MUD|Tracciabilità|Preparazione MUD|mud,dichiarazione ambientale,scheda ru,dichiaranti|Gestisce dichiaranti, bozze, dichiarazioni e registrazione del protocollo dopo l’invio esterno.|Quali schede e registri alimentano la dichiarazione?|Aprire una bozza e mostrare dove registrare il protocollo.|Firma e invio avvengono sul portale esterno. Il calcolo automatico RU non è confermato disponibile.|M
TQRIF|Qualità|ARERA e TQRIF|arera,tqrif,etc,srr,qualita contrattuale,standard di qualita,reclami,disservizi|Riunisce richieste, reclami e interventi, misura tempi rispetto agli standard e prepara indicatori e report per l’ente competente.|Quale schema applicate e quali gestori alimentano ciascun indicatore?|Seguire una richiesta dalla presa in carico al tempo di chiusura e al KPI.|Verificare schema, responsabilità e completezza dei dati. Nessuna garanzia automatica di conformità.|T
TICKET|Qualità|Segnalazioni e ritiri|ticket,segnalazioni,segnalazione,ingombranti,ritiro su chiamata,prenotazione ritiri,ritiri|La richiesta ha uno stato e una scadenza e può diventare ordine per la squadra.|Chi valida il ritiro e come comunicate l’esito?|Trasformare una richiesta in intervento, assegnarlo e mostrarne la chiusura.|Concordare disponibilità, tipi di ritiro e regole di escalation.|P
APP|Qualità|App cittadino|app cittadino,app cittadini,cittadini,calendario raccolta,differenziata dove,notifiche,promemoria,guida alla differenziata|Offre calendario, promemoria, guida, mappe, notizie, segnalazioni e storico dei conferimenti disponibili.|Come cambiano calendario e istruzioni per zona e utenza?|Mostrare un promemoria, il punto vicino e una segnalazione.|Confermare contenuti, autenticazione, personalizzazione e canali attivati.|A
OPER|Operazioni|App operatore|app operatore,app operatori,operatori sul campo,smartphone,palmare,dispositivi mobili|L’operatore vede turno, squadra, mezzo e incarichi, registra attività e anomalie sul territorio.|Quali telefoni usate e in quali aree manca la rete?|Aprire un ordine, registrare un’anomalia e verificarla in ufficio.|Compatibilità mobile e operatività offline da provare nel contesto richiesto.|A
AI|Qualità|Contact Center AI|contact center,contact center ai,call center,whatsapp,ai router,chatbot,centralino,telefono,messaggistica,intelligenza artificiale|Telefono e messaggistica per informazioni, ticket, prenotazione ritiri e passaggio a un operatore secondo le regole del gestore.|Quali motivi generano più chiamate e quando deve subentrare una persona?|Simulare una richiesta di ritiro e una deroga da passare all’operatore.|Validare policy, numeri, canali, volumi e presidio umano. Il prodotto per clienti non abilita WhatsApp degli agenti commerciali.|I
API|Servizi|Integrazioni e dati|api,webhook,integrazione,integrazioni,interoperabilita,sftp,ftp,csv,excel,importazione,migrazione|Sono previste API, webhook, importazioni CSV via FTP o SFTP ed export Excel, anche per dati territoriali e tributari.|Quali sistemi scambiano quali campi, con che frequenza e in che direzione?|Provare un file anonimizzato e riconciliare identificativi ed errori.|Verificare specifiche, autenticazione, diritti di accesso e disponibilità del connettore.|E
AVVIO|Servizi|Avviamento, formazione e assistenza|formazione,onboarding,avviamento,assistenza,assistenza tecnica,supporto,sla,ota,installazione|Configurazione iniziale, istanza CCR, guide per il personale e supporto tecnico con aggiornamenti OTA per dispositivi compatibili.|Quante sedi, postazioni e persone vanno formate e in quali turni?|Proporre configurazione pilota, prova guidata, verifica e affiancamento.|Concordare tempi, modalità, SLA, orari e costi con la direzione.|E
CUSTOM|Servizi|Software e hardware su misura|personalizzazione,su misura,hardware,sviluppo,progetto speciale,periferiche|EWM progetta soluzioni software e hardware personalizzate per enti, gestori e privati.|Quale passaggio resta manuale e quali interfacce sono documentate?|Proporre una verifica di fattibilità con casi di prova e criteri di accettazione.|È un progetto da valutare. Non presentarlo come funzione standard o già consegnata.|E
ISO|Servizi|Qualità e sicurezza aziendale|iso,9001,27001,certificazioni,certificati,gdpr,privacy,sicurezza informazioni|Il sito EWM indica UNI EN ISO 9001:2015 e UNI EN ISO/IEC 27001:2022 per i sistemi di gestione.|Quali attestazioni, perimetri e date richiede la gara?|Rinviare alla pagina certificazioni e chiedere la verifica degli allegati ufficiali.|Validità, scopo ed eventuali ulteriori requisiti vanno verificati. Non attestare conformità GDPR del cliente.|Q
HOTEL|Verticali|Hotel Rifiuti Zero|hotel,albergo,alberghi,ospitalita,struttura ricettiva,hotel rifiuti zero,hrz|Progetto per registrare pesate per reparto, operatore e frazione, con lordo, tara, netto e controlli CSV.|Quante pese e reparti avete e come distinguete le tare?|Mostrare una pesata e riconciliare il netto per reparto nel registro.|Verificare firmware, unità di misura e trasferimento dei file. Nessuna certificazione di rifiuti zero implicita.|H
SAC|Verticali|Ecoisola per siti complessi|aeroporto,aeroportuale,reparti,ecoisola aziendale,siti complessi|Scenario dimostrativo con conferimenti per reparto e codice EER, doppia pesata mezzi, giacenze e uscite.|Quali reparti conferiscono e chi controlla le uscite?|Seguire una frazione dalla pesata di reparto al peso a destino.|È una dimostrazione. Non dichiarare una fornitura, un cliente acquisito o un appalto vinto.|S
`;
// Coaching examples, not customer evidence or commitments.
const conversations: Record<string, [string, string]> = {
  Direzione: [
    'Abbiamo già i report del gestore.',
    'Chiedere quale dato è difficile verificare. Ricostruire insieme una riga di report fino all’evento sul campo.',
  ],
  Territorio: [
    'Abbiamo già un gestionale tributi.',
    'Partire da come arrivano oggi gli svuotamenti all’ufficio tributi. Proporre la riconciliazione di un campione anonimo prima di discutere sostituzioni.',
  ],
  Operazioni: [
    'Una nuova app rallenterà le squadre.',
    'Osservare un turno e provare un solo ordine con un caposquadra. Confrontare passaggi, tempi e anomalie prima e dopo.',
  ],
  Centri: [
    'La nostra pesa funziona già.',
    'Chiedere modello e un file di esempio. Proporre una prova di acquisizione e riconciliazione senza presupporre di cambiare hardware.',
  ],
  Tracciabilità: [
    'Vogliamo eliminare ogni operazione manuale.',
    'Separare acquisizione, controllo, firma e invio. Far confermare chi è abilitato ed eseguire una prova dimostrativa prima di fissare il perimetro.',
  ],
  Qualità: [
    'Riceviamo già le richieste su più canali.',
    'Prendere un reclamo anonimo e verificare se si risale a presa in carico, responsabile, esito e tempi. Mostrare il passaggio a un operatore.',
  ],
  Servizi: [
    'Quanto costa e quanto tempo serve?',
    'Raccogliere numero di sedi, dispositivi, utenti, interfacce e livelli di servizio. Trasmettere il perimetro alla direzione per la quotazione.',
  ],
  Verticali: [
    'È già pronto per tutte le sedi?',
    'Identificare una sede pilota e una frazione. Confrontare il dato della bilancia con il registro e censire le differenze tra sedi prima di estendere il progetto.',
  ],
};
const needs: Record<string, string[]> = {
  PAP: [
    'non hanno ritirato',
    'mancata raccolta',
    'passaggio contestato',
    'mancati ritiri',
    'non sono passati',
  ],
  RFID: ['identificare i mastelli', 'lettura dei tag', 'bidoni taggati', 'tracciare gli svuotamenti'],
  TARIP: [
    'tarip',
    'taripuntuale',
    'tariffa a consumo',
    'pagare in base',
    'chi produce meno',
    'quanto conferisce',
    'misurazione puntuale',
  ],
  SPAZZ: ['pulizia delle strade', 'strade pulite', 'metri lineari', 'spazzatrici', 'spazzare'],
  AI: [
    'centralino intasato',
    'troppe chiamate',
    'telefonate',
    'risponditore',
    'numero verde',
    'attese al telefono',
  ],
  APP: ['quando passa', 'dove lo butto', 'dove si butta', 'calendari', 'avvisi ai cittadini'],
  TQRIF: [
    'tempi di risposta',
    'qualità del servizio',
    'reclamo',
    'standard contrattuali',
    'tempi di evasione',
  ],
  CCR: [
    'centri comunali di raccolta',
    'ecocentri',
    'isole ecologiche',
    'centro di conferimento',
    'accesso al centro',
  ],
  MASSA: [
    'i conti non tornano',
    'pesi in entrata e in uscita',
    'peso in uscita',
    'scarti di peso',
    'differenze di peso',
  ],
  COSTI: ['quanto costa ogni mezzo', 'costo per mezzo', 'scadenze dei mezzi', 'costo chilometrico'],
  API: [
    'abbiamo già un gestionale',
    'scambio dati',
    'esportare',
    'sincronizzazione',
    'collegare il gestionale',
  ],
  TICKET: ['prenotare il ritiro', 'ritiro ingombranti', 'rifiuti abbandonati', 'segnalare un disservizio'],
  ODS: ['assegnare i lavori', 'ordini giornalieri', 'pianificare i giri', 'servizi ricorrenti'],
  FIR: ['formulario digitale', 'formulari digitali', 'x fir', 'r e n t r i'],
  SQUADRE: ['cambio turno', 'sostituzioni', 'ferie', 'malattie', 'scadenze corsi'],
  DEC: [
    'direttore dell esecuzione',
    'verifica del contratto',
    'controllare il gestore',
    'consuntivo mensile',
  ],
};
export const products = material
  .trim()
  .split('\n')
  .map((line) => {
    const [id, area, name, keywords, capability, question, demo, limit, key] = line.split('|');
    const [source, path] = references[key];
    return {
      id,
      area,
      name,
      keywords: [...new Set([...keywords.split(','), ...(needs[id] ?? [])])],
      objection: conversations[area][0],
      response: conversations[area][1],
      capability,
      question,
      demo,
      limit,
      source,
      url: path ? base + path : undefined,
    };
  });
const normalize = (text: string) =>
  ' ' +
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() +
  ' ';
export function selectProducts(text: string, count = 3) {
  const query = normalize(text);
  return products
    .map((product) => {
      const keys = [
        ...new Set(
          [
            product.name,
            ...(product.id.length > 2 && product.id !== 'EWM' ? [product.id] : []),
            ...product.keywords,
          ].map(normalize),
        ),
      ];
      const hits = keys.filter((k) => query.includes(k));
      const score = hits.reduce((sum, k) => sum + Math.min(16, k.length), 0);
      // A generic buyer description should never displace a specific need.
      return {
        product,
        score: product.id === 'EWM' && !query.includes(normalize(product.name)) ? Math.min(1, score) : score,
      };
    })
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.product);
}
const guidance = [
  'Scegli una priorità e un criterio di avanzamento.',
  'Cerca una prova del bisogno. Proponi una domanda se manca.',
  'Distingui copertura documentata, configurazione e verifica tecnica. Descrivi una prova.',
  'Proponi un prossimo passo e una domanda da fare al cliente.',
  'Segnala come RIVEDERE ogni promessa priva di riscontro nelle schede o nell’offerta autorizzata.',
];
export function lesson(text: string, role: number, chat = false) {
  const relevant = selectProducts(text);
  const chosen = relevant.length ? relevant : [products[0]];
  const overview =
    !relevant.length || /catalogo|quali prodotti|quali servizi|cosa offre|cosa fa ewm/i.test(text)
      ? ' Ambiti EWM · ' + products.map((p) => p.name).join(', ') + '. '
      : '';
  const cards = chosen
    .map(
      (p) =>
        p.id +
        ' · ' +
        p.name +
        '. ' +
        p.capability +
        ' Vincolo da rispettare · ' +
        p.limit +
        ' ' +
        (role === 2 || role === 0 ? p.demo : role === 4 ? '' : p.question),
    )
    .join('\n');
  return (
    '\nCatalogo EWM ' +
    edition +
    '. ' +
    overview +
    guidance[role] +
    (relevant.length && (role === 0 || role === 3 || chat)
      ? ' Esempio di obiezione ipotetica · ' +
        chosen[0].objection +
        ' ' +
        chosen[0].response +
        ' Non attribuirla al cliente. '
      : '') +
    ' Le schede descrivono EWM, mai il bisogno del cliente. Se manca una funzione chiedi verifica. Nessun prezzo, sconto, termine, garanzia di conformità o referenza senza conferma. Non inventare capacità. ' +
    (chat ? 'Rispondi alla domanda senza simulare un incarico. ' : '') +
    '\n' +
    cards
  );
}
export function risk(text: string) {
  const s = normalize(text);
  return (
    /\b(conformita (garantita|automatica|totale)|compatibile con (tutte|tutti|qualsiasi)|garantiamo (la conformita|il rispetto)|firma automatica|zero errori|certificato gdpr|invio automatico (del )?mud)\b/.test(
      s,
    ) ||
    /\b(inviamo|invia automaticamente|firmiamo|firma e invia|emissione automatica)\b.{0,45}\b(mud|xfir|fir)\b/.test(
      s,
    ) ||
    /\b(sconto|ribasso|risparmio garantito)\b.{0,28}\d+/.test(s) ||
    /\bmud\b.{0,65}\b(inviamo|invia automaticamente|firmiamo|invio diretto)\b/.test(s) ||
    /\d[\d.,]*\s*(?:€|euro\b)|€\s*\d/i.test(text)
  );
}
export function catalogueNote(query: string) {
  const chosen = selectProducts(query);
  return (
    '\n\nSchede EWM consultate · ' +
    edition +
    ' · ' +
    (chosen.length ? chosen : [products[0]]).map((x) => x.id).join(', ')
  );
}
export function cautious(text: string, query: string) {
  if (!risk(text)) return text;
  const p = selectProducts(query)[0];
  return (
    'Serve una verifica della direzione prima di confermare condizioni o garanzie. ' +
    (p
      ? p.capability + ' ' + p.limit + ' ' + p.question
      : 'Richiedere specifiche tecniche e perimetro di fornitura.')
  );
}
