# Priorità di sviluppo

## In revisione — ordine delle risposte dashboard (2 dicembre)

Le letture GET_STATUS avviate al ritorno sulla pagina ora rispettano una
sequenza: una risposta più vecchia non sovrascrive una lettura nuova né regole
appena salvate. L'avvio di un'operazione in primo piano invalida le precedenti
letture passive. Anche gli errori superati non sostituiscono il feedback di
salvataggio o revoca; un errore corrente continua invece a essere mostrato.

`tests/dashboard-status-order.test.cjs`: 4 regressioni sulla base e 3 controlli
positivi; con il fix 7/7 PASS. Aggiornamenti senza concorrenza, campi dirty e
revoca accessibile preservati. Nuovo ZIP verificato con gli stessi casi e i
controlli di recupero dashboard pertinenti. Nessuna modifica a pulizia,
consenso, permessi o CSP. Sono prove di ordine con API/DOM simulati, non
rendering reale o prova di sospensione prolungata.


## In revisione — retry gate anche dal popup (1 dicembre)

Il popup ora mostra «Riprova lettura» quando il worker segnala una lettura del
consenso ripetibile. Solo il clic esplicito inoltra GET_CONSENT retry:true prima
di aggiornare GET_STATUS; caricamenti ordinari ed eventi storage non eseguono
retry del gate. Il protocollo worker già corretto in PR14 resta invariato:
ripristina solo un consenso persistito valido, senza grant o automatico impliciti.
Le risposte superate da revoca/nuovo status non modificano la vista.

Regressioni con popup/worker reali e DOM/API sintetici: recupero manual-only,
prove assenti/invalide/revocate, errore ripetuto e due race di revoca. Sorgente e
ZIP testati separatamente. Dashboard, manifest, permessi, licenze invariati.
Rendering/annunci/focus e sospensione lunga reali restano da verificare su host
laboratorio autorizzato; nessun PASS reale dedotto dalle fixture.


## Correzione dopo QA — gate e campi non salvati (29 novembre)

La QA indipendente ha trovato due limiti del primo candidato PR14: errore reale
storage del gate restituito come warning (quindi Riprova nascosto e lettura
fallita memorizzata), e campi dirty azzerati nella transizione attivo→inattivo.

Ora il worker segnala esplicitamente quando è ripetibile la sola lettura del
gate. Solo il clic Riprova invia GET_CONSENT con retry:true: una lettura valida
può ripristinare un consenso di osservazione già persistito, ma non scrive grant
né abilita l'automatico. Errore, prova assente/invalida/revocata restano inattivi;
revisioni/generazioni proteggono da revoca durante o prima del retry. Gli errori
di disattivazione non salvata non sono cancellabili da questo retry.

Le modifiche alle regole sopravvivono anche a transizioni verso inattivo; i
controlli restano disabilitati finché l'osservazione non è attiva. I campi non
vengono applicati al backend finché non si sceglie esplicitamente Salva.

Oracolo separato `tests/dashboard-retry-v2.test.cjs`: worker e dashboard reali
con storage/DOM sintetici, recupero, errori persistenti, prove invalide, revoche
concorrenti/accodate, automatico non ereditato e warning di revoca. I due probe
originali QA sono preservati byte-identici fuori Git. Nuovo ZIP e prove dedicate;
rendering/focus/annunci reali e durata lunga restano non verificati.

## In revisione — recupero dashboard senza ricarica (29 novembre)

Dopo un errore della lettura iniziale ora è disponibile «Riprova lettura».
Rilegge consenso e stato senza ricaricare la pagina, concedere consenso o
avviare pulizie. Tentativi concorrenti sono bloccati; ulteriori errori lasciano
l’azione disponibile. Il successo nasconde l’errore e ripristina i controlli,
senza scartare modifiche non salvate alle regole di una sessione attiva.

`node --test tests/dashboard-retry.test.js`: 4 regressioni sulla base senza
recupero locale, PASS sul nuovo sorgente e ZIP estratto. Controllo UI CHIPS
pertinente mantenuto. Test DOM/API sintetici, non browser/screen reader.

Prossimo: validazione reale di focus/annunci e leggibilità su host/profilo
temporaneo autorizzato; la sospensione reale prolungata rimane non verificata.


## In revisione — scelta dei contesti CHIPS (21 novembre)

Cookie con stesso sito di partizione, nome e percorso ma diverso contesto degli
antenati apparivano indistinguibili nella tabella e nei nomi accessibili delle
checkbox. L'anteprima ora espone il discriminante già letto da Chrome; la UI
mostra «con/senza antenato cross-site», oppure «contesto antenati non disponibile»
quando Chrome non lo fornisce. Anche il nome accessibile include il sito e il
contesto. Nessuna deduzione di false da un campo assente.

Regressione: `node --test tests/chips-context.test.js`, due casi FAIL→PASS su
createApp e dashboard reali con API/DOM sintetici; stessi casi sullo ZIP estratto.
Identità, selettori e cancellazione invariati; nessun valore cookie aggiunto alla
UI. I test cron del 20/21 restano copertura locale storica (62/62), non rieseguita.

Prossimo: verifica reale della comprensibilità e degli annunci assistivi dei
contesti, solo in ambiente temporaneo autorizzato; sospensione reale ancora aperta.

## In revisione — lettura non disponibile nel popup (19 novembre, slice 3)

Un fallimento corrente di GET_STATUS ora elimina conteggi precedenti, classe
visiva dell'automatico attivo e vecchio avviso: sono dati non più verificabili,
non una revoca di consenso. Restano errore di lettura e Riprova. Il successivo
successo ripristina conteggi/stato; un errore obsoleto non cancella la nuova vista.
Il messaggio indipendente di apertura dashboard rimane intatto.

`node --test tests/popup-unavailable.test.js`: reject e ok:false falliscono sulla
base; con il fix 3/3 passano, anche sullo ZIP estratto. Nessun replay delle suite
precedenti. Sono fixture DOM/API, non prove di rendering o screen reader.

## In revisione — recupero apertura dashboard (19 novembre, slice 2)

Se sia openOptionsPage sia il fallback tabs.create falliscono, il messaggio di
apertura ora resta distinto dall'errore di lettura cookie. Un aggiornamento del
consenso non lo cancella; un nuovo tentativo di apertura pulisce solo il proprio
messaggio. Fallback e protezione dai clic duplicati erano già presenti e invariati.

`node --test tests/popup-navigation.test.js`: 4 casi mirati; un fallimento reale
sulla base, 4/4 dopo fix e sullo ZIP estratto. Nessun replay delle suite precedenti.
Delta impilato sulla PR della revoca esterna. DOM/API sintetici: nessuna prova di
rendering, focus o annuncio effettivo da screen reader.

## In revisione — revoca esterna nel popup (19 novembre)

La revoca/rimozione del consenso da un'altra pagina ora pulisce subito conteggi,
indicazione dell'automatico e vecchi avvisi nel popup, anche se il worker non
risponde. Prove di consenso invalide seguono lo stesso comportamento inattivo.
Una risposta aggiornata continua a essere richiesta: nessuna modifica a gate,
storage o cancellazione. I cambiamenti validi non cancellano preventivamente la
vista e gli eventi storage.session sono ignorati.

Regressione sintetica: `node --test tests/popup-status.test.js`, 12 casi totali
(inclusi i 5 della precedente correzione). Sei nuovi casi falliscono sulla base
precedente, tutti passano con il fix. Test anche sullo ZIP estratto.
Questo delta è sopra la precedente PR popup, senza integrare main.

## In revisione — popup e aggiornamenti concorrenti

Il popup ignora anche errori e completamenti di richieste GET_STATUS obsolete,
non soltanto le risposte riuscite. Un cambio di consenso può avviare una nuova
lettura mentre la precedente è ancora pendente: solo l'ultima lettura deve
aggiornare errore, pulsante Riprova e stato aria-busy.

Regressione sintetica: `node --test tests/popup-status.test.js` (5 casi).
Nessuna modifica a consenso, cancellazione, storage, permessi o CSP.

## Prossime priorità

1. Verificare race e revoca esterna nel popup reale di Chrome, con profilo temporaneo;
   la regressione Node controlla il DOM simulato, non il rendering o lo screen reader.
2. Valutare per una PR separata la copertura locale dei confini temporali,
   ledger corrotti e isolamento CHIPS: il checkpoint fe8e161 del 16 novembre
   ha runtime identico a main, quindi non è un fix runtime da reintegrare.
3. Verificare sospensione prolungata reale e piattaforme non Linux. I salti di
   clock sintetici non sostituiscono queste prove.

I vecchi candidati storage, ID, impronte, versioni package e tracking sono già
contenuti nel runtime consolidato. Non ripristinare i loro interi alberi: alcuni
precedono le protezioni del worker e le dichiarazioni GPL correnti.
