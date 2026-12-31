<p align="center"><img src="build/icon.png" width="96" alt=""></p>
<h1 align="center">Downlore</h1>
<p align="center">Download, clip, convert and record video on Windows.<br><a href="README.it.md">Italiano</a></p>

![The Downlore queue](docs/img/downloader.png)

Downlore is a free desktop program made for people who edit video. It puts in one
window the steps that usually need several tools: getting the source, taking only
the part you need, and delivering a file your editing software can open.

## What it does

- **Downloader**: a queue with pause, resume and retry, playlists, subtitles, and
  a format, quality and folder for each item. Output in MP4, ProRes, DNxHR, WAV or
  MP3, or the original file.
- **Media Finder**: a browser that lists the videos of the page you are visiting,
  with resolution, duration and size.
- **Clip Editor**: IN and OUT points on a timeline with thumbnails and waveform.
  Several ranges at once, as separate files or joined in one. The cut is either
  exact to the frame or a fast copy without re-encoding.
- **Live Recorder**: records a page, a window or the screen, with system audio.
  A rolling buffer lets you save something that has already happened.

![The Clip Editor](docs/img/clip-editor.png)

## Install

You need Windows 10 or 11, 64 bit.

1. Download the EXE from the Releases page of this repository. It is
   portable: there is nothing to install.
2. Open it. The first start downloads the engines (yt-dlp, FFmpeg and Deno) and
   needs a connection.

Windows may show a SmartScreen warning for a recent program. Check that the
publisher in the warning is the one named on the Releases page before going on.

The interface is in Italian when Windows is in Italian, in English otherwise. You
can choose the language in Settings.

Later starts are quicker, because the unpacked program (about 430 MB) stays in
`%LOCALAPPDATA%\Downlore`. The copy of the previous version is removed by itself.
To remove Downlore, delete the EXE, that folder and `%APPDATA%\lore-download`.

## Support

Downlore is free and has no advertising. If it is useful to you, you can
[donate on Ko-fi](https://ko-fi.com/loreska) to Lorenzo Mosna, who had the idea for
it. Donations do not unlock anything: the program is already complete.

## Responsible use

Use Downlore only for content you are allowed to download or record: your own,
freely licensed, or with the permission of the rights holder, and within the terms
of the service. You are responsible for how you use it.

Downlore does not download or record DRM-protected content and does not try to get
around protections. When a page is protected, it says so and stops. Requests to
change this will be closed.

## Privacy

Downlore has no accounts, advertising or statistics. Queue, settings and log stay
in `%APPDATA%\lore-download`. The log contains no frames, web addresses or
credentials. The program connects to the sites you open, to the sources of the
engines to update them and, when the network drops, to Google and Cloudflare test
addresses to know when it is back. No video link is sent to them. Once a day it asks
GitHub which version of Downlore is the latest; you can turn this off in Settings.

## Build from source

You need Node.js 22 or later and, for the built-in browser, the .NET 10 SDK.

```
npm ci
npm start
npm test
npm run build
```

`npm test` needs FFmpeg and FFprobe in the PATH. `npm run build` creates the
portable EXE in `dist`.

The interface texts are written in Italian in the code, inside `tr()`, and the
English ones are in `lang-en.js`. A test reports any sentence without its
translation.

## Licence

Copyright © 2026 Fabrizia Malgieri (Lorelive). Original idea by Lorenzo Mosna.

Downlore is distributed under the
[GNU General Public License 3.0](LICENSE) or later. It comes with no warranty.
Other components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
