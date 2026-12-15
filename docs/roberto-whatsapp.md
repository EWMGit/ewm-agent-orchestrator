# Roberto · Pilota WhatsApp interno su ewm-server-02

Il webhook del nodo commerciale è https://commerciale-agents.ecowastemanagement.it/api/whatsapp/roberto e accetta notifiche Meta firmate per il campo messages. Senza configurazione restituisce 404. La scheda Direzione del nodo mostra i tentativi impegnati, le conferme e le finestre aperte. Il pannello centrale è una distribuzione separata.

Usare un mittente di prova dedicato, senza metodo di pagamento né credito attivo, senza altri programmi che inviano dallo stesso numero, con fuso di fatturazione Europe/Rome. Verificare queste condizioni nel pannello Meta prima di abilitare. Il server conta le proprie prenotazioni e non vede la fatturazione esterna. Il numero aziendale di Paolo rimane escluso come mittente.

Solo dopo autorizzazione dei singoli destinatari e verifica su Meta, configurare sul nodo il file privato roberto.json nella directory già montata in sola lettura /run/ewm-crm. Non versionarlo. Campi JSON richiesti:

- appSecret, verifyToken (casuale, almeno 32 caratteri), senderId (ID del numero di prova), accessToken
- recipients (da uno a quattro numeri con prefisso internazionale, solo cifre)
- accountZone uguale a Europe/Rome
- dedicatedUnbilledSender ed enableFreeOnly entrambi true solo dopo le verifiche

La configurazione viene riletta a ogni richiesta. Per spegnere il canale rimuovere il file dal percorso attivo e verificare lo stato. Il token temporaneo di Meta scade. Non inserirlo in chat o negli URL.

In ogni chat autorizzata, ATTIVA abilita gli avvisi e STOP li revoca. RIEPILOGO, SCADENZE e STATO interrogano conteggi aggregati. Nessun comando modifica il CRM o invia ai clienti. Nessun contenuto libero o audio è salvato. Il canale non avvia modelli locali.

Ore italiane 08.30 riepilogo, 13.00 solo con gare in scadenza oggi, 18.00 solo con bozze o proposte pendenti. Dopo 23 ore e 55 minuti senza messaggi in ingresso saltano gli invii fino al prossimo contatto. Nessun recupero in blocco. Mai template. I tentativi incerti consumano uno dei 950 posti mensili, condivisi tra le chat. Se Meta segnala un addebito il canale si blocca e richiede una verifica manuale. Un invio accettato è distinto da una consegna confermata.

Riferimenti [tariffe Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) e [configurazione di prova](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started).
