const $ = id => document.getElementById(id);
let dir = '',
  jobs = [],
  archive = [],
  history = [],
  trash = [],
  running = false,
  stop = false,
  busy = true,
  batch = [],
  started = 0,
  report = null,
  archiveIndex = 0,
  ready = false,
  starting = true,
  pendingBatch = null,
  pumpBatch = null;
const jobPolicy = window.DownloadPolicy,
  redactReport = window.PublicReport.redact;
const fields = ['preset', 'quality', 'subs', 'retries', 'networkWait', 'parallel', 'from', 'to', 'remove', 'auto', 'channel'],
  active = new Set(),
  PAGE_SIZE = 20;
const clean = ({
  id,
  workId,
  url,
  local,
  title,
  duration,
  thumbnail,
  source,
  status,
  result,
  error,
  clip,
  clips,
  clipPreset,
  clipQuality,
  expectedHeight,
  width,
  height,
  warning,
  archivedAt,
  overrides,
  attempts,
  outputDuration,
  outputBytes,
  videoCodec,
  audioCodec,
  container,
  operation,
  remoteCut,
  effectiveDir,
  effectivePreset,
  effectiveQuality,
  lastProgress,
  interruption,
  resumeWarning,
  cut,
  needsFull,
  waitFor,
  sourceDuration,
  edit
}) => ({
  id,
  workId,
  url,
  local,
  title,
  duration,
  thumbnail,
  source,
  status,
  result,
  error,
  clip,
  clips,
  clipPreset,
  clipQuality,
  expectedHeight,
  width,
  height,
  warning,
  archivedAt,
  overrides: jobPolicy.normalize(overrides),
  attempts,
  outputDuration,
  outputBytes,
  videoCodec,
  audioCodec,
  container,
  operation,
  remoteCut,
  effectiveDir,
  effectivePreset,
  effectiveQuality,
  lastProgress,
  interruption,
  resumeWarning,
  cut,
  needsFull,
  waitFor,
  sourceDuration,
  edit
});
function settings() {
  const values = Object.fromEntries(fields.map(k => [k, $(k).type === 'checkbox' ? $(k).checked : $(k).value]));
  values.retries = String(jobPolicy.countRetries(values.retries === '' ? 2 : values.retries));
  values.networkWait = jobPolicy.networkWait(values.networkWait);
  return values;
}
function save() {
  if (!ready) return Promise.resolve(false);
  return api
    .settings({
      ...settings(),
      dir,
      jobs: jobs.map(clean),
      archive: archive.map(clean),
      draft: $('urls').value,
      history,
      trash,
      report
    })
    .then(() => true)
    .catch(e => {
      $('status').textContent = tr('Salvataggio non riuscito: {0}', e.message);
      console.error(e);
      return false;
    });
}
function urls() {
  return extract($('urls').value);
}
function remember() {
  history = [...new Set([...history, ...urls()])];
  save();
}
$('urls').oninput = remember;
const titleOf = j => j.title || (j.local ? j.local.split(/[\\/]/).pop() : j.url) || tr('Video');
const isExtract = j => !!(j.clip || j.clips);
function sourceOf(j) {
  if (j.clips) return tr('File unico da {0} intervalli', j.clips.length);
  if (j.clip) return tr('Estratto');
  if (j.local) return tr('File locale');
  try {
    return j.source || new URL(j.url).hostname.replace(/^www\./, '');
  } catch {
    return 'Web';
  }
}
function add(items) {
  if (running) return;
  for (let x of items) {
    if (x.url) history = [...new Set([...history, x.url])];
    if (!isExtract(x) && jobs.some(j => !isExtract(j) && (j.local || j.url) === (x.local || x.url))) continue;
    jobs.push({ ...x, id: crypto.randomUUID(), status: 'In attesa' });
  }
  render();
  save();
}
function archiveJobs(items) {
  const ids = new Set(items.map(j => j.id));
  for (let j of items)
    if (!archive.some(x => x.id === j.id)) archive.unshift({ ...clean(j), archivedAt: j.archivedAt || new Date().toISOString() });
  jobs = jobs.filter(j => !ids.has(j.id));
}
function button(text, fn, title) {
  let b = document.createElement('button');
  b.textContent = text;
  b.title = title || text;
  b.onclick = fn;
  return b;
}
let optionsJob = null,
  optionsDir = '',
  selectedId = null,
  queueFilter = 'all';
const filterButtons = [...document.querySelectorAll('[data-filter]')];
const inspectorFields = ['jobPreset', 'jobQuality', 'jobSubs', 'jobPriority', 'jobFolder', 'jobFolderReset', 'jobOptionsReset'];
const queueLocked = () => running || busy || !ready;
function optionHint() {
  const base = optionsJob;
  if (!base) return;
  const q = $('jobQuality').value || base.clipQuality || $('quality').value,
    p = $('jobPreset').value || base.clipPreset || $('preset').value;
  $('jobFolderText').textContent = optionsDir || tr('Come la coda');
  $('jobOptionsHint').textContent =
    (jobPolicy.labels[p] || p) +
    ' · ' +
    (base.local
      ? tr('File locale: qualità e sottotitoli non modificano la sorgente.')
      : q === 'best'
        ? tr('Massima qualità')
        : q + 'p max') +
    (isExtract(base) ? ' · ' + tr('I punti IN/OUT restano invariati.') : '');
}
// The inspector follows the selected row. During a batch it stays readable,
// but the saved options are locked exactly like the rest of the queue.
function fillInspector() {
  const j = jobs.find(x => x.id === selectedId) || null;
  optionsJob = j;
  $('jobInspector').hidden = !j;
  if (!j) return;
  const o = jobPolicy.normalize(j.overrides);
  optionsDir = o.dir || '';
  $('jobOptionsTitle').textContent = titleOf(j);
  $('jobPreset').value = o.preset || '';
  $('jobQuality').value = o.quality || '';
  $('jobSubs').value = typeof o.subs === 'boolean' ? (o.subs ? 'yes' : 'no') : '';
  $('jobPriority').value = o.priority || 'normal';
  optionHint();
  lockInspector();
  inspectorState(j);
  paintFullNotice(j);
}
function lockInspector() {
  const locked = queueLocked();
  for (const id of inspectorFields) $(id).disabled = locked;
  if (!locked && optionsJob?.local) $('jobQuality').disabled = $('jobSubs').disabled = true;
}
// One transfer for all the extracts of the same video, only after a yes.
const fullGroup = j => jobs.filter(x => isExtract(x) && x.needsFull && x.url === j.url && !x.waitFor);
function paintFullNotice(j) {
  const show = !!(j.needsFull && j.url);
  $('fullNotice').hidden = !show;
  if (!show) return;
  const n = fullGroup(j).length,
    size = j.needsFull.bytes ? Math.round(j.needsFull.bytes / 1048576) : 0,
    facts = [
      size
        ? tr('circa {0}', size >= 1024 ? I18n.decimal((size / 1024).toFixed(1)) + ' GB' : size + ' MB')
        : tr('dimensione non dichiarata dal sito'),
      Number.isFinite(j.sourceDuration) ? tr('durata {0}', timecode(j.sourceDuration).slice(0, 8)) : ''
    ]
      .filter(Boolean)
      .join(', ');
  $('fullNoticeText').textContent = tr(
    'Questo sito non permette di scaricare solo la parte scelta. Downlore può scaricare una volta il video completo ({0}) e ricavarne {1}. Il video completo resta nella cartella di destinazione.',
    facts,
    n === 1 ? tr('l’estratto') : tr('i {0} estratti', n)
  );
}
function approveFull() {
  const j = optionsJob;
  if (!j?.needsFull || queueLocked()) return;
  const group = fullGroup(j),
    config = jobPolicy.resolve(settings(), j),
    o = jobPolicy.normalize(j.overrides);
  const full = {
    id: crypto.randomUUID(),
    url: j.url,
    title: tr('Video completo: {0}', titleOf(j).replace(/ - \d{2,3}(?: - .*)?$/, '')),
    status: 'In attesa',
    thumbnail: j.thumbnail,
    overrides: jobPolicy.normalize({
      preset: 'original',
      quality: config.quality,
      subs: false,
      dir: o.dir,
      priority: o.priority
    }),
    expectedHeight: j.expectedHeight
  };
  for (const x of group)
    Object.assign(x, { waitFor: full.id, needsFull: undefined, status: 'In attesa', error: '', interruption: '' });
  jobs.splice(jobs.indexOf(group[0]), 0, full);
  selectedId = full.id;
  render();
  return startJobs([full]);
}
$('fullApprove').onclick = approveFull;
// Extracts continue as ordinary local cuts of the finished file.
function releaseExtracts(full) {
  const ready = jobs.filter(x => x.waitFor === full.id);
  for (const x of ready) {
    x.local = full.result;
    x.waitFor = x.url = x.workId = undefined;
  }
  return ready;
}
function checkWaiting() {
  for (const x of jobs.filter(x => x.waitFor && !jobs.some(f => f.id === x.waitFor))) {
    const done = archive.find(f => f.id === x.waitFor && f.status === 'Completato' && f.result);
    if (done) releaseExtracts(done);
    else
      Object.assign(x, {
        waitFor: undefined,
        needsFull: { bytes: null },
        status: 'Errore',
        error: tr('Serve il video completo per ricavare questo estratto.')
      });
  }
}
function inspectorState(j) {
  if (j.id !== selectedId || !j.state) return;
  const label = $('jobOptionsState');
  label.textContent = [j.state.textContent, j.pctLabel.textContent].filter(Boolean).join(' ');
  label.style.color = j.state.style.color;
}
function selectJob(j) {
  selectedId = j.id;
  for (const x of jobs)
    if (x.row) {
      x.row.className = 'job' + (x.id === selectedId ? ' selected' : '');
      x.pick.setAttribute('aria-pressed', String(x.id === selectedId));
    }
  fillInspector();
}
function saveJobOptions() {
  const j = optionsJob;
  if (!j || queueLocked() || !jobs.includes(j)) return;
  const overrides = jobPolicy.normalize({
    preset: $('jobPreset').value,
    quality: $('jobQuality').value,
    subs: $('jobSubs').value === '' ? undefined : $('jobSubs').value === 'yes',
    priority: $('jobPriority').value,
    dir: optionsDir
  });
  if (isExtract(j) && (j.local || j.clips) && jobPolicy.resolve(settings(), { ...j, overrides }).preset === 'original') {
    $('jobPreset').value = jobPolicy.normalize(j.overrides).preset || '';
    $('jobOptionsHint').textContent = tr(
      'Per un estratto scegli un formato di esportazione. Il formato precedente resta attivo.'
    );
    return;
  }
  j.overrides = overrides;
  render();
  save();
}
$('jobPreset').onchange = $('jobQuality').onchange = $('jobSubs').onchange = $('jobPriority').onchange = saveJobOptions;
$('jobOptionsReset').onclick = () => {
  if (!optionsJob || queueLocked()) return;
  optionsDir = '';
  $('jobPreset').value = $('jobQuality').value = $('jobSubs').value = '';
  $('jobPriority').value = 'normal';
  saveJobOptions();
};
$('jobFolder').onclick = async () => {
  const j = optionsJob;
  if (!j || queueLocked()) return;
  try {
    const selected = await api.folder();
    if (selected && optionsJob === j) {
      optionsDir = selected;
      saveJobOptions();
    }
  } catch (e) {
    $('jobOptionsHint').textContent = e.message;
  }
};
$('jobFolderReset').onclick = () => {
  if (!optionsJob || queueLocked()) return;
  optionsDir = '';
  saveJobOptions();
};
function filterOf(j) {
  return j.status === 'In corso'
    ? 'active'
    : j.status === 'In pausa'
      ? 'paused'
      : j.status === 'In attesa'
        ? 'waiting'
        : ['Errore', 'Interrotto', 'Annullato'].includes(j.status)
          ? 'retry'
          : 'done';
}
function applyFilter() {
  let visible = 0;
  const count = { all: jobs.length };
  for (const j of jobs) {
    const k = filterOf(j);
    count[k] = (count[k] || 0) + 1;
    const show = queueFilter === 'all' || queueFilter === k;
    if (show) visible++;
    if (j.row) j.row.hidden = !show;
  }
  for (const b of filterButtons) {
    const k = b.dataset.filter,
      on = k === queueFilter;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.lastElementChild.textContent = count[k] || 0;
  }
  $('filterEmpty').hidden = !jobs.length || visible > 0;
}
for (const b of filterButtons)
  b.onclick = () => {
    queueFilter = b.dataset.filter;
    applyFilter();
  };
function jobTag(j) {
  const o = jobPolicy.normalize(j.overrides),
    labels = [];
  if (o.priority) labels.push(o.priority === 'high' ? tr('Priorità alta') : tr('Priorità bassa'));
  if (o.preset) labels.push(jobPolicy.labels[o.preset]);
  if (o.quality && !j.local) labels.push(o.quality === 'best' ? tr('Massima') : o.quality + 'p');
  if (o.dir) labels.push(tr('Cartella dedicata'));
  if (typeof o.subs === 'boolean' && !j.local) labels.push(o.subs ? tr('Sottotitoli') : tr('Senza sottotitoli'));
  return labels.length ? ' · ' + labels.join(' · ') : '';
}
function outputInfo(j) {
  const lines = [];
  if (j.width && j.height) lines.push(tr('Risoluzione: {0} × {1}', j.width, j.height));
  if (Number.isFinite(j.outputDuration)) lines.push(tr('Durata: {0}', timecode(j.outputDuration)));
  if (Number.isFinite(j.outputBytes))
    lines.push(tr('Dimensione: {0} MiB ({1} B)', (j.outputBytes / 1048576).toFixed(2), j.outputBytes));
  if (j.container) lines.push(tr('Contenitore: {0}', j.container));
  if (j.videoCodec || j.audioCodec) lines.push(tr('Codec: {0}', [j.videoCodec, j.audioCodec].filter(Boolean).join(' / ')));
  if (j.operation)
    lines.push(
      tr(
        'Operazione finale: {0}',
        { original: tr('Originale'), remux: tr('Remux senza ricodifica finale'), transcode: tr('Conversione con ricodifica') }[
          j.operation
        ] || j.operation
      )
    );
  if (j.cut) lines.push(...(window.ClipCut?.lines(j.cut) || []));
  if (j.remoteCut)
    lines.push(
      tr('Intervallo elaborato dal motore di download; l’operazione finale non descrive eventuali ricodifiche del taglio remoto.')
    );
  if (j.attempts) lines.push(tr('Tentativi Downlore: {0}', j.attempts));
  if (j.resumeWarning) lines.push(tr('ATTENZIONE: {0}', j.resumeWarning));
  return lines.join('\n');
}
function syncControls() {
  const locked = running || busy || !ready;
  const draftEditable = !running && (!busy || starting);
  const canQueue = ready && draftEditable;
  $('startupHint').hidden = !starting && ready;
  $('startupHint').textContent = starting
    ? ready
      ? tr('Motore in preparazione…')
      : tr('Ripristino coda…')
    : tr('Coda non disponibile');
  for (let id of [
    'add',
    'inspect',
    'local',
    'imp',
    'folder',
    'clear',
    'undo',
    'start',
    'update',
    'rollback',
    'openClip',
    'openOnline',
    'proxyOnline',
    'restoreLinks'
  ])
    $(id).disabled = locked;
  for (let k of fields) $(k).disabled = locked;
  $('urls').disabled = !draftEditable;
  $('add').disabled = !canQueue;
  $('stop').disabled = !running;
  $('openDestination').disabled = !dir;
  $('openBatchFolder').disabled = !report?.dir;
  $('openReportFolder').disabled = !report?.dir;
  $('queueCount').textContent = jobs.length;
  $('queueLabel').textContent = jobs.length;
  $('archiveCount').textContent = archive.length;
  $('undo').disabled = locked || !trash.length;
  $('clear').disabled = locked || !jobs.length;
  for (let b of document.querySelectorAll('.jobActions button,.archiveActions button'))
    b.disabled = locked || b.dataset.unavailable === 'yes';
  for (const j of jobs) {
    syncJobAction(j);
    syncRemove(j);
  }
  if (optionsJob) lockInspector();
  if (typeof refreshClip === 'function') refreshClip();
  if (typeof scheduleAuto === 'function') scheduleAuto();
}
function syncJobAction(j) {
  const b = j.action;
  if (!b) return;
  const paused = j.status === 'In pausa',
    inProgress = j.status === 'In corso',
    retry = ['Errore', 'Interrotto', 'Annullato'].includes(j.status);
  const canPause = inProgress && j.canPause && !j.pausePending && !stop && !!j.runId;
  const canResume = paused && !j.runId && (!running || (!stop && batch.includes(j) && !!pumpBatch));
  const pauseIcon = inProgress && j.canPause;
  b.dataset.icon = pauseIcon ? 'pause' : '';
  b.dataset.glyph = inProgress ? 'pause' : paused ? 'play' : retry ? 'retry' : 'start';
  b.textContent = pauseIcon ? '' : paused ? '▶' : retry ? '↻' : '⤓';
  b.title =
    inProgress && j.canPause
      ? tr('Metti in pausa questo download')
      : paused
        ? tr('Riprendi questo download')
        : retry
          ? j.status !== 'Errore'
            ? tr('Riprendi questo elemento')
            : tr('Riprova solo questo elemento')
          : j.local
            ? tr('Converti solo questo elemento')
            : tr('Scarica solo questo elemento');
  b.setAttribute('aria-label', b.title);
  b.classList.toggle('jobRetry', retry);
  b.classList.toggle('jobPaused', paused || (inProgress && j.canPause));
  if (j.waitFor) b.title = tr('Partirà quando il video completo è pronto');
  b.disabled = busy || !ready || !!j.waitFor || !(canPause || canResume || (!running && !j.runId && !inProgress));
}
async function jobAction(j) {
  if (!ready || busy || !jobs.includes(j)) return;
  if (j.status === 'In corso' && j.canPause && j.runId && !j.pausePending && !stop) {
    const id = j.runId;
    j.pausePending = true;
    paint(j);
    try {
      const accepted = await api.pauseDownload(id);
      if (!accepted && j.runId === id) {
        j.pausePending = false;
        j.canPause = false;
        paint(j);
      }
    } catch (e) {
      if (j.runId === id) {
        j.pausePending = false;
        paint(j);
        $('status').textContent = tr('Pausa non riuscita: {0}', e.message);
      }
    }
    return;
  }
  if (j.status === 'In pausa' && !j.runId && running && !stop && batch.includes(j) && pumpBatch) {
    j.status = 'In attesa';
    j.phase = '';
    j.pausePending = false;
    j.canPause = false;
    j.error = '';
    j.interruption = '';
    pendingBatch.push(j);
    paint(j);
    save();
    pumpBatch();
    return;
  }
  if (!running && !j.runId) return startJobs(j);
}
function total() {
  let n = batch.length,
    done = batch.filter(j => ['Completato', 'Errore', 'Interrotto', 'Annullato'].includes(j.status)).length;
  let pct = n
    ? Math.round(
        batch.reduce(
          (a, j) => a + (['Completato', 'Errore', 'Interrotto', 'Annullato'].includes(j.status) ? 100 : j.overall || 0),
          0
        ) / n
      )
    : 0;
  $('total').value = pct;
  $('totalLabel').textContent = n ? pct + '%' : '';
  paintSegments();
  const paused = batch.filter(j => j.status === 'In pausa').length;
  $('batchSummary').textContent = n
    ? tr('{0} di {1} elaborati{2}', done, n, paused ? tr(', {0} in pausa', paused) : '')
    : jobs.length
      ? tr('{0}{1} in coda', jobs.length, jobs.length === 1 ? ' ' + tr('elemento') : ' ' + tr('elementi'))
      : tr('La coda è vuota');
}
// One segment per job up to a readable limit; the accessible value stays in
// the progress element.
let progressParts = [];
function paintSegments() {
  const box = $('totalSegments'),
    n = batch.length,
    single = n > 24,
    count = single ? 1 : n;
  if (progressParts.length !== count) {
    progressParts = [];
    box.replaceChildren();
    for (let i = 0; i < count; i++) {
      const s = document.createElement('i'),
        f = document.createElement('b');
      s.append(f);
      box.append(s);
      progressParts.push(f);
    }
  }
  progressParts.forEach((f, i) => {
    const j = batch[i],
      over = ['Completato', 'Errore', 'Interrotto', 'Annullato'].includes(j.status);
    f.style.width = (single ? $('total').value : over ? 100 : j.overall || 0) + '%';
    f.style.background = single
      ? 'var(--violet)'
      : j.status === 'Completato'
        ? 'var(--green)'
        : over
          ? j.status === 'Errore'
            ? 'var(--red)'
            : 'var(--amber)'
          : j.status === 'In pausa'
            ? 'var(--amber)'
            : j.phase === 'conversion'
              ? 'var(--violet)'
              : 'var(--blue)';
  });
}
function progressLabel(j) {
  const q = j.lastProgress;
  if (!q || !Number.isFinite(q.pct) || !['download', 'conversion'].includes(q.phase)) return '';
  return (
    (q.phase === 'conversion' ? tr('Conversione') + ' ' : tr('Ultima traccia') + ' ') +
    Math.round(Math.max(0, Math.min(100, q.pct))) +
    '%'
  );
}
function paint(j) {
  if (!j.state) return;
  const phase = j.phase || '',
    p = Math.max(0, Math.min(100, j.pct || 0)),
    paused = j.status === 'In pausa',
    interrupted = ['Interrotto', 'Annullato'].includes(j.status),
    error = j.status === 'Errore',
    waiting = j.status === 'In corso' && phase === 'network';
  const connecting = j.status === 'In corso' && phase === 'connecting';
  const cached = connecting ? (j.lastProgress?.phase === 'download' ? j.lastProgress.pct : 0) : j.lastProgress?.pct;
  const amber = paused || j.pausePending || interrupted || waiting || (j.status === 'In corso' && phase === 'retry');
  j.state.textContent = j.waitFor
    ? tr('In attesa del video completo')
    : error && j.needsFull
      ? tr('Serve il video completo')
      : paused
        ? tr('In pausa · Riprendi')
        : j.pausePending
          ? tr('Pausa in corso…')
          : j.cancelPending
            ? tr('Annullamento…')
            : interrupted
              ? tr('{0} · Riprendi', tr(j.status))
              : j.status === 'In corso'
                ? waiting
                  ? tr('In attesa di connessione')
                  : connecting
                    ? tr('Connessione in corso')
                    : phase === 'retry'
                      ? tr(
                          'Riprova {0}/{1} · {2} {3} s',
                          j.retryAttempt,
                          j.retryMax,
                          j.retryKind === 'dns' || j.retryKind === 'connection' ? tr('Attesa rete') : tr('Attesa'),
                          Math.round(j.retryDelay / 1000)
                        )
                      : phase === 'conversion'
                        ? tr('Conversione')
                        : tr('Scaricamento')
                : tr(j.status);
  j.pctLabel.textContent =
    j.status === 'Completato'
      ? '100%'
      : paused || j.pausePending || interrupted || waiting
        ? progressLabel(j)
        : connecting
          ? cached > 0
            ? progressLabel(j)
            : ''
          : j.status === 'In corso' && phase !== 'retry'
            ? Math.round(p) + '%'
            : '';
  if (waiting)
    j.state.title = tr(
      'Attesa rete: {0} s{1}',
      Math.floor((j.networkElapsed || 0) / 1000),
      j.networkMax == null ? ' · ' + tr('Nessun limite') : ' / ' + Math.round(j.networkMax / 60000) + ' min'
    );
  else if (connecting)
    j.state.title = tr('Preparazione del trasferimento; l’ultima percentuale resta visibile fino ai dati effettivi.');
  else
    j.state.title = paused || interrupted ? j.interruption || tr('Elaborazione interrotta. Il motore tenterà la ripresa.') : '';
  j.progress.value =
    j.status === 'Completato'
      ? 100
      : paused || j.pausePending || interrupted || waiting || connecting
        ? Math.max(0, Math.min(100, cached || 0))
        : p;
  j.progress.style.setProperty(
    '--bar',
    j.status === 'Completato'
      ? 'var(--green)'
      : error && !j.needsFull
        ? 'var(--red)'
        : amber || error
          ? 'var(--amber)'
          : phase === 'conversion'
            ? 'var(--violet)'
            : 'var(--blue)'
  );
  j.state.style.color =
    j.status === 'Completato'
      ? 'var(--green)'
      : error && !j.needsFull
        ? 'var(--red)'
        : amber || error
          ? 'var(--amber)'
          : j.status === 'In corso'
            ? phase === 'conversion'
              ? 'var(--violet)'
              : 'var(--blue)'
            : '';
  if (j.resumeNotice) {
    j.resumeNotice.hidden = !j.resumeWarning;
    j.resumeNotice.textContent = j.resumeWarning ? '⚠ ' + j.resumeWarning : '';
  }
  j.log.textContent = [j.retryLog, j.logs, j.resumeWarning, tr(j.interruption || ''), tr(j.error || '')]
    .filter(Boolean)
    .join('\n');
  syncJobAction(j);
  syncRemove(j);
  inspectorState(j);
  applyFilter();
  total();
}
function render() {
  const list = $('jobs');
  list.replaceChildren();
  if (!jobs.some(j => j.id === selectedId)) selectedId = jobs[0]?.id || null;
  if (!jobs.length) {
    let e = document.createElement('div');
    e.className = 'empty';
    e.textContent = tr('La coda è vuota. Incolla un link qui sopra, oppure trascina i file da convertire.');
    list.append(e);
  }
  for (let j of jobs) {
    let el = document.createElement('article');
    el.className = 'job' + (j.id === selectedId ? ' selected' : '');
    let thumb = document.createElement('div');
    thumb.className = 'thumb';
    thumb.textContent = isExtract(j) ? '✂' : '▸';
    if (j.thumbnail && /^https?:\/\//.test(j.thumbnail)) {
      let img = document.createElement('img');
      img.src = j.thumbnail;
      img.alt = '';
      img.onerror = () => img.remove();
      thumb.append(img);
      thumb.firstChild.remove();
    }
    let body = document.createElement('div'),
      title = document.createElement('button');
    title.className = 'jobtitle';
    title.textContent = titleOf(j);
    title.title = j.url || j.local || title.textContent;
    title.setAttribute('aria-pressed', String(j.id === selectedId));
    title.onclick = () => selectJob(j);
    let meta = document.createElement('div');
    meta.className = 'jobmeta';
    let left = document.createElement('span'),
      state = document.createElement('span'),
      pctLabel = document.createElement('span');
    left.append(
      sourceOf(j) +
        (isExtract(j) ? ' · ' + Math.round((j.clips || [j.clip]).reduce((t, c) => t + c.end - c.start, 0)) + ' s' : '') +
        jobTag(j) +
        ' · ',
      state
    );
    meta.append(left, pctLabel);
    let progress = document.createElement('progress');
    progress.max = 100;
    progress.setAttribute('aria-label', tr('Progresso {0}', titleOf(j)));
    let resumeNotice = document.createElement('small');
    resumeNotice.className = 'resume-warning';
    resumeNotice.hidden = true;
    resumeNotice.setAttribute('role', 'status');
    body.append(title, meta, progress, resumeNotice);
    let details = document.createElement('details'),
      summary = document.createElement('summary'),
      log = document.createElement('pre');
    summary.textContent = tr('Dettagli tecnici');
    details.append(summary, log);
    let remove = button('', () => removeOrCancel(j), tr('Rimuovi dalla coda'));
    const reopen = isExtract(j) && !j.result;
    let edit = button(
      '',
      () => (reopen ? restoreEdit(j) : j.result || j.local ? openClip(j.result || j.local) : openOnline(j.url, false, j.id)),
      reopen ? tr('Modifica gli intervalli nel Clip Editor') : tr('Apri nel Clip Editor')
    );
    edit.dataset.glyph = 'clip';
    remove.dataset.glyph = 'remove';
    for (const b of [edit, remove]) b.setAttribute('aria-label', b.title);
    edit.dataset.unavailable = j.result || j.local || j.url ? 'no' : 'yes';
    let actions = document.createElement('div');
    actions.className = 'jobActions';
    let download = button('⤓', () => jobAction(j), tr('Scarica solo questo elemento'));
    download.className = 'jobDownload';
    actions.append(download, edit, remove);
    el.append(thumb, body, actions, details);
    list.append(el);
    Object.assign(j, {
      state,
      pctLabel,
      progress,
      log,
      action: download,
      resumeNotice,
      row: el,
      pick: title,
      removeButton: remove
    });
    paint(j);
  }
  fillInspector();
  applyFilter();
  total();
  syncControls();
  if (!$('archivePage').hidden) renderArchive();
}
// × has two steps for a job already begun: first it is cancelled and stays in
// the list with its link, then it can be removed. A job not begun is removed
// at once, and the status line says how to take it back.
const cancellable = j =>
  ['In corso', 'In pausa'].includes(j.status) || (running && j.status === 'In attesa' && batch.includes(j));
function syncRemove(j) {
  const b = j.removeButton;
  if (!b) return;
  const cancel = cancellable(j);
  b.title = cancel ? tr('Annulla questo download: resta nella coda') : tr('Rimuovi dalla coda');
  b.setAttribute('aria-label', b.title);
  b.dataset.glyph = cancel ? 'remove' : 'trash';
  b.disabled = busy || !ready || !!j.cancelPending || (cancel ? j.status === 'In corso' && !j.runId : running);
}
function removeOrCancel(j) {
  if (busy || !ready || !jobs.includes(j) || j.cancelPending) return;
  if (cancellable(j)) {
    if (queueFilter !== 'all' && queueFilter !== 'retry') {
      queueFilter = 'all';
    }
    if (j.runId) {
      j.cancelPending = true;
      paint(j);
      api.cancel(j.runId).catch(e => {
        j.cancelPending = false;
        paint(j);
        $('status').textContent = tr('Annullamento non riuscito: {0}', e.message);
      });
      return;
    }
    if (pendingBatch) pendingBatch = pendingBatch.filter(x => x !== j);
    j.interruption = tr('Annullato da te. Il link resta nella coda.');
    state(j, 'Annullato');
    $('status').textContent = tr('Annullato: {0}. Resta nella coda.', titleOf(j));
    return;
  }
  if (running) return;
  trash.push(clean(j));
  jobs = jobs.filter(x => x !== j);
  checkWaiting();
  render();
  save();
  $('status').textContent = tr('Rimosso dalla coda: {0}. Per riaverlo premi Annulla rimozione.', titleOf(j));
}
function state(j, s) {
  j.status = s;
  paint(j);
  return save();
}
function connecting(j) {
  j.phase = 'connecting';
  j.pct = j.lastProgress?.phase === 'download' ? j.lastProgress.pct : 0;
  j.overall = Math.max(j.overall || 0, j.pct * 0.7);
}
api.phase((id, phase, pct) => {
  const j = jobs.find(x => x.runId === id);
  if (!j) return;
  if (phase === 'connecting') {
    connecting(j);
    paint(j);
    return;
  }
  if (phase === 'conversion') {
    j.canPause = false;
    j.pausePending = false;
  }
  // Many sites never declare the size: the engine corrects its estimate and
  // the figure swings by a point or two. Small steps back are not shown; a
  // large one is a new track or a real restart, and stays visible.
  const next = Number(pct) || 0,
    held = phase === 'download' && j.phase === 'download' && next < j.pct && j.pct - next <= 5;
  j.phase = phase;
  j.pct = held ? j.pct : next;
  if (['download', 'conversion'].includes(phase)) j.lastProgress = { phase, pct: j.pct };
  j.overall = phase === 'conversion' ? (j.local ? j.pct : 70 + j.pct * 0.3) : Math.max(j.overall || 0, j.pct * 0.7);
  paint(j);
});
api.downloadAttempt?.((id, event) => {
  const j = jobs.find(x => x.runId === id);
  if (!j) return;
  if (typeof event.resumeWarning === 'string' && event.resumeWarning) {
    j.resumeWarning = event.resumeWarning;
    paint(j);
    save();
    return;
  }
  j.canPause = !j.local;
  if (event.waitingNetwork) {
    if (j.phase !== 'network')
      j.retryLog = tr('{0}\nIn attesa di connessione (nessun retry consumato).', j.retryLog || '').slice(-3000);
    j.phase = 'network';
    j.networkElapsed = event.elapsedMs;
    j.networkMax = event.maxWaitMs;
    paint(j);
    return;
  }
  if (event.networkRecovered) {
    j.retryLog = tr('{0}\nConnessione ripristinata.', j.retryLog || '').slice(-3000);
    paint(j);
    return;
  }
  if (event.delayMs > 0) {
    j.phase = 'retry';
    j.retryAttempt = event.attempt;
    j.retryMax = event.maxAttempts;
    j.retryDelay = event.delayMs;
    j.retryKind = event.kind;
    j.retryLog = tr(
      '{0}\nRetry {1}/{2} · {3} · attesa {4} s.',
      j.retryLog || '',
      event.attempt,
      event.maxAttempts,
      { dns: tr('Risoluzione DNS'), connection: tr('Connessione'), http: tr('Errore HTTP temporaneo') }[event.kind] ||
        tr('Errore temporaneo'),
      Math.round(event.delayMs / 1000)
    ).slice(-3000);
  } else {
    j.attempts = event.attempt;
    connecting(j);
    j.logs = '';
  }
  paint(j);
  save();
});
api.log((id, s) => {
  let j = jobs.find(x => x.runId === id);
  if (!j) return;
  j.logs = ((j.logs || '') + s).slice(-12000);
  paint(j);
});
api.engine(s => {
  $('engine').textContent = s;
  if (starting && ready) {
    $('startupHint').textContent = s;
    $('warmupStep').textContent = s;
  }
});
// Only the first start takes long, while the engines are being installed: an
// installed engine answers before this would appear.
let warmupTimer = null,
  warmupStop = null;
function warmup(on) {
  clearTimeout(warmupTimer);
  if (on) {
    warmupTimer = setTimeout(() => {
      if (!starting || !ready) return;
      $('warmupStep').textContent = $('engine').textContent;
      $('warmup').hidden = false;
      warmupStop = window.WaitingLines?.start($('warmupLine'));
    }, 700);
    return;
  }
  warmupStop?.();
  warmupStop = null;
  $('warmup').hidden = true;
}
// The engine already installed is ready at once. News are looked for later, in
// the background: without a connection nothing changes and nothing is said.
function refreshEngine() {
  if (!$('auto').checked || !api.refreshEngine) return;
  api
    .refreshEngine($('channel').value)
    .then(v => {
      if (v && !busy) $('engine').textContent = tr('Motore aggiornato');
    })
    .catch(() => {});
}
async function engine(force, startup = false) {
  if ((busy && !startup) || running) return false;
  busy = true;
  syncControls();
  const checking = tr('Verifica motore…');
  $('engine').textContent = checking;
  $('engineDot').className = 'engineDot wait';
  try {
    await api.update($('channel').value, force);
    if ($('engine').textContent === checking) $('engine').textContent = tr('Motore pronto');
    $('engineDot').className = 'engineDot';
    return true;
  } catch (e) {
    const message = String(e.message || e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    $('engineDot').className = 'engineDot bad';
    $('engine').textContent = message;
    $('status').textContent = message;
    return false;
  } finally {
    if (startup) starting = false;
    busy = false;
    syncControls();
  }
}
$('update').onclick = () => engine(true);
$('rollback').onclick = async () => {
  if (running || busy) return;
  busy = true;
  syncControls();
  try {
    $('engine').textContent = await api.rollback();
  } catch (e) {
    $('engine').textContent = e.message;
  } finally {
    busy = false;
    syncControls();
  }
};
async function openSavedFolder(target, fromFile = false) {
  if (!target) return;
  try {
    await api.openFolder(target, fromFile);
  } catch (e) {
    $('status').textContent = e.message;
    alert(e.message);
  }
}
$('openDestination').onclick = () => openSavedFolder(dir);
$('openBatchFolder').onclick = $('openReportFolder').onclick = () => openSavedFolder(report?.dir);
$('folder').onclick = async () => {
  dir = (await api.folder()) || dir;
  $('dir').textContent = $('dir').title = dir || tr('Non selezionata');
  syncControls();
  save();
};
$('imp').onclick = async () => {
  let content = await api.import();
  if (content) {
    $('urls').value += ($('urls').value ? '\n' : '') + content;
    remember();
  }
};
$('local').onclick = async () => {
  if (!running && !busy) add((await api.local()).map(local => ({ local })));
};
$('drop').ondragover = e => {
  e.preventDefault();
  $('drop').classList.add('drag');
};
$('drop').ondragleave = () => $('drop').classList.remove('drag');
$('drop').ondrop = e => {
  e.preventDefault();
  $('drop').classList.remove('drag');
  if (!running && !busy) add([...e.dataTransfer.files].map(f => ({ local: api.filePath(f) })).filter(x => x.local));
};
function submitLinks() {
  if (!ready || running || (busy && !starting)) return;
  const links = urls();
  if (!links.length) {
    if ($('urls').value.trim()) $('status').textContent = tr('Nessun URL valido');
    return;
  }
  remember();
  add(links.map(url => ({ url })));
  $('urls').value = '';
  save();
  $('status').textContent = '';
}
$('add').onclick = submitLinks;
$('inspect').onclick = async () => {
  if (running || busy) return;
  busy = true;
  syncControls();
  remember();
  try {
    await api.update($('channel').value, false);
    let failed = [];
    for (let url of urls()) {
      try {
        add(await api.inspect(url));
      } catch (e) {
        failed.push(url);
        $('status').textContent = e.message;
      }
    }
    $('urls').value = failed.join('\n');
    save();
  } catch (e) {
    $('status').textContent = e.message;
  } finally {
    busy = false;
    syncControls();
  }
};
$('history').onclick = () => {
  $('historyText').value = history.join('\n');
  $('historyDialog').showModal();
};
$('closeHistory').onclick = () => $('historyDialog').close();
$('restoreLinks').onclick = () => {
  if (running || busy) return;
  $('urls').value = [...new Set([...urls(), ...history])].join('\n');
  remember();
  $('historyDialog').close();
  page('download');
};
$('undo').onclick = () => {
  if (running || busy || !trash.length) return;
  let j = trash.pop();
  if (!jobs.some(x => x.id === j.id)) jobs.push(j);
  render();
  save();
};
$('clear').onclick = () => {
  if (running || busy) return;
  archiveJobs([...jobs]);
  render();
  save();
  $('status').textContent = tr('Coda spostata in archivio. Nessun file eliminato.');
};
function renderArchive() {
  const term = $('archiveSearch').value.toLowerCase(),
    filter = $('archiveFilter').value,
    items = archive.filter(
      j => (!filter || j.status === filter) && [titleOf(j), j.url, j.local, j.result].join(' ').toLowerCase().includes(term)
    ),
    pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  archiveIndex = Math.min(archiveIndex, pages - 1);
  let list = $('archiveList');
  list.replaceChildren();
  if (!items.length) {
    let e = document.createElement('div');
    e.className = 'empty';
    e.textContent = tr('Nessun elemento trovato.');
    list.append(e);
  }
  for (let j of items.slice(archiveIndex * PAGE_SIZE, (archiveIndex + 1) * PAGE_SIZE)) {
    let row = document.createElement('div');
    row.className = 'archiveitem';
    let info = document.createElement('div'),
      title = document.createElement('div');
    title.className = 'jobtitle';
    title.textContent = titleOf(j);
    let meta = document.createElement('small');
    const status = document.createElement('span');
    status.className = 'pill';
    status.dataset.status = j.status;
    status.textContent = tr(j.status);
    meta.textContent = [sourceOf(j), j.archivedAt ? new Date(j.archivedAt).toLocaleString(I18n.locale()) : '']
      .filter(Boolean)
      .join(' · ');
    let file = document.createElement('small');
    file.textContent =
      (j.result || j.url || j.local || '') +
      (j.width && j.height ? ' · ' + j.width + ' × ' + j.height : '') +
      (Number.isFinite(j.outputBytes) ? ' · ' + (j.outputBytes / 1048576).toFixed(2) + ' MiB' : '') +
      (j.cut ? ' · ' + (window.ClipCut?.summary(j.cut) || '') : '');
    meta.append(' · ', status);
    info.append(title, meta, file);
    if (j.resumeWarning) {
      const note = document.createElement('small');
      note.className = 'resume-warning';
      note.textContent = '⚠ ' + j.resumeWarning;
      info.append(note);
    }
    let actions = document.createElement('div');
    actions.className = 'inline archiveActions';
    let edit = button('Clip Editor', () => (j.result || j.local ? openClip(j.result || j.local) : openOnline(j.url)));
    edit.dataset.unavailable = j.result || j.local || j.url ? 'no' : 'yes';
    let requeue = button(tr('Rimetti in coda'), () => {
      if (running || busy) return;
      archive = archive.filter(x => x.id !== j.id);
      jobs.push({
        ...clean(j),
        waitFor: undefined,
        needsFull: undefined,
        cut: undefined,
        workId: j.status === 'Completato' ? undefined : j.workId,
        status: 'In attesa',
        result: '',
        error: '',
        archivedAt: undefined
      });
      render();
      save();
      page('download');
    });
    actions.append(edit, requeue);
    if (isExtract(j)) {
      const again = button(
        tr('Modifica intervalli'),
        () => restoreEdit(j),
        tr('Riapri nel Clip Editor gli intervalli di questa esportazione')
      );
      again.dataset.unavailable = j.local || j.url ? 'no' : 'yes';
      actions.append(again);
    }
    if (j.result) {
      let folderButton = button(tr('Apri cartella'), () => openSavedFolder(j.result, true), tr('Apri la cartella del file'));
      actions.append(folderButton);
    }
    row.append(info, actions);
    list.append(row);
  }
  $('archivePageLabel').textContent = tr('{0} elementi · {1} / {2}', items.length, archiveIndex + 1, pages);
  $('archivePrev').disabled = archiveIndex === 0;
  $('archiveNext').disabled = archiveIndex >= pages - 1;
  syncControls();
}
$('archiveSearch').oninput = $('archiveFilter').onchange = () => {
  archiveIndex = 0;
  renderArchive();
};
$('archivePrev').onclick = () => {
  archiveIndex--;
  renderArchive();
};
$('archiveNext').onclick = () => {
  archiveIndex++;
  renderArchive();
};
$('stop').onclick = () => {
  stop = true;
  if (!['all', 'retry'].includes(queueFilter)) queueFilter = 'all';
  /* a stopped job leaves its filter: do not let it seem lost */ for (const j of jobs) syncJobAction(j);
  for (let id of active) api.cancel(id).catch(() => {});
};
function showReport() {
  if (!report) return;
  $('report').hidden = false;
  $('noReport').hidden = true;
  $('copyReport').disabled = false;
  $('reportSummary').textContent = report.summary;
  $('reportBody').textContent = redactReport(report.body);
}
$('copyReport').onclick = () =>
  navigator.clipboard
    .writeText(redactReport(report.summary + '\n' + report.body))
    .catch(e => ($('status').textContent = e.message));
async function startJobs(only = null) {
  const single = Array.isArray(only) ? null : only,
    chosen = only ? [].concat(only) : null;
  if (running || busy || !ready) return;
  if (!chosen) submitLinks();
  const config = { ...settings(), dir };
  const selected = jobPolicy.ordered(
    jobs.filter(j => j.status !== 'Completato' && (chosen ? chosen.includes(j) : !['In pausa', 'Annullato'].includes(j.status)))
  );
  const waiting = new Set(selected.filter(j => j.waitFor));
  for (const j of jobs)
    if (j.waitFor && !waiting.has(j) && selected.some(f => f.id === j.waitFor)) {
      selected.push(j);
      waiting.add(j);
    }
  for (const j of waiting)
    if (!selected.some(f => f.id === j.waitFor)) {
      selected.splice(selected.indexOf(j), 1);
      waiting.delete(j);
    }
  if (!selected.length) {
    if (jobs.some(j => j.status === 'In pausa')) $('status').textContent = tr('Usa ▶ per riprendere i download in pausa.');
    else if (jobs.some(j => j.status === 'Annullato'))
      $('status').textContent = tr('Gli elementi annullati non ripartono da soli: usa ↻ su quelli che vuoi riprendere.');
    save();
    return;
  }
  if (selected.some(j => !jobPolicy.resolve(config, j).dir)) {
    $('status').textContent = tr('Seleziona la destinazione del batch o una cartella per ogni elemento.');
    return;
  }
  if (!(await engine(false))) return;
  batch = selected;
  running = true;
  stop = false;
  started = Date.now();
  $('resultBanner').hidden = true;
  for (const j of batch)
    Object.assign(j, {
      status: 'In attesa',
      pct: 0,
      overall: 0,
      phase: '',
      canPause: false,
      pausePending: false,
      logs: '',
      retryLog: '',
      error: '',
      interruption: '',
      warning: '',
      resumeWarning: '',
      attempts: 0,
      width: null,
      height: null,
      outputDuration: null,
      outputBytes: null,
      videoCodec: null,
      audioCodec: null,
      container: null,
      operation: null,
      remoteCut: false,
      cut: null,
      needsFull: undefined
    });
  render();
  if (!(await save())) {
    running = false;
    render();
    return;
  }
  pendingBatch = batch.filter(j => !waiting.has(j));
  async function worker(j) {
    const jobConfig = jobPolicy.resolve(config, j),
      runId = crypto.randomUUID();
    j.runId = runId;
    j.canPause = false;
    j.pausePending = false;
    j.workId = j.workId || crypto.randomUUID();
    j.result = '';
    j.attempts = 1;
    j.effectiveDir = jobConfig.dir;
    j.effectivePreset = jobConfig.preset;
    j.effectiveQuality = jobConfig.quality;
    active.add(runId);
    if (j.local) j.phase = 'conversion';
    else connecting(j);
    try {
      if (!(await state(j, 'In corso'))) throw Error(tr('Impossibile salvare il registro della coda; lavoro non avviato.'));
      if (stop) throw Error('Annullato');
      const result = await api.download({
        ...jobConfig,
        id: runId,
        workId: j.workId,
        url: j.url,
        local: j.local,
        title: j.title,
        clip: j.clip,
        clips: j.clips,
        sourceDuration: j.sourceDuration
      });
      j.result = typeof result === 'string' ? result : result.path;
      if (!j.result) throw Error(tr('Percorso finale non disponibile.'));
      for (const k of [
        'width',
        'height',
        'outputDuration',
        'outputBytes',
        'videoCodec',
        'audioCodec',
        'container',
        'operation',
        'remoteCut',
        'attempts',
        'effectiveDir',
        'cut'
      ])
        if (result[k] != null) j[k] = result[k];
      j.warning = result.warning || '';
      if (result.resumeWarning != null) j.resumeWarning = result.resumeWarning;
      j.pct = 100;
      delete j.lastProgress;
      delete j.interruption;
      const next = releaseExtracts(j).filter(x => batch.includes(x));
      await state(j, 'Completato');
      for (const x of next) paint(x);
      pendingBatch.push(...next);
    } catch (e) {
      const message = String(e.message || e),
        mark = message.indexOf('DOWNLORE_INTERRUPTED:'),
        pauseMark = message.indexOf('DOWNLORE_PAUSED:');
      j.canPause = false;
      j.pausePending = false;
      if (j.cancelPending && (pauseMark >= 0 || mark >= 0 || /Annullato/i.test(message))) {
        j.interruption = tr('Annullato da te. Il link e i dati già scaricati restano.');
        j.error = '';
        await state(j, 'Annullato');
      } else if (pauseMark >= 0) {
        j.interruption = message.slice(pauseMark + 'DOWNLORE_PAUSED:'.length).trim();
        j.error = '';
        await state(j, 'In pausa');
      } else if (mark >= 0 || (stop && /(?:^|Error:\s*)Annullato(?:[;.]| —|$)/i.test(message))) {
        j.interruption =
          mark >= 0
            ? message.slice(mark + 'DOWNLORE_INTERRUPTED:'.length).trim()
            : tr('Elaborazione interrotta. Puoi provare a riprenderla.');
        j.error = '';
        await state(j, 'Interrotto');
      } else {
        const full = message.match(/DOWNLORE_FULL_NEEDED:(\{[^}]*\})/);
        if (full) {
          try {
            j.needsFull = { bytes: Number(JSON.parse(full[1]).bytes) || null };
          } catch {
            j.needsFull = { bytes: null };
          }
          j.error = tr(
            'Il sito non permette di scaricare solo l’intervallo. Per procedere serve il video completo: conferma dal pannello dell’elemento.'
          );
        } else j.error = message;
        await state(j, 'Errore');
      }
    } finally {
      active.delete(runId);
      delete j.runId;
      j.canPause = false;
      j.pausePending = false;
      j.cancelPending = false;
      paint(j);
    }
  }
  await new Promise(resolve => {
    let slots = 0;
    const limit = Math.max(1, Math.min(4, Number(config.parallel) || 2));
    function pump() {
      while (!stop && pendingBatch.length && slots < limit) {
        const j = pendingBatch.shift();
        slots++;
        worker(j)
          .finally(() => {
            slots--;
            pump();
          })
          .catch(e => console.error(e));
      }
      if (!slots && (stop || !pendingBatch.length)) {
        pumpBatch = null;
        resolve();
      }
    }
    pumpBatch = pump;
    pump();
  });
  pendingBatch = null;
  for (const j of batch)
    if (j.status === 'In attesa' && !j.waitFor) {
      j.interruption = tr('Non avviato: batch interrotto.');
      state(j, 'Interrotto');
    }
  running = false;
  const count = s => batch.filter(j => j.status === s).length;
  const dirs = [
    ...new Set(
      batch
        .filter(j => j.result)
        .map(j => j.effectiveDir)
        .filter(Boolean)
    )
  ];
  report = {
    dir: dirs.length === 1 ? dirs[0] : dirs.length === 0 ? config.dir : '',
    dirs,
    summary: tr(
      '{0} completati · {1} errori · {2} interrotti · {3}{4} in pausa · {5} s',
      count('Completato'),
      count('Errore'),
      count('Interrotto'),
      count('Annullato') ? tr('{0} annullati', count('Annullato')) + ' · ' : '',
      count('In pausa'),
      Math.round((Date.now() - started) / 1000)
    ),
    body: batch
      .map(j =>
        [
          tr(j.status) + ' — ' + titleOf(j),
          j.result || tr(j.interruption || j.error || ''),
          ['Interrotto', 'Annullato', 'In pausa'].includes(j.status) ? progressLabel(j) : '',
          outputInfo(j),
          j.warning ? tr('ATTENZIONE: {0}', j.warning) : ''
        ]
          .filter(Boolean)
          .join('\n')
      )
      .join('\n\n')
  };
  if (dirs.length > 1)
    report.body = tr(
      'Destinazioni multiple: usa i percorsi indicati o la cartella di ciascun elemento nell’archivio.\n\n{0}',
      report.body
    );
  report.body = redactReport(report.body);
  archiveJobs(batch.filter(j => j.status === 'Completato'));
  const ask = batch.find(j => j.needsFull);
  if (ask) selectedId = ask.id;
  render();
  showReport();
  $('resultSummary').textContent = report.summary;
  $('resultBanner').hidden = false;
  if (await save())
    $('status').textContent = ask
      ? tr('Alcuni estratti richiedono il video completo: decidi dal pannello a destra.')
      : count('In pausa')
        ? tr('Elaborazione sospesa: {0} in pausa', count('In pausa'))
        : single
          ? tr('Elaborazione singola terminata')
          : tr('Batch terminato');
}

$('start').onclick = () => startJobs();
api
  .language()
  .then(v => ($('language').value = v))
  .catch(() => {});
$('language').onchange = async e => {
  try {
    await api.language(e.target.value);
    $('languageNote').hidden = false;
  } catch (x) {
    $('status').textContent = x.message;
  }
};
$('reviewDisclaimer').onclick = () => api.showDisclaimer().catch(e => ($('status').textContent = e.message));
for (let k of fields) $(k).onchange = save;
syncControls();
(async () => {
  try {
    let s = await api.settings();
    dir = s.dir || '';
    $('dir').textContent = $('dir').title = dir || tr('Non selezionata');
    for (let k of fields)
      if (k in s) {
        if ($(k).type === 'checkbox') $(k).checked = s[k];
        else $(k).value = s[k];
      }
    $('networkWait').value = jobPolicy.networkWait(s.networkWait);
    jobs = (s.jobs || []).map(j => {
      const legacy =
        j.status === 'Errore' && /(?:^|Error:\s*)(?:Annullato(?:[;.]| —|$)|Chiusura in corso(?:[.]|$))/i.test(j.error || '');
      return j.status === 'In corso' || legacy
        ? {
            ...j,
            status: 'Interrotto',
            interruption:
              legacy && /non confermato/i.test(j.error || '')
                ? tr('Arresto non confermato. Dati di lavoro conservati.')
                : tr('Elaborazione interrotta. Puoi provare a riprenderla.'),
            error: ''
          }
        : j;
    });
    archive = s.archive || [];
    history = [
      ...new Set([
        ...(s.history || []),
        ...history,
        ...jobs.map(j => j.url).filter(Boolean),
        ...archive.map(j => j.url).filter(Boolean)
      ])
    ];
    trash = s.trash || [];
    report = s.report || null;
    const urlField = $('urls'),
      savedDraft = typeof s.draft === 'string' ? s.draft : '',
      newDraft = urlField.value;
    const merged = newDraft === savedDraft ? newDraft : [savedDraft, newDraft].filter(Boolean).join('\n');
    if (merged !== newDraft) {
      const offset = merged.endsWith(newDraft) ? merged.length - newDraft.length : 0;
      const from = urlField.selectionStart,
        to = urlField.selectionEnd;
      urlField.value = merged;
      if (newDraft && document.activeElement === urlField && Number.isInteger(from) && Number.isInteger(to))
        urlField.setSelectionRange?.(from + offset, to + offset);
    }
    archiveJobs(jobs.filter(j => j.status === 'Completato'));
    checkWaiting();
    ready = true;
    render();
    showReport();
    await save();
    warmup(true);
    const engineOK = await engine(false, true).finally(() => warmup(false));
    if (engineOK) refreshEngine();
    if (engineOK && (s.recovery || s.settingsRecovered))
      $('status').textContent = [
        s.settingsRecovered ? tr('Impostazioni recuperate dalla copia di sicurezza.') : '',
        s.recovery ? tr('{0} lavori recuperati; {1} da verificare.', s.recovery.count, s.recovery.issues) : ''
      ]
        .filter(Boolean)
        .join(' ');
  } catch (e) {
    starting = false;
    busy = false;
    ready = false;
    $('engine').textContent = tr('Coda non disponibile');
    $('status').textContent = tr('Impossibile caricare le impostazioni: {0}', e.message);
    syncControls();
  }
})();
