<p align="center"><img src="build/icon.png" width="96" alt=""></p>
<h1 align="center">Downlore</h1>
<p align="center">Scarica, ritaglia, converte e registra video su Windows.<br><a href="README.md">English</a></p>

![La coda di Downlore](docs/img/downloader-it.png)

Downlore è un programma gratuito per chi monta video. Riunisce in una finestra i
passaggi che di solito richiedono più strumenti: prendere la sorgente, tenere solo
la parte che serve, consegnare un file che il programma di montaggio sa aprire.

## Cosa fa

- **Downloader**: una coda con pausa, ripresa e nuovi tentativi, playlist,
  sottotitoli, e formato, qualità e cartella per ogni elemento. In uscita MP4,
  ProRes, DNxHR, WAV o MP3, oppure il file originale.
- **Media Finder**: un browser che elenca i video della pagina visitata, con
  risoluzione, durata e dimensione.
- **Clip Editor**: punti IN e OUT su una timeline con miniature e forma d'onda.
  Più intervalli insieme, come file separati o uniti in uno. Il taglio può essere
  esatto al fotogramma oppure una copia rapida senza ricodifica.
- **Live Recorder**: registra una pagina, una finestra o lo schermo, con l'audio
  di sistema. Il buffer retroattivo salva anche ciò che è già successo.

![Il Clip Editor](docs/img/clip-editor-it.png)

## Installazione

Serve Windows 10 o 11 a 64 bit.

1. Scarica l'EXE dalla pagina Releases di questo repository. È portable:
   non c'è nulla da installare.
2. Aprilo. Il primo avvio scarica i motori (yt-dlp, FFmpeg e Deno) e richiede una
   connessione.

Windows può mostrare un avviso SmartScreen per un programma recente. Prima di
proseguire, controlla che l'autore indicato sia quello riportato nella pagina
Releases.

L'interfaccia è in italiano se Windows è in italiano, in inglese negli altri casi.
La lingua si può scegliere in Impostazioni.

Gli avvii successivi sono più rapidi, perché il programma scompattato (circa 430 MB)
resta in `%LOCALAPPDATA%\Downlore`. La copia della versione precedente si elimina da
sola. Per rimuovere Downlore cancella l'EXE, quella cartella e
`%APPDATA%\lore-download`.

## Sostieni il progetto

Downlore è gratuito e senza pubblicità. Se ti è utile, puoi
[donare su Ko-fi](https://ko-fi.com/loreska) a Lorenzo Mosna, che ne ha avuto l'idea.
Le donazioni non sbloccano nulla: il programma è già completo.

## Uso responsabile

Usa Downlore solo per contenuti che puoi scaricare o registrare: tuoi, con licenza
libera o con il permesso di chi ne ha i diritti, e nel rispetto delle condizioni
del servizio. Dell'uso che ne fai rispondi tu.

Downlore non scarica e non registra contenuti protetti da DRM e non cerca di
aggirare le protezioni. Quando una pagina è protetta lo dice e si ferma. Le
richieste di cambiare questo comportamento verranno chiuse.

## Privacy

Downlore non ha account, pubblicità o statistiche. Coda, impostazioni e registro
restano in `%APPDATA%\lore-download`. Il registro non contiene fotogrammi,
indirizzi web o credenziali. Il programma si collega ai siti che apri, alle fonti
dei motori per aggiornarli e, se cade la rete, agli indirizzi di prova di Google e
Cloudflare per sapere quando torna. A questi non viene inviato nessun link dei video.
Una volta al giorno chiede a GitHub qual è l'ultima versione di Downlore: si può
disattivare nelle Impostazioni.

## Compilare dai sorgenti

Servono Node.js 22 o successivo e, per il browser integrato, l'SDK .NET 10.

```
npm ci
npm start
npm test
npm run build
```

`npm test` richiede FFmpeg e FFprobe nel PATH. `npm run build` crea l'EXE portable
in `dist`.

I testi dell'interfaccia sono in italiano nel codice, dentro `tr()`, e in inglese in
`lang-en.js`. Un test segnala ogni frase senza traduzione.

## Licenza

Copyright © 2026 Fabrizia Malgieri (Lorelive). Da un'idea di Lorenzo Mosna.

Downlore è distribuito con licenza
[GNU General Public License 3.0](LICENSE) o successiva, senza garanzie. Gli altri
componenti sono elencati in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
