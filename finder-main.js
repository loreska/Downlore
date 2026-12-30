'use strict';
const { tr } = require('./i18n');
const { WebContentsView, session, ipcMain, shell } = require('electron');
const { visiblePlayers, cleanPlayers } = require('./player-geometry');
const { cleanGuideRect, renderGuide } = require('./crop-guide');
const { youtubePage } = require('./youtube-page');
const { randomUUID } = require('crypto');
const { valid } = require('./sources');
const { identifyMedia, inspectManifest, inspectManifestMetadata, classifyMedia, preferredVariant } = require('./finder-core');
const http = require('http'),
  https = require('https');
function webUrl(url) {
  try {
    return valid(url);
  } catch {
    return null;
  }
}
function playbackOnlySite(url) {
  try {
    return /(^|\.)(mediasetinfinity|mediasetplay)\.mediaset\.it$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}
// Fetch only bounded playlist metadata, without browser cookies or authorization headers.
async function readManifest(input, depth = 0, deadline = Date.now() + 25000) {
  if (depth > 4) throw Error(tr('Troppi redirect nel manifest'));
  if (Date.now() >= deadline) throw Error(tr('Timeout verifica manifest'));
  const url = valid(input);
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    let timer;
    const req = client.get(
      url,
      {
        headers: { Accept: 'application/vnd.apple.mpegurl, application/dash+xml, text/plain, */*', 'User-Agent': 'Downlore/0.7' }
      },
      res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          clearTimeout(timer);
          try {
            const next = valid(new URL(res.headers.location, url).href);
            if (new URL(next).origin !== new URL(url).origin)
              throw Error(tr('Redirect del manifest verso un altro dominio: usa il link della pagina'));
            return resolve(readManifest(next, depth + 1, deadline));
          } catch (e) {
            return reject(e);
          }
        }
        if (res.statusCode !== 200) {
          res.resume();
          clearTimeout(timer);
          return reject(Error(tr('Manifest non accessibile (HTTP {0})', res.statusCode)));
        }
        let bytes = 0,
          buf = [];
        res.on('data', chunk => {
          bytes += chunk.length;
          if (bytes > 1024 * 1024) {
            res.destroy(Error(tr('Manifest troppo grande')));
            return;
          }
          buf.push(chunk);
        });
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ text: Buffer.concat(buf).toString('utf8'), url });
        });
        res.on('error', e => {
          clearTimeout(timer);
          reject(e);
        });
      }
    );
    timer = setTimeout(
      () => req.destroy(Error(tr('Timeout verifica manifest'))),
      Math.max(1, Math.min(12000, deadline - Date.now()))
    );
    req.on('error', e => {
      clearTimeout(timer);
      reject(e);
    });
  });
}
function installFinder(
  win,
  probeResource = async () => ({}),
  probePage = async () => ({}),
  openViewer = async () => {
    throw Error(tr('WebView2 non disponibile'));
  },
  nativeFactory = null,
  { rendering = null, canSwitch = () => true } = {}
) {
  const { validateMode } = require('./browser-rendering');
  let renderingMode = nativeFactory ? rendering?.get() || 'auto' : 'auto',
    restarting = false;
  let view = null,
    visible = false,
    attached = false,
    items = new Map(),
    byUrl = new Map(),
    pageUrl = '',
    pageTitle = '',
    loading = false,
    warning = '',
    flush = null,
    generation = 0,
    lastRect = null,
    protectedPage = false,
    analysisBusy = false,
    hoverSequence = 0,
    pageMetadata = {},
    browserSession = null,
    captureLease = null,
    viewport = null,
    viewportKind = null,
    scanBusy = false;
  const requests = new Map();
  function pageItem() {
    const canonical = youtubePage(pageUrl),
      url = canonical || webUrl(pageUrl);
    if (!url || protectedPage || pageMetadata.protected || (!canonical && !pageMetadata.hasVideo && !pageMetadata.visibleVideo))
      return null;
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      return null;
    }
    return {
      id: 'page-link-' + generation,
      url,
      pageUrl: url,
      title: pageMetadata.title || pageTitle || tr('Video nella pagina'),
      name: tr('Link della pagina'),
      label: canonical ? 'YouTube' : tr('Pagina video'),
      host,
      kind: 'page',
      pageCandidate: true,
      verified: !!pageMetadata.hasVideo,
      category: 'main',
      duration: pageMetadata.duration || pageMetadata.activeDuration || null,
      height: pageMetadata.height || null,
      size: pageMetadata.size || null,
      sizeEstimated: !!pageMetadata.sizeEstimated,
      analyzed: !!pageMetadata.checked,
      analyzing: !!pageMetadata.analyzing,
      analysisNote: pageMetadata.note || ''
    };
  }
  const renderingInfo = () => ({
    supported: !!(nativeFactory && rendering),
    mode: renderingMode,
    restarting,
    ...(view?.renderingStatus?.() || { confirmedMode: null, runtime: '' })
  });
  const send = () => {
    if (win.isDestroyed()) return;
    const wc = view?.webContents;
    win.webContents.send('finder:state', {
      engine: nativeFactory ? 'WebView2' : 'Chromium',
      rendering: renderingInfo(),
      captureActive: !!captureLease,
      captureReady: captureAvailable(),
      captureReason: captureReason(),
      hasPage: hasPage(),
      url: pageUrl,
      title: pageTitle,
      loading,
      error: warning,
      back: wc && !wc.isDestroyed() ? wc.navigationHistory.canGoBack() : false,
      forward: wc && !wc.isDestroyed() ? wc.navigationHistory.canGoForward() : false,
      pageMetadata,
      protectedPage,
      items: [
        ...[pageItem()].filter(Boolean),
        ...[...items.values()].map(item => ({
          ...item,
          category: classifyMedia(item, pageMetadata.duration),
          preferred: Boolean(item.parentId && preferredVariant(items.get(item.parentId)?.variants)?.url === item.url)
        }))
      ]
    });
  };
  function schedule() {
    if (flush) return;
    flush = setTimeout(() => {
      flush = null;
      send();
    }, 180);
  }
  function reset(navigation = true) {
    generation++;
    clearHighlight();
    items.clear();
    byUrl.clear();
    if (navigation) {
      pageMetadata = {};
      warning = '';
      protectedPage = false;
    }
    send();
  }
  function markProtected() {
    if (protectedPage) return;
    protectedPage = true;
    invalidateCapture('protected');
    generation++;
    clearHighlight();
    pageMetadata = { protected: true, checked: true };
    items.clear();
    byUrl.clear();
    if (renderingMode === 'software') hide();
    warning =
      renderingMode === 'software'
        ? tr('Riproduzione protetta: torna al rendering automatico per la visione. Acquisizione e fotogrammi disabilitati.')
        : tr('Riproduzione protetta: acquisizione e fotogrammi disabilitati. La normale visione resta disponibile nel browser.');
    send();
  }
  function flushCookies() {
    try {
      browserSession?.flushStorageData?.();
      const p = browserSession?.cookies?.flushStore();
      p?.catch(() => {});
    } catch {}
  }
  function remember(d, fromNative = false) {
    if (
      protectedPage ||
      !view ||
      view.webContents.isDestroyed() ||
      !visible ||
      (!fromNative && (d.webContentsId !== view.webContents.id || requests.get(d.id) !== generation))
    )
      return;
    if (youtubePage(pageUrl)) return;
    const item = identifyMedia(d);
    if (!item) return;
    const known = byUrl.get(item.url);
    if (known) {
      const old = items.get(known);
      if (old && !old.size && item.size) {
        old.size = item.size;
        schedule();
      }
      return;
    }
    if (items.size >= 100) return;
    const id = randomUUID();
    const entry = { ...item, id, pageUrl, checked: !item.manifest };
    for (const parent of items.values()) {
      const variant = parent.variants?.find(v => v.url === item.url);
      if (variant) {
        Object.assign(entry, variant, { parentId: parent.id, checked: !!parent.checked, analyzed: !!parent.analyzed });
        break;
      }
    }
    items.set(id, entry);
    byUrl.set(item.url, id);
    schedule();
  }
  function ensure() {
    if (view && !view.webContents.isDestroyed()) return;
    if (nativeFactory) {
      view = nativeFactory(renderingMode);
      view.webContents.on('finder-media', d => remember(d, true));
      view.webContents.on('finder-protected', markProtected);
      view.webContents.on('finder-capture-invalid', reason => invalidateCapture(reason));
      view.webContents.on('finder-page-focus', () => {
        if (!win.isDestroyed()) win.webContents.send('finder:page-focus');
      });
    } else {
      const ses = (browserSession = session.fromPartition('persist:downlore-finder-v1', { cache: true }));
      // Normal EME playback permission only. No CDM installation, keys, capture or export.
      function browserPermission(permission) {
        if (/mediakeysystem|protectedmedia|encryptedmedia/i.test(String(permission).replace(/[-_ ]/g, ''))) {
          markProtected();
          return true;
        }
        return false;
      }
      ses.setPermissionRequestHandler((_wc, permission, callback) => callback(browserPermission(permission)));
      ses.setPermissionCheckHandler((_wc, permission) => browserPermission(permission));
      ses.on('will-download', e => e.preventDefault());
      const filter = { urls: ['http://*/*', 'https://*/*'] };
      ses.webRequest.onBeforeRequest(filter, (d, cb) => {
        try {
          if (requests.size > 5000) requests.clear();
          requests.set(d.id, generation);
        } finally {
          cb({});
        }
      });
      ses.webRequest.onHeadersReceived(filter, (d, cb) => {
        try {
          remember(d);
        } catch {
        } finally {
          cb({});
        }
      });
      ses.webRequest.onCompleted(filter, d => requests.delete(d.id));
      ses.webRequest.onErrorOccurred(filter, d => requests.delete(d.id));
      view = new WebContentsView({
        webPreferences: {
          session: ses,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          webSecurity: true,
          webviewTag: false,
          allowRunningInsecureContent: false,
          spellcheck: false
        }
      });
    }
    view.setBackgroundColor('#14161b');
    const wc = view.webContents;
    const navigateGuard = (event, url) => {
      if (!webUrl(typeof url === 'string' ? url : event.url)) event.preventDefault();
    };
    wc.on('will-navigate', navigateGuard);
    wc.on('will-redirect', navigateGuard);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
      const main = event?.isMainFrame ?? isMainFrame;
      const inPlace = event?.isSameDocument ?? isInPlace;
      const target = event?.url ?? url;
      if (main && !inPlace) {
        invalidateCapture('navigation');
        pageUrl = webUrl(target) || '';
        pageTitle = '';
        reset();
        if (playbackOnlySite(pageUrl)) markProtected();
      }
    });
    wc.on('did-navigate', (_e, url) => {
      pageUrl = webUrl(url) || '';
      if (playbackOnlySite(pageUrl)) markProtected();
      else if (renderingMode === 'software' && !protectedPage && !visible && lastRect?.visible) bounds(lastRect);
      send();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) {
        const previous = pageUrl,
          next = webUrl(url) || '',
          old = youtubePage(pageUrl),
          candidate = youtubePage(next);
        if (next !== pageUrl && captureLease) invalidateCapture('navigation');
        pageUrl = next;
        if (old !== candidate || (!old && !candidate && next !== previous)) {
          generation++;
          items.clear();
          byUrl.clear();
          pageTitle = '';
          pageMetadata = protectedPage ? { protected: true, checked: true } : {};
          clearHighlight();
        }
        if (playbackOnlySite(pageUrl)) markProtected();
        send();
      }
    });
    wc.on('page-title-updated', (_e, title) => {
      pageTitle = String(title || '').slice(0, 300);
      send();
    });
    wc.on('did-start-loading', () => {
      loading = true;
      if (!protectedPage) warning = '';
      send();
    });
    wc.on('did-stop-loading', () => {
      loading = false;
      flushCookies();
      send();
    });
    wc.on('did-fail-load', (_e, code, desc, url, main) => {
      if (main && code !== -3) {
        loading = false;
        warning = tr('Impossibile aprire la pagina: {0}', desc);
        send();
      }
    });
    wc.on('render-process-gone', (_event, details) => {
      invalidateCapture('browser-error');
      loading = false;
      warning = view?.native && details?.reason ? details.reason : tr('Browser interrotto. Ricarica la pagina.');
      send();
    });
    // No preload or privileged IPC bridge in the remote renderer.
  }
  function hide() {
    visible = false;
    viewport = null;
    viewportKind = null;
    clearHighlight();
    if (view?.native) {
      view.hide();
      attached = false;
    } else if (attached && view && !win.isDestroyed()) {
      win.contentView.removeChildView(view);
      attached = false;
    }
    if (view && !view.webContents.isDestroyed()) view.webContents.setAudioMuted(true);
  }
  function bounds(rect) {
    const leaving = visible && view?.native && rect?.visible === false;
    lastRect = rect;
    if (restarting) return;
    if (!rect || !rect.visible || !pageUrl || (renderingMode === 'software' && protectedPage)) {
      if (captureLease) invalidateCapture('layout');
      hide();
      // Hiding a native child leaves Windows without a keyboard target: hand
      // the keys back to the app, or shortcuts stay dead until the next click.
      if (leaving && !win.isDestroyed()) win.webContents.focus?.();
      return;
    }
    ensure();
    const zoom = win.webContents.getZoomFactor(),
      area = win.getContentBounds();
    const values = ['x', 'y', 'width', 'height'].map(k => Number(rect[k]));
    if (values.some(v => !Number.isFinite(v))) throw Error(tr('Area browser non valida'));
    const [x, y, w, h] = values.map(v => Math.round(v * zoom));
    const left = Math.max(0, x),
      top = Math.max(0, y),
      width = Math.max(0, Math.min(area.width, left + w) - left),
      height = Math.max(0, Math.min(area.height, top + h) - top);
    const next = { x: left, y: top, width, height },
      kind = rect.kind === 'recorder' ? 'recorder' : 'finder';
    if (width < 20 || height < 20) {
      if (captureLease) invalidateCapture('layout');
      hide();
      return;
    }
    if (captureLease && (kind !== 'recorder' || JSON.stringify(next) !== JSON.stringify(viewport))) {
      invalidateCapture('layout');
      hide();
      return;
    }
    if (captureLease && !captureLease.valid) return;
    viewport = next;
    viewportKind = kind;
    visible = true;
    if (captureLease?.editorSuspended) return; // reserved logical viewport; only Downlore's local editor is visible
    // Apply the new rectangle before revealing a previously hidden native
    // surface; never briefly show the old Finder rectangle in the Recorder.
    if (view.native) {
      view.setBounds(next, kind);
      view.show();
      attached = true;
    } else {
      if (!attached) {
        win.contentView.addChildView(view);
        attached = true;
      }
      view.setBounds(next);
    }
    view.webContents.setAudioMuted(false);
  }
  // Page JS receives only a validated HTTP(S) URL string; no privileged data or bridge.
  async function pageVideo(item, highlight = false, token = hoverSequence) {
    const wc = view?.webContents;
    if (!wc || wc.isDestroyed() || typeof wc.executeJavaScript !== 'function' || protectedPage) return {};
    const urls = item
      ? [
          item.url,
          ...(item.variants || []).map(v => v.url),
          ...(item.parentId ? [items.get(item.parentId)?.url].filter(Boolean) : [])
        ]
      : [];
    const result = await wc.executeJavaScript(
      '(' +
        String(function (urls, highlight, token, labels) {
          const marker = 'downlore-highlight-overlay';
          const old = document.getElementById(marker);
          if (old && Number(old.dataset.token) > token) return {};
          const videos = [...document.querySelectorAll('video')].filter(v => {
            const r = v.getBoundingClientRect();
            return (
              r.width > 60 &&
              r.height > 40 &&
              r.bottom > 0 &&
              r.right > 0 &&
              r.top < innerHeight &&
              r.left < innerWidth &&
              getComputedStyle(v).visibility !== 'hidden'
            );
          });
          if (videos.some(v => v.mediaKeys)) return { protected: true };
          const exact = videos.find(v => urls.includes(v.currentSrc) || urls.includes(v.src));
          // With MSE/blob players, one visible video is only a likely association.
          const v = exact || (videos.length === 1 ? videos[0] : null);
          if (highlight) {
            old?.remove();
            if (v && urls.length) {
              const r = v.getBoundingClientRect(),
                box = document.createElement('div');
              box.id = marker;
              box.dataset.token = String(token);
              Object.assign(box.style, {
                position: 'fixed',
                left: r.left + 'px',
                top: r.top + 'px',
                width: r.width + 'px',
                height: r.height + 'px',
                boxSizing: 'border-box',
                border: '3px solid #65d8ff',
                boxShadow: '0 0 0 3px #152b3c99,0 0 18px #65d8ff88',
                borderRadius: '4px',
                zIndex: '2147483647',
                pointerEvents: 'none'
              });
              const tag = document.createElement('span');
              tag.textContent = exact ? labels[0] : labels[1];
              Object.assign(tag.style, {
                position: 'absolute',
                top: '6px',
                left: '6px',
                background: '#142734',
                color: '#fff',
                font: 'bold 12px sans-serif',
                padding: '6px 9px',
                borderRadius: '4px'
              });
              box.append(tag);
              document.documentElement.append(box);
              setTimeout(() => {
                if (box.isConnected) box.remove();
              }, 6000);
            }
          }
          let pageDuration =
            Number(
              document.querySelector(
                'meta[property="video:duration"],meta[property="og:video:duration"],meta[itemprop="duration"]'
              )?.content
            ) || null;
          function iso(s) {
            const m = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(s || '');
            return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : null;
          }
          if (!pageDuration) {
            for (const node of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) {
              try {
                if (!node.textContent || node.textContent.length > 200000) continue;
                const data = JSON.parse(node.textContent),
                  entries = Array.isArray(data) ? data : Array.isArray(data['@graph']) ? data['@graph'] : [data];
                const obj = entries.find(x => x?.['@type'] === 'VideoObject' && x.duration);
                if (obj) {
                  pageDuration = iso(obj.duration);
                  if (pageDuration) break;
                }
              } catch {}
            }
          }
          return {
            pageDuration,
            visibleVideo: videos.length === 1,
            activeDuration: videos.length === 1 && Number.isFinite(videos[0].duration) ? videos[0].duration : null,
            matched: !!exact,
            likely: !!v,
            title: document.querySelector('meta[property="og:title"]')?.content || document.title,
            poster: exact ? v.poster : '',
            duration: exact && Number.isFinite(v.duration) ? v.duration : null,
            width: exact ? v.videoWidth : null,
            height: exact ? v.videoHeight : null
          };
        }) +
        ')(' +
        JSON.stringify(urls) +
        ',' +
        JSON.stringify(highlight) +
        ',' +
        Number(token) +
        ',' +
        JSON.stringify([tr('Media rilevato'), tr('Possibile player associato')]) +
        ')'
    );
    if (result?.protected) {
      markProtected();
      return {};
    }
    return result || {};
  }
  function clearHighlight() {
    const wc = view?.webContents;
    if (wc && !wc.isDestroyed() && typeof wc.executeJavaScript === 'function') {
      const token = ++hoverSequence;
      wc.executeJavaScript(
        '(()=>{const e=document.getElementById("downlore-highlight-overlay");if(e&&Number(e.dataset.token)<=' +
          token +
          ')e.remove()})()'
      ).catch(() => {});
    }
  }
  async function analyzeOne(item, frame, gen, strict = false) {
    const deadline = Date.now() + 25000,
      cache = new Map();
    const read = async u => {
      if (!cache.has(u)) cache.set(u, readManifest(u, 0, deadline));
      return cache.get(u);
    };
    function apply(info, verified) {
      if (gen !== generation) throw Error(tr('La pagina è cambiata'));
      const fields = { ...info };
      for (const k of ['duration', 'height', 'width', 'size', 'bandwidth']) if (fields[k] == null) delete fields[k];
      Object.assign(item, fields, { checked: verified, variantCount: info.variants.length });
      for (const v of info.variants) {
        const child = items.get(byUrl.get(v.url));
        if (child && child.id !== item.id) {
          const fields = { ...v };
          for (const k of Object.keys(fields)) if (fields[k] == null) delete fields[k];
          Object.assign(child, fields, { checked: verified, parentId: item.id });
        }
      }
    }
    let ctx = {};
    try {
      ctx = await pageVideo(item);
    } catch {}
    if (gen !== generation) throw Error(tr('La pagina è cambiata'));
    if (!pageMetadata.duration && Number.isFinite(ctx.pageDuration) && ctx.pageDuration > 0)
      pageMetadata.duration = ctx.pageDuration;
    if (Number.isFinite(ctx.activeDuration) && ctx.activeDuration > 0) pageMetadata.activeDuration = ctx.activeDuration;
    if (ctx.matched) {
      item.playerMatched = true;
      for (const k of ['duration', 'width', 'height']) if (!item[k] && Number(ctx[k]) > 0) item[k] = ctx[k];
      item.poster = webUrl(ctx.poster) || null;
    }
    if (item.manifest) {
      try {
        const partial = await inspectManifestMetadata(item, read);
        apply(partial, false);
        send();
      } catch (e) {
        if (gen !== generation) throw Error(tr('La pagina è cambiata'));
        item.analysisNote = tr(
          'Metadati manifest non disponibili: {0}',
          String(e.message).replace(/https?:\/\/[^\s]+/gi, tr('[indirizzo risorsa]'))
        );
        if (strict) throw e;
        item.analyzed = true;
        return item;
      }
      if (frame || strict) {
        try {
          apply(await inspectManifest(item, read), true);
          delete item.analysisError;
        } catch (e) {
          item.analysisNote = tr('Verifica completa non riuscita: {0}', e.message);
          item.checked = false;
          if (strict) throw e;
          item.analyzed = true;
          return item;
        }
      }
    }
    if (!item.manifest || (frame && item.checked)) {
      try {
        const best = frame && item.checked && item.master ? preferredVariant(item.variants) : null;
        const probe = await probeResource(
          best ? { ...item, url: best.url, height: best.height || item.height, width: best.width || item.width } : item,
          frame
        );
        if (gen !== generation) throw Error(tr('La pagina è cambiata'));
        for (const k of ['duration', 'width', 'height', 'size', 'frame'])
          if (probe[k] && (!item[k] || k === 'frame')) item[k] = probe[k];
        if (probe.size && !item.manifest) item.sizeEstimated = false;
        if (frame && !probe.frame) item.analysisNote = tr('Fotogramma non disponibile');
      } catch (e) {
        item.analysisNote = frame ? tr('Fotogramma non disponibile') : tr('Metadati parziali');
      }
    }
    const category = classifyMedia(item, pageMetadata.duration);
    if (category === 'main' && ctx.title) item.title = String(ctx.title).slice(0, 300);
    else delete item.title;
    item.analyzed = true;
    delete item.analysisError;
    return item;
  }
  // Crop guide operations are serialized across the preview/record
  // boundary. A recording only starts after all queued draws have been
  // superseded by a confirmed removal.
  const guideId = 'downlore-recorder-guide-' + randomUUID();
  let guideQueue = Promise.resolve(),
    guideOwner = null;
  function changeGuide(lease, rect) {
    const operation = guideQueue.then(async () => {
      if (
        rect &&
        (!lease?.valid ||
          lease !== captureLease ||
          lease.guideLocked ||
          lease.editorActive ||
          !captureAvailable() ||
          !visible ||
          viewportKind !== 'recorder')
      )
        return false;
      const wc = view?.webContents;
      if (!rect && !guideOwner) return true;
      if (!rect && guideOwner?.isDestroyed?.()) {
        guideOwner = null;
        return true;
      }
      if (!wc || wc.isDestroyed() || typeof wc.executeJavaScript !== 'function') return !guideOwner;
      if (!rect && guideOwner !== wc) {
        if (guideOwner?.isDestroyed?.()) guideOwner = null;
        return !guideOwner;
      }
      if (rect) guideOwner = wc; // also track an uncertain show, not just confirmed ones
      const result = await wc.executeJavaScript(
        '(' + String(renderGuide) + ')(' + JSON.stringify(guideId) + ',' + JSON.stringify(rect) + ')'
      );
      if (result === true && !rect) guideOwner = null;
      return result === true;
    });
    guideQueue = operation.catch(() => false);
    return operation;
  }
  // The interactive editor is hosted entirely in Downlore's trusted renderer.
  // Suspend just the browser surface, not the capture lease or its geometry.
  // The renderer displays one frozen frame of the already authorized preview.
  function canEdit(lease) {
    return !!(
      lease?.valid &&
      lease === captureLease &&
      !lease.guideLocked &&
      captureAvailable() &&
      visible &&
      viewportKind === 'recorder'
    );
  }
  async function restoreEditor(lease) {
    if (!lease?.editorActive) return true;
    lease.editorSuspended = false;
    if (lease !== captureLease || !lease.valid || !captureAvailable() || !lastRect?.visible) return false;
    const current = view;
    bounds(lastRect);
    // Native prepareRecorder is an ordered pipe round-trip, confirming that
    // the preceding show/bounds commands have been processed.
    if (current.native && current.prepareRecorder) await current.prepareRecorder();
    if (!canEdit(lease) || view !== current || !attached) return false;
    lease.editorActive = false;
    return true;
  }
  async function cropEditor(action, input) {
    if (!['begin', 'apply', 'cancel'].includes(action)) throw Error(tr('Comando ritaglio non valido.'));
    const lease = captureLease;
    if (action === 'cancel' && !lease?.editorActive) return { state: 'cancelled' };
    if (!canEdit(lease)) throw Error(tr('Il browser non è disponibile per il ritaglio.'));
    if (action === 'begin') {
      const rect = cleanGuideRect(input);
      if (!rect) throw Error(tr('Rettangolo non valido.'));
      if (lease.editorActive) throw Error(tr('Ritaglio già in corso.'));
      lease.editorActive = true;
      try {
        if (!(await changeGuide(lease, null))) throw Error(tr('Impossibile rimuovere il contorno precedente.'));
        if (!canEdit(lease) || !lease.editorActive) throw Error(tr('Sorgente non più disponibile.'));
        const current = view;
        lease.editorSuspended = true;
        if (current.native) current.hide();
        else if (attached) win.contentView.removeChildView(current);
        attached = false;
        current.webContents.setAudioMuted(true);
        if (current.native && current.prepareRecorder) await current.prepareRecorder();
        if (!canEdit(lease) || view !== current || !lease.editorSuspended) throw Error(tr('Sorgente non più disponibile.'));
        return { state: 'editing', rect };
      } catch (e) {
        if (lease.valid && lease === captureLease)
          try {
            await restoreEditor(lease);
          } catch {}
        throw e;
      }
    }
    if (!lease.editorActive) throw Error(tr('Nessuna regolazione in corso.'));
    const rect = action === 'apply' ? cleanGuideRect(input) : null;
    if (action === 'apply' && !rect) throw Error(tr('Rettangolo non valido.'));
    if (!(await restoreEditor(lease))) throw Error(tr('Ripristino browser non riuscito; riapri l’anteprima.'));
    return action === 'apply' ? { state: 'applied', rect } : { state: 'cancelled' };
  }
  function captureReason() {
    return protectedPage || pageMetadata.protected || playbackOnlySite(pageUrl)
      ? 'protected'
      : loading
        ? 'loading'
        : restarting
          ? 'restarting'
          : captureAvailable()
            ? null
            : 'unavailable';
  }
  function hasPage() {
    return !!(view && !view.webContents.isDestroyed() && pageUrl);
  }
  function captureAvailable() {
    return !!(
      !restarting &&
      view &&
      !view.webContents.isDestroyed() &&
      (!view.native || view.isDocked?.() !== false) &&
      pageUrl &&
      !playbackOnlySite(pageUrl) &&
      !loading &&
      !warning &&
      !protectedPage &&
      !pageMetadata.protected
    );
  }
  function invalidateCapture(reason) {
    const lease = captureLease;
    if (!lease || !lease.valid) return;
    lease.valid = false;
    lease.editorSuspended = false;
    lease.editorActive = false;
    // Hide only the browser surface until the Recorder closes its authorized capture.
    // Normal playback/protection mechanisms are never modified.
    hide();
    try {
      lease.onInvalid(reason);
    } catch {}
    send();
  }
  async function releaseCapture(lease = captureLease) {
    if (!lease || captureLease !== lease) return;
    lease.valid = false;
    lease.guideLocked = true;
    captureLease = null;
    // Best effort on navigation/protection: the guide also expires by itself.
    lease.editorSuspended = false;
    lease.editorActive = false;
    changeGuide(lease, null).catch(() => {});
    if (!win.isDestroyed()) {
      if (lastRect?.visible) bounds(lastRect);
      else hide();
      send();
    }
  }
  async function openCapture(onInvalid) {
    if (captureLease || !captureAvailable())
      throw Error(
        protectedPage || pageMetadata.protected || playbackOnlySite(pageUrl)
          ? tr('Riproduzione protetta: registrazione non disponibile.')
          : tr('Apri una pagina non protetta nel Media Finder e attendi il caricamento.')
      );
    if (!visible || viewportKind !== 'recorder' || !viewport) throw Error(tr('Il browser non è visibile nel pannello Recorder.'));
    // Capture the existing Downlore window with normal OS capture, then retain
    // only the known browser viewport. The WebView never leaves its dock.
    // Wait for the native host to have processed the new rectangle and to
    // re-enable its input before starting the capture lease.
    const initialView = view,
      initialGeneration = generation,
      initialViewport = JSON.stringify(viewport);
    if (view.native && view.prepareRecorder) await view.prepareRecorder();
    if (
      captureLease ||
      view !== initialView ||
      generation !== initialGeneration ||
      !captureAvailable() ||
      !visible ||
      viewportKind !== 'recorder' ||
      JSON.stringify(viewport) !== initialViewport
    )
      throw Error(tr('Il browser è cambiato durante la preparazione. Riapri l’anteprima.'));
    if (guideOwner && !(await changeGuide(null, null)))
      throw Error(tr('Impossibile rimuovere il contorno precedente. Riprova tra qualche secondo.'));
    if (
      captureLease ||
      view !== initialView ||
      generation !== initialGeneration ||
      !captureAvailable() ||
      !visible ||
      viewportKind !== 'recorder' ||
      JSON.stringify(viewport) !== initialViewport
    )
      throw Error(tr('Il browser è cambiato durante la preparazione. Riapri l’anteprima.'));
    clearHighlight();
    const content = win.getContentBounds(),
      outer = win.getBounds();
    if (!Number.isFinite(content.width) || !Number.isFinite(outer.width)) throw Error(tr('Dimensione finestra non disponibile.'));
    const handle = win.getNativeWindowHandle(),
      hwnd = (handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0))).toString();
    const lease = {
      valid: true,
      guideLocked: false,
      editorActive: false,
      editorSuspended: false,
      onInvalid,
      geometry: { viewport: { ...viewport }, content: { ...content }, outer: { ...outer } }
    };
    captureLease = lease;
    send();
    return {
      hwnd,
      geometry: lease.geometry,
      valid: () => lease.valid && captureLease === lease && captureAvailable(),
      release: () => releaseCapture(lease),
      prepareRecord: async () => {
        if (!lease.valid || captureLease !== lease) throw Error(tr('Sorgente non disponibile'));
        if (lease.editorActive) throw Error(tr('Conferma o annulla il ritaglio manuale prima di registrare.'));
        lease.guideLocked = true;
        if (!(await changeGuide(lease, null)))
          throw Error(tr('Impossibile nascondere il contorno del browser. Premi Nascondi contorno e riprova.'));
        if (!lease.valid || captureLease !== lease || !captureAvailable()) throw Error(tr('Sorgente non disponibile'));
      },
      resumeGuide: () => {
        if (lease.valid && captureLease === lease) lease.guideLocked = false;
      }
    };
  }
  win.on('resize', () => invalidateCapture('layout'));
  win.on('minimize', () => invalidateCapture('layout'));
  const scanTimer = setInterval(async () => {
    if (restarting || scanBusy || analysisBusy || captureLease || !visible || loading || protectedPage || !pageUrl) return;
    scanBusy = true;
    const gen = generation;
    try {
      const ctx = await pageVideo(null);
      if (gen !== generation || !visible || protectedPage || captureLease) return;
      let changed = false;
      for (const [k, v] of [
        ['visibleVideo', ctx?.visibleVideo === true],
        ['activeDuration', Number(ctx?.activeDuration) > 0 ? Number(ctx.activeDuration) : null]
      ]) {
        if ((pageMetadata[k] ?? null) !== v) {
          if (k === 'visibleVideo' && v && !pageMetadata.hasVideo) pageMetadata.checked = false;
          pageMetadata[k] = v;
          changed = true;
        }
      }
      if (ctx?.title && !pageMetadata.hasVideo) {
        const title = String(ctx.title).slice(0, 300);
        if (title !== pageMetadata.title) {
          pageMetadata.title = title;
          changed = true;
        }
      }
      if (changed) send();
    } catch {
    } finally {
      scanBusy = false;
    }
  }, 2500);
  scanTimer.unref?.();
  function handle(name, fn) {
    ipcMain.handle(name, async (e, ...args) => {
      if (
        e.sender.id !== win.webContents.id ||
        !e.senderFrame ||
        e.senderFrame.routingId !== win.webContents.mainFrame.routingId ||
        e.senderFrame.processId !== win.webContents.mainFrame.processId
      )
        throw Error(tr('Richiesta non autorizzata'));
      return fn(...args);
    });
  }
  handle('finder:bounds', bounds);
  handle('finder:rendering-status', renderingInfo);
  handle('finder:rendering-set', async next => {
    validateMode(next);
    if (!nativeFactory || !rendering)
      throw Error(tr('Impostazione disponibile solo per il browser integrato WebView2 di Windows.'));
    if (restarting) throw Error(tr('Riavvio del browser già in corso.'));
    if (next === renderingMode) return renderingInfo();
    if (captureLease || analysisBusy || scanBusy || loading || !canSwitch())
      throw Error(tr('Chiudi l’anteprima e attendi la fine delle operazioni prima di cambiare rendering.'));
    if (next === 'software' && (protectedPage || pageMetadata.protected || playbackOnlySite(pageUrl)))
      throw Error(tr('Apri una pagina non protetta prima di attivare il rendering software.'));
    const previous = renderingMode,
      url = pageUrl,
      oldView = view;
    let oldReleased = false;
    restarting = true;
    hide();
    generation++;
    items.clear();
    byUrl.clear();
    pageMetadata = {};
    warning = '';
    send();
    try {
      if (oldView && !oldView.webContents.isDestroyed()) await oldView.shutdownForRestart();
      oldReleased = true;
      view = null;
      guideOwner = null;
      renderingMode = next;
      if (url) {
        ensure();
        loading = true;
        await view.webContents.loadURL(url);
      }
      rendering.set(next);
    } catch (e) {
      // Restore the previous preference. Only reopen if the old host confirmed
      // release; never compete with a still-running runtime for the profile.
      const failed = view;
      view = null;
      renderingMode = previous;
      loading = false;
      if (oldReleased && failed && !failed.webContents.isDestroyed()) {
        try {
          await failed.shutdownForRestart();
        } catch {
          oldReleased = false;
        }
      }
      if (oldReleased && url) {
        try {
          ensure();
          loading = true;
          await view.webContents.loadURL(url);
        } catch {
          loading = false;
        }
      }
      warning = tr('Cambio rendering non riuscito: {0}', e.message);
      throw Error(warning);
    } finally {
      restarting = false;
      if (lastRect?.visible && view && !view.webContents.isDestroyed()) bounds(lastRect);
      send();
    }
    return renderingInfo();
  });
  handle('finder:crop-edit', cropEditor);
  handle('finder:crop-guide', async input => {
    const r = cleanGuideRect(input),
      lease = captureLease;
    if (r && (!lease?.valid || lease.guideLocked || lease.editorActive || !captureAvailable())) return false;
    return changeGuide(lease, r);
  });
  // Two-phase keyboard hand-off: acquire, let the local renderer focus its
  // input, then commit. Serialize native commands so a late release cannot
  // undo a newer request. The native watchdog restores input if IPC is lost.
  let addressSequence = 0,
    addressQueue = Promise.resolve(),
    addressHeld = null;
  const addressAllowed = () =>
    !win.isDestroyed() && !restarting && !captureLease && lastRect?.kind !== 'recorder' && lastRect?.visible !== false;
  function focusAddress() {
    win.focus?.();
    win.webContents.focus?.();
  }
  handle('finder:address', action => {
    if (action !== true && action !== false && action !== 'commit') return false;
    const seq = ++addressSequence;
    const task = addressQueue.then(async () => {
      if (seq !== addressSequence) return false;
      if (action !== true) {
        const held = addressHeld;
        addressHeld = null;
        const native = held?.native || (view?.native ? view : null);
        await native?.addressEditing?.(false);
        if (action === 'commit' && held && seq === addressSequence && addressAllowed()) {
          focusAddress();
          return true;
        }
        return action === false;
      }
      if (!addressAllowed()) return false;
      const native = view?.native ? view : null;
      try {
        await native?.addressEditing?.(true);
        if (seq !== addressSequence || !addressAllowed()) {
          await native?.addressEditing?.(false);
          addressHeld = null;
          return false;
        }
        addressHeld = { native };
        focusAddress();
        return true;
      } catch (e) {
        addressHeld = null;
        try {
          await native?.addressEditing?.(false);
        } catch {}
        throw e;
      }
    });
    addressQueue = task.catch(() => {});
    return task;
  });
  handle('finder:interact', async () => {
    if (captureLease?.editorActive || !visible || viewportKind !== 'recorder' || !hasPage()) return false;
    if (view.native) return (await view.focusBrowser?.()) === true;
    view.webContents.focus?.();
    return true;
  });
  handle('finder:workspace', async () => {
    if (captureLease) return false;
    if (!win.isMaximized?.() && win.maximize) {
      win.maximize();
      await new Promise(r => setTimeout(r, 220));
    }
    return true;
  });
  handle('finder:scroll', async direction => {
    if (
      captureLease?.editorActive ||
      !captureAvailable() ||
      !visible ||
      viewportKind !== 'recorder' ||
      ![-1, 1].includes(direction)
    )
      return false;
    const wc = view?.webContents;
    if (!wc?.executeJavaScript) return false;
    return (
      (await wc.executeJavaScript(
        '(()=>{const e=document.scrollingElement;if(!e||e.scrollWidth<=e.clientWidth)return false;const before=e.scrollLeft;e.scrollBy({left:' +
          String(direction * 400) +
          ',behavior:"instant"});return e.scrollLeft!==before})()'
      )) === true
    );
  });
  handle('finder:players', async () => {
    const lease = captureLease,
      wc = view?.webContents,
      gen = generation;
    if (!lease?.valid || lease.editorActive || !captureAvailable() || !wc?.executeJavaScript) return { players: [], partial: 0 };
    const data = await wc.executeJavaScript('(' + String(visiblePlayers) + ')()');
    if (lease !== captureLease || !lease.valid || gen !== generation || !captureAvailable()) return { players: [], partial: 0 };
    return cleanPlayers(data);
  });
  handle('finder:nav', async (action, input) => {
    if (restarting) throw Error(tr('Attendi il riavvio del browser.'));
    if (captureLease) throw Error(tr('Chiudi la sorgente Browser integrato dal Recorder prima di navigare.'));
    if (action === 'clear') {
      reset(false);
      return;
    }
    if (action === 'viewer') {
      if (nativeFactory) throw Error(tr('WebView2 è già il browser integrato'));
      const url = valid(input || pageUrl);
      return openViewer(url);
    }
    if (action === 'external') {
      if (!pageUrl) throw Error(tr('Nessuna pagina aperta'));
      return shell.openExternal(valid(pageUrl));
    }
    if (action === 'clear-session') {
      if (nativeFactory) {
        if (!view) return;
        hide();
        await view.clearData();
        pageUrl = '';
        pageTitle = '';
        reset();
        return;
      }
      if (!browserSession) return;
      hide();
      if (view && !view.webContents.isDestroyed()) view.webContents.close();
      view = null;
      generation++;
      requests.clear();
      await browserSession.clearStorageData();
      await browserSession.clearCache();
      flushCookies();
      pageUrl = '';
      pageTitle = '';
      reset();
      return;
    }
    const wasDead = !view || view.webContents.isDestroyed();
    ensure();
    const wc = view.webContents;
    if (action === 'go') {
      const url = valid(input);
      warning = '';
      pageUrl = url;
      pageTitle = '';
      loading = true;
      reset();
      if (lastRect?.visible) bounds(lastRect);
      try {
        await wc.loadURL(url);
      } catch (e) {
        loading = false;
        if (!/ERR_ABORTED/.test(e.message)) {
          warning = e.message;
          send();
        }
      }
    } else if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload' && pageUrl) {
      if (wasDead || (view.native && view.renderingStatus && !view.renderingStatus().confirmedMode)) {
        try {
          if (lastRect?.visible) bounds(lastRect);
          loading = true;
          await wc.loadURL(pageUrl);
        } catch (e) {
          loading = false;
          warning = e.message;
        }
      } else wc.reload();
    } else if (action === 'stop') wc.stop();
    send();
  });
  handle('finder:hover', async id => {
    if (!id) {
      clearHighlight();
      return;
    }
    if (captureLease || !visible || protectedPage || pageMetadata.protected) return {};
    const item =
      typeof id === 'string' && id.startsWith('page-link-') ? (pageItem()?.id === id ? pageItem() : null) : items.get(id);
    if (!item) return {};
    const token = ++hoverSequence;
    try {
      return await pageVideo(item, true, token);
    } catch {
      return {};
    }
  });
  handle('finder:analyze', async (id, frame = false, automatic = false) => {
    if (restarting) throw Error(tr('Attendi il riavvio del browser.'));
    if (captureLease) throw Error(tr('Chiudi la sorgente Browser integrato dal Recorder prima di analizzare i media.'));
    if (protectedPage || pageMetadata.protected) throw Error(tr('Acquisizione diretta disabilitata per questa pagina'));
    if (analysisBusy) throw Error(tr('Analisi già in corso'));
    const gen = generation;
    const priority = i =>
      (i.adHint ? 100 : 0) + (i.parentId ? 30 : 0) + (i.manifest ? 0 : 10) + (/master|playlist|index/i.test(i.name) ? -5 : 0);
    const selected =
      typeof id === 'string' && id.startsWith('page-link-')
        ? []
        : id
          ? [items.get(id)].filter(Boolean)
          : [...items.values()]
              .filter(
                i => !i.parentId && (automatic ? !i.analyzed && !i.adHint : !i.analyzed || !i.duration || (!i.adHint && !i.frame))
              )
              .sort(
                (a, b) =>
                  priority(a) - priority(b) || (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0)
              )
              .slice(0, automatic ? 2 : 12);
    analysisBusy = true;
    try {
      if ((!pageMetadata.checked || (typeof id === 'string' && id.startsWith('page-link-') && !automatic)) && pageUrl) {
        const target = pageUrl;
        pageMetadata.checked = true;
        pageMetadata.analyzing = true;
        send();
        try {
          const ctx = await pageVideo(null);
          if (gen !== generation) return;
          if (ctx?.visibleVideo) {
            pageMetadata.visibleVideo = true;
            if (Number(ctx.activeDuration) > 0) pageMetadata.activeDuration = ctx.activeDuration;
          }
          if (Number(ctx?.pageDuration) > 0) pageMetadata.duration = ctx.pageDuration;
          if (ctx?.title) pageMetadata.title = String(ctx.title).slice(0, 300);
          send();
        } catch {}
        try {
          const data = await probePage(youtubePage(target) || target);
          if (gen !== generation) return;
          for (const k of ['duration', 'height', 'size', 'sizeEstimated', 'title', 'protected', 'hasVideo', 'live'])
            if (data[k] != null) pageMetadata[k] = data[k];
        } catch {
          if (gen === generation) pageMetadata.note = tr('Metadati della pagina non disponibili');
        } finally {
          if (gen === generation) {
            pageMetadata.analyzing = false;
            send();
          }
        }
        if (pageMetadata.protected) {
          markProtected();
          return;
        }
        if (gen !== generation) return;
      }
      for (const item of selected) {
        if (gen !== generation) break;
        if (!id && automatic && item.analyzed) continue;
        item.analyzing = true;
        send();
        try {
          await analyzeOne(item, Boolean((frame && !item.adHint) || (id && frame)), gen);
        } catch (e) {
          if (gen === generation) {
            item.analysisError = e.message;
            item.analyzed = true;
          }
        } finally {
          item.analyzing = false;
          if (gen === generation) send();
        }
      }
    } finally {
      analysisBusy = false;
    }
  });
  handle('finder:use', async id => {
    if (restarting) throw Error(tr('Attendi il riavvio del browser.'));
    if (captureLease) throw Error(tr('Chiudi la sorgente Browser integrato dal Recorder prima di analizzare i media.'));
    if (protectedPage || pageMetadata.protected) throw Error(tr('Acquisizione diretta disabilitata per questa pagina'));
    if (typeof id === 'string' && id.startsWith('page-link-')) {
      const p = pageItem();
      if (!p || p.id !== id) throw Error(tr('Il video non è più disponibile.'));
      return { url: p.url, title: p.title, source: p.label, duration: p.duration, expectedHeight: p.height };
    }
    let item = items.get(id);
    if (!item) throw Error(tr('Risorsa non più disponibile'));
    const gen = generation;
    // Resolve only actual manifest relationships, never filename guesses.
    if (item.kind === 'hls' && !item.parentId && !item.master) {
      const candidates = [...items.values()]
        .filter(i => i.kind === 'hls' && i.id !== item.id && i.host === item.host && !i.analyzed)
        .sort((a, b) => Number(/master|playlist|index/i.test(b.name)) - Number(/master|playlist|index/i.test(a.name)))
        .slice(0, 4);
      for (const candidate of candidates) {
        try {
          await analyzeOne(candidate, false, gen);
        } catch {}
        if (gen !== generation) throw Error(tr('La pagina è cambiata'));
        if (item.parentId) break;
      }
    }
    const seen = new Set();
    while (item.parentId && items.has(item.parentId) && !seen.has(item.id)) {
      seen.add(item.id);
      item = items.get(item.parentId);
    }
    if (item.manifest) {
      await analyzeOne(item, false, gen, true);
      if (gen !== generation || !items.has(id)) throw Error(tr('La pagina è cambiata'));
      schedule();
    }
    return {
      url: item.url,
      title: item.title || item.name,
      source: item.label,
      duration: item.duration || null,
      expectedHeight: item.height || null
    };
  });
  win.on('close', flushCookies);
  win.on('closed', () => {
    clearInterval(scanTimer);
    invalidateCapture('source');
    releaseCapture().catch(() => {});
    flushCookies();
    if (flush) clearTimeout(flush);
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
    for (const name of [
      'finder:bounds',
      'finder:rendering-status',
      'finder:rendering-set',
      'finder:crop-guide',
      'finder:crop-edit',
      'finder:nav',
      'finder:use',
      'finder:analyze',
      'finder:hover',
      'finder:address',
      'finder:interact',
      'finder:workspace',
      'finder:players',
      'finder:scroll'
    ])
      ipcMain.removeHandler(name);
  });
  return { captureAvailable, captureReason, hasPage, openCapture };
}
module.exports = { installFinder };
