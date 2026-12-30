const assert = require('node:assert/strict'),
  { EventEmitter } = require('node:events'),
  Module = require('node:module');
const handlers = new Map(),
  hooks = {},
  sent = [];
let remoteWC = null,
  attached = false,
  lastBounds = null,
  remoteClosed = false,
  openedExternal = '',
  openedViewer = '',
  cookieFlushes = 0;
const frame = { processId: 1, routingId: 2 };
const wc = { id: 1, mainFrame: frame, send: (event, state) => sent.push(state), getZoomFactor: () => 1 };
class MockView {
  constructor(options) {
    assert(options.webPreferences.sandbox);
    assert.equal(options.webPreferences.nodeIntegration, false);
    assert.equal(options.webPreferences.contextIsolation, true);
    assert(!options.webPreferences.preload);
    remoteWC = new EventEmitter();
    Object.assign(remoteWC, {
      id: 5,
      isDestroyed: () => false,
      loadURL: async url => {
        remoteWC.emit('did-start-navigation', {}, url, false, true);
        remoteWC.emit('did-navigate', {}, url);
      },
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      setWindowOpenHandler: () => {},
      setAudioMuted: () => {},
      close: () => {
        remoteClosed = true;
      }
    });
    this.webContents = remoteWC;
  }
  setBackgroundColor() {}
  setBounds(b) {
    lastBounds = b;
  }
}
const ses = new EventEmitter();
Object.assign(ses, {
  cookies: {
    flushStore: async () => {
      cookieFlushes++;
    }
  },
  flushStorageData: () => {},
  clearStorageData: async () => {},
  clearCache: async () => {},
  setPermissionRequestHandler: fn => (hooks.permission = fn),
  setPermissionCheckHandler: fn => (hooks.check = fn),
  webRequest: {
    onBeforeRequest: (_f, fn) => (hooks.before = fn),
    onHeadersReceived: (_f, fn) => (hooks.headers = fn),
    onCompleted: (_f, fn) => (hooks.completed = fn),
    onErrorOccurred: (_f, fn) => (hooks.error = fn)
  }
});
const electron = {
  shell: {
    openExternal: async url => {
      openedExternal = url;
    }
  },
  WebContentsView: MockView,
  session: {
    fromPartition: name => {
      assert.equal(name, 'persist:downlore-finder-v1');
      return ses;
    }
  },
  ipcMain: { handle: (n, fn) => handlers.set(n, fn), removeHandler: n => handlers.delete(n) }
};
const original = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return electron;
  return original.call(this, name, ...args);
};
const { installFinder } = require('../finder-main');
Module._load = original;
const win = new EventEmitter();
Object.assign(win, {
  webContents: wc,
  isDestroyed: () => false,
  getContentBounds: () => ({ width: 1180, height: 850 }),
  contentView: {
    addChildView: () => {
      attached = true;
    },
    removeChildView: () => {
      attached = false;
    }
  }
});
installFinder(
  win,
  async () => ({ duration: 20, width: 1920, height: 1080, size: 2000000, frame: 'data:image/jpeg;base64,/9g=' }),
  async () => ({}),
  async url => {
    openedViewer = url;
    return { reused: false };
  }
);
const call = (name, ...args) => handlers.get('finder:' + name)({ sender: wc, senderFrame: frame }, ...args);
const sleep = () => new Promise(r => setTimeout(r, 220));
(async () => {
  await call('bounds', { visible: true, x: 235, y: 200, width: 560, height: 500 });
  assert.equal(attached, false);
  await call('nav', 'go', 'https://example.com/video');
  assert.equal(attached, true);
  assert.equal(lastBounds.width, 560);
  assert.equal(hooks.check(), false);
  let permission;
  hooks.permission(null, 'media', x => (permission = x));
  assert.equal(permission, false);
  await assert.rejects(handlers.get('finder:nav')({ sender: { id: 5 }, senderFrame: frame }, 'clear'), /autorizzata/);
  const data = {
    id: 100,
    webContentsId: 5,
    url: 'https://cdn.example/video.mp4',
    method: 'GET',
    statusCode: 206,
    responseHeaders: { 'content-type': ['video/mp4'] }
  };
  hooks.before(data, () => {});
  hooks.headers(data, () => {});
  hooks.headers(data, () => {});
  await sleep();
  const items = sent.at(-1).items;
  assert.equal(items.length, 1);
  const vm = require('node:vm');
  let overlay = null;
  const video = {
    currentSrc: data.url,
    src: data.url,
    poster: '',
    duration: 20,
    videoWidth: 1920,
    videoHeight: 1080,
    getBoundingClientRect: () => ({ left: 10, top: 15, width: 320, height: 180, bottom: 195, right: 330 })
  };
  let videos = [video];
  function element() {
    return {
      style: {},
      dataset: {},
      append() {},
      remove() {
        if (overlay === this) overlay = null;
      }
    };
  }
  const context = vm.createContext({
    document: {
      title: 'Test video',
      getElementById: () => overlay,
      querySelectorAll: () => videos,
      querySelector: () => null,
      createElement: element,
      documentElement: { append: e => (overlay = e) }
    },
    innerWidth: 1000,
    innerHeight: 500,
    getComputedStyle: () => ({ visibility: 'visible' }),
    setTimeout: () => 0
  });
  remoteWC.executeJavaScript = async js => vm.runInContext(js, context);
  const id = items[0].id;
  const matched = await call('hover', id);
  assert(matched.matched);
  assert(overlay);
  assert.equal(overlay.style.pointerEvents, 'none');
  await call('hover', null);
  assert.equal(overlay, null);
  video.currentSrc = video.src = 'blob:example';
  const guessed = await call('hover', id);
  assert(!guessed.matched && guessed.likely);
  await call('hover', null);
  videos = [video, { ...video }];
  const unclear = await call('hover', id);
  assert(!unclear.likely);
  assert.equal(overlay, null);
  videos = [video];
  video.src = video.currentSrc = data.url;
  await call('analyze', id, true);
  const analyzed = sent.at(-1).items.find(x => x.id === id);
  assert.equal(analyzed.duration, 20);
  assert.equal(analyzed.height, 1080);
  assert.equal(analyzed.size, 2000000);
  assert(analyzed.frame);
  const ad = { ...data, id: 102, url: 'https://pubads.g.doubleclick.net/preroll.mp4' },
    next = { ...data, id: 103, url: 'https://cdn.example/feature.mp4' };
  for (const entry of [ad, next]) {
    hooks.before(entry, () => {});
    hooks.headers(entry, () => {});
  }
  await sleep();
  await call('analyze', null, true, true);
  const autoItems = sent.at(-1).items;
  assert(autoItems.find(x => x.url === next.url).frame);
  assert(!autoItems.find(x => x.url === ad.url).analyzed);
  assert.equal(autoItems.find(x => x.url === ad.url).category, 'ad');

  assert.equal((await call('use', items[0].id)).url, data.url);
  hooks.permission(null, 'mediaKeySystem', x => (permission = x));
  assert.equal(permission, true);
  assert.equal(sent.at(-1).items.length, 0);
  assert(sent.at(-1).protectedPage);
  await assert.rejects(call('use', items[0].id), /disabilitata/);
  await assert.rejects(call('analyze', null, true, true), /disabilitata/);
  await call('nav', 'clear');
  assert(sent.at(-1).protectedPage);
  assert.equal(sent.at(-1).items.length, 0);
  await call('nav', 'external');
  assert.equal(openedExternal, 'https://example.com/video');
  await call('nav', 'viewer', 'https://example.com/program');
  assert.equal(openedViewer, 'https://example.com/program');
  assert(sent.at(-1).protectedPage);
  await assert.rejects(call('nav', 'viewer', 'file:///c:/test'), /non valido/);
  await call('nav', 'go', 'https://example.com/other');
  const late = { ...data, id: 101, url: 'https://cdn.example/old.mp4' };
  hooks.before(late, () => {});
  await call('nav', 'go', 'https://example.com/next');
  hooks.headers(late, () => {});
  await sleep();
  assert.equal(sent.at(-1).items.length, 0);
  await call('bounds', { visible: false });
  assert.equal(attached, false);
  win.emit('closed');
  assert.equal(remoteClosed, true);
  assert(cookieFlushes > 0);
  assert.equal(handlers.size, 0);
  console.log(
    'PASS: persistent isolated profile, normal EME permission, DRM capture lock, external browser, Media Finder navigation, capture deduplication, navigation reset, source use, hover exact/probable/ambiguous, metadata, hide and cleanup'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
