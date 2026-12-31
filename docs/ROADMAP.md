# Ciclo 0.9

L'ordine delle Alpha è cambiato rispetto al documento di sviluppo 0.9: la
nuova interfaccia precede il multi-clip, per non disegnare due volte la lista
degli intervalli.

## 0.9.1 — Avvio rapido
- L'EXE conserva i file scompattati tra un avvio e l'altro (build/portable.nsi).
- Solo italiano e inglese tra le lingue di Electron.
- Donazioni su Ko-fi.

## 0.9.0 — Prima versione pubblica
- Nessuna funzione nuova rispetto alla beta 9.

## 0.9.0-beta.9 — Inglese ed EXE firmato
- Italiano con il sistema in italiano, inglese negli altri casi; scelta manuale in Impostazioni.
- npm run build:firmato: firma con il certificato SimplySign, marca temporale e verifica (build/firma.js).

## 0.9.0-beta.8 — Spiegazioni
- Aiuti ? accanto alle scelte meno intuitive (help.js); un test confronta spiegazioni e menu.
- Nomi più chiari: Come la coda, Proporzioni libere.

## 0.9.0-beta.7 — Recorder, avvio, logo, colori e audit
- Recorder: barra del file e opzioni a schede; cartella ricordata; audio e puntatore modificabili con l'anteprima aperta.
- Avvio immediato con motore installato; aggiornamento giornaliero su una copia (engine-refresh.js).
- Logo, icona di Windows, immagine per l'EXE portable; nome del programma Downlore, stessa cartella dati.
- Colori di stato raccolti in variabili e verificati anche per il daltonismo.
- Audit: codice riformattato (Prettier, .prettierrc.json) senza differenze di struttura; tolti i comandi inutilizzati; Electron 45.8.3, electron-builder 26.18.0; fuses dell'EXE.
- Da valutare: dividere le funzioni più lunghe (scaricamento, renderFinder, paint) dopo la 0.9.

## 0.9.0-beta.6 — Correzioni dal collaudo
- Clip Editor: numero uguale alla posizione, colore fisso.
- Recorder: contorno visibile anche ai bordi, su tutta la pagina e a schermo intero.

## 0.9.0-beta.5 — Correzioni dal collaudo
- Clip Editor: nessuna parte persa segnandole in ordine non cronologico.
- File unico da un link: durata verificata per ogni parte ricevuta.

## 0.9.0-beta.4 — Correzioni dal collaudo
- MP4 del Recorder: tempi dei fotogrammi corretti e verificati sul file finito; script di recupero per la beta 3.
- Recorder: anteprima e ricerca del video automatiche, tre sole scelte per l'area, contorno unico.
- Clip Editor: le parti segnate con IN e OUT entrano da sole nell'elenco.
- Le prove usano la stessa distribuzione di FFmpeg installata su Windows.

## 0.9.0-beta.3 — Correzioni dal collaudo

- [x] Dieci segnalazioni su coda, Clip Editor, Media Finder e Live Recorder.
- [x] Registrazione MP4 H.264, fotogrammi misurati a fine registrazione.
- [ ] Windows: tastiera nel Media Finder, fps reali, finestre esterne.

## 0.9.0-beta.2 — Più schermi

- [x] Schermo giusto anche con scale diverse (visualizzatore DPI-aware).
- [x] Schermi riconoscibili nell'elenco; browser riallineato dopo lo spostamento.
- [ ] Windows: due schermi reali, con scale uguali e diverse, e scollegamento.

## 0.9.0-beta.1 — Versione congelata

- [x] Nessuna funzione nuova; solo correzioni fino alla 0.9.0.
- [x] Lock completo delle dipendenze.
- [x] Pacchetto compilato senza test e sorgenti del visualizzatore.
- [ ] Checklist Windows: tutte le voci "Windows:" delle alpha qui sotto.
- [ ] EXE portable compilato e provato su Windows.

## 0.9.0-alpha.7 — File unico e marcatori

- [x] Concatenazione ordinata, unioni verificate, audio allineato.
- [x] Ripresa per intervallo, nessuna parte ripetuta o mescolata.
- [x] Più marcatori dal Live Recorder.
- [x] Primo e ultimo fotogramma esatti a 25, 29,97 e 50 fps (taglio preciso).
- [ ] Windows: file unico da link reali, apertura nei programmi di montaggio.

## 0.9.0-alpha.6 — Taglio rapido e preciso

- [x] Modalità esplicite, compromesso spiegato prima dell'accodamento.
- [x] Durata effettiva e scarto nel rapporto, solo se misurati.
- [x] Preciso verificato al fotogramma su un file a frequenza costante.
- [x] Taglio remoto non disponibile: conferma, un solo trasferimento.
- [ ] Windows: tagli da siti reali; sorgenti a frequenza variabile.

## 0.9.0-alpha.5 — Anteprima annullabile e cache

- [x] Annullamento reale, nessun parziale o processo residuo.
- [x] Una preparazione alla volta; risposte e progressi tardivi ignorati.
- [x] Cache di sessione limitata, spazio su disco, svuotamento manuale.
- [x] Esportazione verificata sempre dalla sorgente originale.
- [ ] Windows: arresto di yt-dlp e FFmpeg reali durante l'anteprima.

## 0.9.0-alpha.4 — Timeline

- [x] Miniature per la parte visibile e forma d'onda, asincrone e annullabili.
- [x] Maniglie IN/OUT, rotella per scorrimento e zoom sul puntatore.
- [x] Prova con video di un'ora; nessun trasferimento nascosto.
- [ ] Windows: tempi, CPU e memoria con file lunghi reali.

## 0.9.0-alpha.3 — Rifiniture multi-clip

- [x] IN oltre il vecchio OUT, annulla/ripristina, tasto A per l'intervallo.

## 0.9.0-alpha.2 — Multi-clip

- [x] Modello intervalli, elenco, riordino, nomi, correzione, durata totale.
- [x] File separati tramite la coda esistente; accodamento tutto o niente.
- [x] Esportazione reale di tre intervalli verificata con FFmpeg.
- [x] Scorciatoie J K L I O attive da timecode, menu e pulsanti.
- [ ] Windows: tastiera dopo l'uso del Media Finder, estratti da link reali.

## 0.9.0-alpha.1 — Nuova interfaccia

- [x] Struttura e stile nuovi per tutte le sezioni, in base al mockup approvato.
- [x] Impostazioni per elemento in un pannello laterale, filtri della coda.
- [x] Avviso DRM esplicito nel Media Finder e nel Live Recorder, con test.
- [x] Suite automatica e verifica visiva a quattro dimensioni di finestra.
- [ ] Collaudo Windows: WebView2 nei riquadri, cattura, DPI, siti reali.

## Successive

- [ ] RC: dopo le correzioni emerse dalla checklist.

# 0.8.0 — baseline stabile per lo sviluppo 0.9

## 0.8.0 — Chiusura ciclo RC

- [x] RC2 confermata dall’utente; icona Pausa a due barre indipendente dal font.
- [x] Freeze delle funzionalità; baseline separata per eventuali hotfix.
- [ ] Verifiche Windows residue e build di distribuzione: registrate, non dichiarate superate.
- [ ] Nuovo ciclo 0.9: vedere il documento di sviluppo dedicato.

## 0.8 RC2 — Avviso ripresa non riuscita

- [x] Diagnostica esplicita, senza inferenze da percentuali o HTTP 416.
- [x] Avviso persistente in coda, rapporto, registro e archivio.
- [x] Test di ripresa e di falsi positivi.
- [ ] Collaudo Windows con motore e server reali.

## 0.8 RC1 — Freeze funzionale e pausa per riga

- [x] Pausa confermata per singola acquisizione (anche durante retry),
  riuso staging, recupero dopo riavvio, stato e rapporto distinti.
- [x] Ripresa con slot libero durante lo stesso batch, oppure manuale
  a batch terminato; nessun avvio involontario dei lavori in pausa.
- [x] Test del processo principale e UI, concorrenza, stop incerto,
  conversione non interrompibile tramite pausa e regressioni.
- [ ] Collaudo su Windows: pausa/resume con yt-dlp reale, più download,
  pausa e riavvio, STOP durante rete; mantenere i gate Alpha 17/21.
- [ ] Build portable e lock/audit dipendenze; stabilizzazione 0.8.
- [ ] 0.9 dopo la stabile, salvo correzioni di regressioni.

## Alpha 21 — Fluidità di avvio e connessione

- [x] Campo URL subito editabile e aggiunta alla coda durante la
  preparazione del motore, dopo il ripristino del profilo.
- [x] Stato Connessione in corso e ultima percentuale durante
  preparazione/ripresa, progresso derivato dal motore.
- [x] Test startup asincrono, errori, bozza preservata e transizioni
  del trasferimento.
- [ ] Collaudo UI reale Windows e regressioni finali per RC1.

## Alpha 20 — Correzione del parser multiriga

- [x] Ultimo blocco ERROR completo, inclusa descrizione su righe
  successive; gestione CR/LF e ANSI.
- [x] Regressione sul log ricevuto, processo reale con stderr spezzato,
  percorso di attesa/recovery e controllo dei guasti permanenti.
- [ ] Ripetere il collaudo di disconnessione Windows; RC1 dopo
  esito positivo e completamento dei gate precedenti.

## Alpha 19 — Recovery automatico rete e interruzioni

- [x] Attesa connettività configurabile, polling condiviso e retry
  indipendenti dal budget dei guasti server; annullamento e timeout.
- [x] Stato Interrotto distinto da Errore, migrazione annullamenti,
  checkpoint di avanzamento e recupero dopo riavvio.
- [x] Test virtuale disconnessione 2 minuti, zero retry, scadenza,
  STOP/chiusura, ripresa nello stesso staging e UI.
- [ ] Collaudo reale Windows della rete, anche in ambiente con proxy,
  conferma assenza regressioni; ancora aperti i gate Alpha 17/18.

## Alpha 18 — Correzione del collaudo rete

- [x] Classificazione DNS Windows (Errno 11001/getaddrinfo failed).
- [x] Backoff più lungo per DNS/rete; HTTP temporanei invariati.
- [x] Feedback in coda, dettagli tecnici e test della disconnessione
  di 30 secondi con clock simulato e riutilizzo staging.
- [ ] Ripetere collaudo reale Windows con disconnessione/STOP,
  verificare ripresa e file finale prima di RC1.

## Alpha 17 — Compatibilità e consolidamento

- [x] Adattatore di pubblicazione: hard link o spostamento nativo Windows
  esclusivo con verifica SHA-256 e recupero; Recorder e buffer inclusi.
- [x] Controllo dello spazio disco, riserva, limiti periodici della cache
  anteprime e buffer, conservazione dei parziali e limiti dei log.
- [x] Checksum dei nuovi motori, staging, rollback e recupero installazione;
  watchdog di inattività, verifica degli IPC e redazione dei rapporti.
- [x] Clock monotono per la durata programmata, dipendenze dirette fissate.
- [x] 28 script di test, 34 gruppi PASS (FFmpeg reale, Windows simulato).
- [ ] Windows: provare NTFS ed exFAT reali, collisioni, file >4 GiB,
  ripristino, Recorder e buffer, aggiornamento motori, WebView2 e IPC.
- [ ] SMB/NAS: verificare comportamento su condivisioni reali, senza
  compromettere l'integrità dei file preesistenti.
- [ ] Lock completo delle dipendenze, audit e build portable Windows.
- [ ] macOS: implementare e collaudare un adapter nativo no-replace,
  portare i servizi di cattura e browser, build e permessi; APFS/exFAT.
  Non incluso nella release Windows.
- [ ] RC1 dopo collaudo di tutte le regressioni e risoluzione dei blocchi.

## Alpha 16 — Affidabilità: integrità e recupero (storico)

- [x] Staging isolato per lavoro, nessuna cancellazione di originali
  preesistenti, pubblicazione esclusiva senza sovrascrittura; copia locale
  atomica e metadati prima della pubblicazione (D01, D04, D05).
- [x] Registro persistente di intenzione/risultato, riconciliazione dopo crash,
  ripresa conservativa dei dati di lavoro, singola istanza (D02, D05).
- [x] Chiusura controllata, cancellazione albero processi Windows e
  process group POSIX; test Windows reali ancora da eseguire (D03).
- [x] Recorder: gestione errore flush e conflitto output, guardia durante
  apertura asincrona e cleanup (D07).
- [x] Copia impostazioni last-good e recupero con conservazione del JSON
  danneggiato (D14).
- [ ] Collaudo reale Windows, anche su destinazioni NTFS; gestione di
  volumi senza supporto hardlink affrontata in Alpha 17. Non attribuire
  ai test simulati la verifica dell'arresto reale di yt-dlp/FFmpeg.
- [x] Confluito in Alpha 17: limiti disco/cache, motori verificati,
  timeout/IPC/privacy, clock durata (build e lock ancora da verificare).
- [ ] RC1: checklist di accettazione Windows dell'audit; 0.9 solo a
  funzionalità 0.8 congelate.

## Alpha 15 — Downloader professionale e clock

- [x] Clock e marcatori del Live Recorder con millesimi, senza assumere un frame rate costante.
- [x] Override per riga (contenitore/preset, qualità, sottotitoli, cartella e priorità).
- [x] Retry automatici limitati agli errori di rete temporanei, annullabili;
  retry manuale selettivo e richiesta di ripresa dei file parziali quando supportata.
  Retry automatici solo sul trasferimento; test locale HTTP 503 → 200 incluso.
- [x] Rapporto con metadati misurati sul file, modalità finale e numero di tentativi.
- [ ] Collaudo dei nuovi flussi sul PC Windows: in particolare yt-dlp della
  release installata, prova di recupero rete, interruzione, nessun duplicato
  e compatibilità dei preset. Segue RC, non dichiarare stabile prima del collaudo.

## Alpha 14 — REC programmato e trasporto fotogrammi

- Timer singolo con data/ora entro 24 ore, durata 1–720 minuti, avvio
  immediato facoltativo, countdown, STOP automatico, annullamento e guardia
  di chiusura. Richiede anteprima valida e applicazione aperta, non è un
  servizio in background e non riapre sorgenti perse.
- WGC: attesa del prossimo frame disponibile a richiesta, nessuna coda di
  frame arretrati, timeout limitato e risoluzione delle richieste al rilascio.
  Compressione e qualità invariate; misurare CPU/FPS su Windows.
- Applet per cattura su schermo in sovrimpressione: solo idea da valutare,
  non implementata. Potenziale nuovo frontend sul motore Recorder esistente.

## Gate prima della 0.9

### 1. Live Recorder: collaudo Windows
- [ ] Schermo intero, finestra esterna e browser integrato, entrambi i motori;
  verificare audio, video, cursore escluso, DPI e doppio monitor.
- [ ] Media Finder → Recorder → Media Finder: digitazione URL, login,
  anteprima automatica e controllo del browser; crop automatico/manuale.
- [ ] REC 1 minuto + sessione 30–60 minuti; misurare FPS, carico, dimensione,
  sync audio/video e accuratezza I/O; verificare risoluzione effettiva.
- [ ] Buffer, esportazione mentre acquisisce, IN/OUT e disco quasi pieno;
  chiusura durante REC, crash, recupero file parziale e diagnostica.
- [ ] Timer annullato, avvio programmato, arresto dopo 1 minuto, STOP
  anticipato, sorgente revocata, orario mancato; verificare il file salvato.
- [ ] Sorgenti protette: rispetto delle restrizioni di acquisizione.
- [ ] Nessun blocco o perdita di controllo della finestra dopo STOP.

### 2. Downloader e report (0.8.x)
- [x] Impostazioni per singolo elemento (Alpha 15); verificare interfaccia e persistenza su Windows.
- [x] Retry/interruzione, priorità e azioni selettive (Alpha 15).
- [ ] Verificare su Windows i parziali e la ripresa dove supportata, annullamento e assenza di duplicati.
- [x] Report: risoluzione reale, durata, dimensione, percorso, conversione o remux effettivi (Alpha 15).
- [ ] Verificare preset e massimo livello qualitativo.
- [ ] Collaudare motori automatici e rollback, profilo persistente, batch
  lungo e archivio recuperabile dopo riavvio.
- [ ] Verifica installazione/build Windows, checklist regressioni e
  congelamento delle funzionalità 0.8.

### 3. 0.9
- Timeline, waveform, miniature, più intervalli e export preciso/rapido.
  L'esportazione di più intervalli appartiene a questo lavoro sulla timeline
  per evitare di duplicare l'editor tra Recorder e Clip Editor.
- Valutare applet (se approvata) come modalità di selezione e controllo
  del Recorder, con normale acquisizione del sistema e senza duplicare il
  motore, il buffer, l'archivio e l'export.

## Alpha 13 — ritorno al Media Finder

- Handoff del focus in due fasi, sincronizzazione del viewport e recupero dopo richieste rifiutate. Verificare su Windows il ritorno dal Recorder e la scrittura nella barra URL mantenendo la pagina e il login.

## Alpha 12 — correzione ritaglio e prima pulizia UI

- Editor locale nella grande area browser sul fotogramma dell'anteprima,
  senza dipendenza dai CSS o dagli eventi DOM dei siti. Apertura diretta,
  trascinamento, ridimensionamento da ogni bordo, tastiera, ripristino
  verificato del browser prima di registrare.
- Gruppi di comandi più compatti, stato a geometria stabile, minori
  duplicazioni nel Recorder integrato e piccoli ritocchi all'interfaccia.
- Verifica Windows: precisione e risposta mouse, ridimensionamento,
  cambio modalità, ripristino audio/video, risoluzioni e DPI diversi.

## Alpha 11 — ritaglio interattivo nel browser

- Modifica libera con otto maniglie, spostamento o nuovo rettangolo (Shift + trascina) direttamente sul browser integrato durante l'anteprima.
- Conferma o annulla, sincronizzazione con il ritaglio del Recorder; blocco REC/Buffer durante l'editor, verifica rimozione e scadenza automatica di sicurezza.
- Stato di sorgente protetta distinto da caricamento e indisponibilità; mantenuti i motori di cattura esistenti e la visione ordinaria.
- Verifica reale: DPI/zoom, finestre ridimensionate, siti con iframe, ritorno dalla modifica; ripiego su anteprima segnale quando il sito non consente l'editor.

## Alpha 10 — modalità diagnostica del browser

- Impostazioni WebView2: rendering automatico (hardware quando disponibile) o software sperimentale per sorgenti non protette; preferenza separata, stato e pulsante di applicazione.
- Riavvio controllato del solo browser, attesa del rilascio del profilo, recupero dell'URL, rollback della preferenza in caso di errore, nessun cambio mentre il Recorder è armato o in registrazione.
- Verifica Windows: compilazione host, riproduzione di una sorgente di prova propria, continuità del login persistente, eventuali drop frame e carico CPU, ritorno ad Automatico. La configurazione accettata non è prova dell'effettivo percorso GPU.

# Downlore — Roadmap proposta

## 0.7.5–0.7.x · Stabilizzazione
- Collaudare host WebView2 su Windows: riproduzione, navigazione, login persistenti, ridimensionamento, DPI, passaggio tra pannelli, chiusura e fallback.
- Verificare su sorgenti autorizzate e non protette: riferimento al player, durata, peso stimato, alta risoluzione e separazione dei preroll.
- Migliorare identificazione del contenuto con gruppi per sorgente, fotogrammi automatici, indicatori di affidabilità e aggiornamento dei metadati.
- Aggiungere diagnostica esportabile senza URL firmati o credenziali, errori comprensibili, timeout e possibilità di riprovare.

## 0.8 · Live Recorder
- Alpha 1: acquisizione standard di finestre e schermi, audio di sistema,
  anteprima del segnale, indicatori diagnostici, REC/STOP, file WebM
  finalizzato senza ricodifica, marcatori IN/OUT e apertura nel Clip Editor.
- Collaudo reale su Windows: qualità, audio, carico, sessioni lunghe,
  stabilità, risoluzione e sincronizzazione dei marcatori.
- Alpha 2: buffer circolare a segmenti, limiti su disco, selezione retroattiva,
  marcatori migliorati, esportazione simultanea, ritaglio proposto e manuale.
- Alpha 3: riconoscimento bordi e proporzioni, affinamento a risoluzione
  nativa, aree candidate e regolazione del ritaglio in pixel.
- Alpha 4: richiesta di esclusione puntatore con riscontro del motore,
  diagnostica locale, conservazione parziali in caso di crash del renderer.
- Alpha 5: sorgente Browser integrato, finestra di riproduzione gestita
  con riutilizzo della pagina/sessione e selezione automatica, arresto in caso
  di protezione rilevata, navigazione o chiusura. Da collaudare su Windows.
- Alpha 6: Media Finder con link pagina riconosciuto/verificato per siti
  generici e navigazione YouTube, Recorder in un unico pannello con il
  browser, prototipo Windows Graphics Capture con opzione puntatore
  e aggiornamento FFmpeg verificato. Collaudo reale Windows ancora necessario.
- Alpha 7: browser a tutta larghezza con dock fisso, trasferimento del
  focus alla barra indirizzi, anteprima automatica e ritaglio geometrico
  del player HTML5 con proporzioni opzionali. Collaudo Windows da fare.
- Alpha 8: dock regolabile con riapertura anteprima, menu nativo rimosso,
  coordinate fisiche dell’area browser e riabilitazione del focus.
  Collaudo WebView2 su Windows da fare.
- Alpha 9: guida di ritaglio sincronizzata nel browser, nascosta prima
  della cattura; disclaimer di primo avvio con presa visione persistente
  e rimozione dei flag ripetuti.
- Prossimo: collaudo Windows del trasporto frame e timer (Alpha 14),
  poi verifica del downloader e report; più intervalli nella 0.9.
- Le indicazioni di segnale nero sono diagnostiche, non verifiche DRM.
  Il Recorder rispetta le restrizioni di acquisizione della sorgente.

## 0.8.x · Downloader professionale
- Qualità, contenitore, audio, sottotitoli e destinazione per singolo elemento.
- Ripresa/interruzione/annullamento, retry controllato, priorità e download paralleli configurabili.
- MP4 senza ricodifica se codec compatibili; annotare quando è necessaria conversione.
- Report finale con esito, risoluzione effettiva, durata, percorso e dimensione.
- Aggiornamenti automatici e verificati dei motori, con rollback se falliscono.

## 0.9 · Clip Editor
- Timeline con miniature, waveform, zoom e navigazione realmente fluida, I/O e JKL.
- Inquadrature multiple, più intervalli dallo stesso video, esportazione individuale o concatenata.
- Anteprime leggere in cache con avanzamento e annullamento: esportazione sempre dalla sorgente indipendente, con fallback dichiarato.
- Modalità taglio rapido senza ricodifica (ai keyframe) e taglio preciso, con ricodifica quando necessaria.
- Scaricare soltanto l'intervallo quando la sorgente lo consente; fallback esplicito quando non è tecnicamente possibile.

## 1.0 · Distribuzione
- Portable e installatore Windows firmabili; gestione controllata degli aggiornamenti dell'app.
- Preferenze, archivio ricercabile, recupero della coda dopo chiusura inattesa, cache con limiti.
- Test di regressione su file e siti di prova autorizzati, documentazione breve e interfaccia rifinita.
- Valutare versione macOS dopo il consolidamento Windows.

Le funzionalità di acquisizione riguardano contenuti autorizzati e tecnicamente accessibili, non lo sblocco di contenuti protetti. La normale riproduzione nel browser è distinta dall'acquisizione. Le versioni e l'ordine sono proposti, non scadenze garantite.
