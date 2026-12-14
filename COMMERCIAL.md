# Istanza commerciale EWM

Crea una risorsa Compose separata su ewm-server-02 dal ramo commerciale.
Configura database e volumi dedicati. Usa segreti distinti per
`POSTGRES_PASSWORD`, `ADMIN_PASSWORD`, `SESSION_SECRET` ed `EXTERNAL_API_KEY`.
Per l'istanza pilota imposta `SEED_DEFAULT_MISSION=false`, `START_PAUSED=true`,
`OLLAMA_MEM_LIMIT=14g`, `DEFAULT_MODEL=qwen2.5:7b`. Scarica lo stesso modello
nel container Ollama. Collega l'URL HTTPS della risorsa e la sua
`EXTERNAL_API_KEY` in **Server & Sezioni** nel pannello centrale.
Pubblica solo il servizio HTTP dell'app tramite proxy. Postgres e Ollama
rimangono sulla rete Docker privata.

## Eco CRM

La ricerca usa `ECO_CRM_READ_DATABASE_URL` con TLS e un login dedicato
che può leggere la vista qui sotto. Il login deve avere solo la visibilità
approvata per i contatti, senza appartenenza a ruoli privilegiati e senza
accesso alla tabella di origine. Imposta la password del login tramite il
gestore del database. Su ewm-server-02 la variabile URL resta vuota. La cartella
privata /home/ewmadmin/.ewm-commercial viene montata in sola lettura in
/run/ewm-crm. Contiene pool.json con host, user e database, read-password
con la password e root.crt con la CA Supabase. Non includere questi file nel repository.
Il primo controllo riuscito con EWM_START_DISCOVERY=true attiva la ricerca autonoma
una sola volta. Le scelte successive dal pannello persistono ai riavvii.

Da applicare e verificare sul database Eco CRM con il suo amministratore:

```sql
BEGIN;
CREATE ROLE ewm_commercial_reader NOLOGIN;
CREATE SCHEMA ewm_commercial;
REVOKE ALL ON SCHEMA ewm_commercial FROM PUBLIC;

CREATE VIEW ewm_commercial.contacts AS
SELECT c.id, c.data->>'type' AS kind, c.title,
       COALESCE(c.data->>'email', '') AS email,
       COALESCE(company.title, '') AS company, c.status
FROM public.eco_records c
LEFT JOIN public.eco_records company
  ON company.id = c.company_id AND company.kind = 'contact'
WHERE c.kind = 'contact';

REVOKE ALL ON ewm_commercial.contacts FROM PUBLIC;
GRANT USAGE ON SCHEMA ewm_commercial TO ewm_commercial_reader;
GRANT SELECT ON ewm_commercial.contacts TO ewm_commercial_reader;
COMMIT;
```

Assegna il ruolo a un login privo di altri ruoli. Verifica con quel login
la lettura della vista e la negazione di letture della tabella di origine
e di scritture. La rotta dell'app cerca su titolo, email e azienda e
limita i risultati a 20.

## Ricerca, importazione e analisi

`BRAVE_SEARCH_API_KEY` abilita la ricerca pubblica. Il servizio riceve
la query immessa nella scheda Ricerca, mai il file o i risultati CRM.
Senza chiave, la ricerca per ragione sociale usa il registro GLEIF
e mostra solo le aziende italiane con codice LEI.
L'anteprima Excel/CSV elabora il file nel browser. Su richiesta l'analisi
invia all'Ollama locale i risultati scelti o le righe in anteprima.
Il pilota genera proposte. Non contiene operazioni di modifica CRM,
o invio messaggi.

## Coda commerciale

Il nodo dedicato con `SEED_DEFAULT_MISSION=false` espone la coda nella pagina
Commerciale. Il comando di avvio e pausa riguarda l'intero Orchestrator del nodo.
Con la ricerca autonoma disattivata il ciclo elabora le pratiche inserite. Aggiungere una ragione sociale pubblica e,
se disponibile, un estratto di capitolato. Solo la ragione sociale viene inviata
al registro GLEIF. La ricerca riguarda aziende italiane con LEI e non prova
l'identità del gestore. La consultazione facoltativa del CRM fornisce al
modello il conteggio dei possibili riscontri, fino a 20, senza recapiti.

Ogni fase salva un parere locale. Il verificatore rilegge le stesse fonti con
lo stesso modello e non autorizza operazioni esterne. Gli errori fermano la
pratica dopo tre tentativi. La ripetizione facoltativa crea una nuova pratica
sette giorni dopo la conclusione usando lo stesso estratto. La pagina mostra
fino a 100 pratiche, dando precedenza a quelle attive. I dati persistono
nel database del pilota. Usare estratti privi di dati personali superflui.

Per il test completo impostare COMMERCIAL_TEST_DATABASE su un database
PostgreSQL vuoto dedicato e lanciare npm test dalla cartella server.

## Ricerca autonoma facoltativa

Con la ricerca attiva e la coda libera, il nodo interroga GLEIF usando termini
di settore prefissati, senza trasmettere dati CRM. Cerca fra le prime cinque
pagine per termine, otto record per pagina, e salva al massimo una pratica
ogni sei ore. La deduplicazione usa codice LEI e ragione sociale. Un esito
positivo conferma solo la presenza nel registro. Arrestare la ricerca evita
nuovi inserimenti e lascia le pratiche già raccolte in coda.
