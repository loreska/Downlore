'use strict';
// Interval list and timeline lane. The current IN/OUT selection stays
// independent: an interval changes only through "Aggiorna".
const clipModel = window.ClipModel;
let clipSegments = [],
  activeSegment = null,
  segmentSource = '',
  segmentKey = '',
  laneKey = '';
const SEGMENT_COLORS = ['#c0abff', '#7db8ff', '#f0b45c', '#5fd0a0', '#f29ac0', '#8fd8e8'];
// The number is the place in the list, and follows every move and removal.
// The color belongs to the interval and never changes.
const numberOf = s => clipSegments.findIndex(x => x.id === s.id) + 1;
const colorOf = s => SEGMENT_COLORS[((s.n || 1) - 1) % SEGMENT_COLORS.length];
// One history for IN, OUT and the list, so Ctrl+Z always reverts the last thing
// done. It ends when another video opens or the intervals enter the queue.
let undoStack = [],
  redoStack = [];
const clipSnapshot = () => ({ markIn, markOut, segments: clipSegments, active: activeSegment });
const sameSnapshot = (a, b) => a.markIn === b.markIn && a.markOut === b.markOut && a.segments === b.segments;
function resetHistory() {
  undoStack = [];
  redoStack = [];
}
function recordHistory(before) {
  if (sameSnapshot(before, clipSnapshot())) return;
  undoStack.push(before);
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
}
function withHistory(change) {
  const before = clipSnapshot();
  try {
    return change();
  } finally {
    recordHistory(before);
  }
}
function travel(from, to, done, empty) {
  const target = from.pop();
  if (!target) {
    $('clipStatus').textContent = empty;
    return;
  }
  to.push(clipSnapshot());
  markIn = target.markIn;
  markOut = target.markOut;
  clipSegments = target.segments;
  activeSegment = target.active;
  segmentKey = laneKey = '';
  $('clipStatus').textContent = done;
  refreshClip();
  focusClip();
}
const undoClip = () =>
  travel(undoStack, redoStack, tr('Ultima modifica annullata. Ctrl+Y la ripristina.'), tr('Niente da annullare.'));
const redoClip = () => travel(redoStack, undoStack, tr('Modifica ripristinata.'), tr('Niente da ripristinare.'));
// Text being typed keeps its own undo; a timecode does so only while edited.
function undoKey(e) {
  const k = String(e.key).toLowerCase();
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing || !['z', 'y'].includes(k)) return false;
  const t = e.target,
    current = { inEdit: markIn, outEdit: markOut, playheadEdit: displayPosition() }[t?.id];
  if (
    current === undefined
      ? t?.tagName === 'TEXTAREA' || (t?.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(t.type))
      : t.value !== pointText(current)
  )
    return false;
  if (k === 'y' || e.shiftKey) redoClip();
  else undoClip();
  return true;
}
let joinChosen = false;
// A finished pair counts even if nobody pressed A: starting the next one, or
// exporting, puts it in the list. Otherwise only the last pair would be left.
// A pair just exported on its own is not taken a second time.
let queuedRange = '';
const rangeKey = () => (hasRange() ? Math.round(markIn * 1000) + '-' + Math.round(markOut * 1000) : '');
const looseSelection = () => hasRange() && !clipSegments.some(selectionMatches) && rangeKey() !== queuedRange;
// Still over the chosen interval: a correction of it. Elsewhere: a new part.
const retouched = () => clipSegments.find(s => s.id === activeSegment && markIn * 1000 < s.outMs && markOut * 1000 > s.inMs);
function collectSelection() {
  if (!looseSelection()) return '';
  const active = retouched();
  try {
    if (active) {
      clipSegments = clipModel.update(clipSegments, active.id, markIn, markOut, clipDuration);
      segmentKey = laneKey = '';
      return tr('Intervallo {0} aggiornato.', numberOf(active)) + ' ';
    }
    const id = crypto.randomUUID();
    clipSegments = clipModel.add(clipSegments, id, markIn, markOut, clipDuration);
    activeSegment = id;
    segmentKey = laneKey = '';
    return tr('Intervallo {0} aggiunto.', clipSegments.length) + ' ';
  } catch (e) {
    return e.message + ' ';
  }
}
// Going back in the video, a new IN falls before the old OUT and looks like a
// correction. Only the point that follows tells: if IN and OUT now lie wholly
// outside the pair they replaced, that pair was finished and goes in the list.
let lastMark = null;
const samePair = (a, b) => !!a && a.markIn === b.markIn && a.markOut === b.markOut,
  pairNow = () => ({ markIn, markOut });
function keepReplacedPair(which, change) {
  const before = pairNow(),
    complete = hasRange(),
    follows = !!lastMark && samePair(lastMark.after, before),
    streak = follows && lastMark.which === which;
  change();
  let old = streak ? lastMark.pair : complete ? before : null,
    note = '';
  const replaced = follows && !streak ? lastMark.pair : null;
  if (replaced && hasRange() && (markOut <= replaced.markIn || markIn >= replaced.markOut)) {
    const now = pairNow();
    markIn = replaced.markIn;
    markOut = replaced.markOut;
    note = collectSelection();
    markIn = now.markIn;
    markOut = now.markOut;
    if (note) {
      activeSegment = null;
      segmentKey = laneKey = '';
    }
    old = null;
  }
  lastMark = { which, pair: old, after: pairNow() };
  return note;
}
const pendingSelection = () => clipSegments.length > 0 && looseSelection() && !retouched();
const exportCount = () => clipSegments.length + (pendingSelection() ? 1 : 0);
const joinSegments = () => joinChosen && exportCount() > 1;
const segmentLocked = () => !clipSource || previewBusy;
function resetSegments() {
  lastMark = null;
  resetHistory();
  clipSegments = [];
  activeSegment = null;
  segmentKey = laneKey = '';
  queuedKey = queuedRange = '';
  exportGroup = replaceChoice = null;
}
// Same source reopened (for instance as a temporary preview): keep the list.
function segmentsFor(source) {
  if (pendingEdit && pendingEdit.source !== source) pendingEdit = null;
  if (source !== segmentSource) {
    resetSegments();
    segmentSource = source;
  }
}
function canLeaveSegments(source) {
  return (
    !unsentSegments() ||
    source === segmentSource ||
    typeof confirm !== 'function' ||
    confirm(
      tr(
        'Hai {0}{1}. Se apri un altro video li perdi. Continuare?',
        clipSegments.length,
        clipSegments.length === 1 ? ' ' + tr('intervallo non ancora in coda') : ' ' + tr('intervalli non ancora in coda')
      )
    )
  );
}
function selectionMatches(s) {
  return (
    hasRange() &&
    s.inMs === Math.round(markIn * 1000) &&
    s.outMs === Math.min(Math.round(markOut * 1000), Math.floor(clipDuration * 1000))
  );
}
function editSegments(change) {
  try {
    withHistory(() => {
      clipSegments = change(clipSegments);
    });
  } catch (e) {
    $('clipStatus').textContent = e.message;
    return false;
  }
  segmentKey = laneKey = '';
  refreshClip();
  return true;
}
function addSegment() {
  if (segmentLocked()) return;
  if (!hasRange()) {
    $('clipStatus').textContent = markIn === null ? tr('Segna prima IN, poi OUT.') : tr('Segna OUT, poi aggiungi l’intervallo.');
    return;
  }
  const id = crypto.randomUUID();
  if (!editSegments(list => clipModel.add(list, id, markIn, markOut, clipDuration))) return;
  activeSegment = id;
  segmentKey = '';
  $('clipStatus').textContent = tr('Intervallo {0} aggiunto. Sposta IN e OUT per il prossimo.', clipSegments.length);
  refreshClip();
  focusClip();
}
function pickSegment(s) {
  if (segmentLocked()) return;
  withHistory(() => {
    activeSegment = s.id;
    markIn = s.inMs / 1000;
    markOut = s.outMs / 1000;
  });
  segmentKey = laneKey = '';
  stopTransport();
  seekTo(markIn + STEP_IN);
  refreshClip();
  focusClip();
}
function segmentButton(glyph, title, fn, disabled) {
  const b = button('', fn, title);
  b.className = 'quiet glyph';
  b.dataset.glyph = glyph;
  b.setAttribute('aria-label', title);
  b.disabled = !!disabled;
  return b;
}
function shortTime(ms) {
  return timecode(ms / 1000).replace(/^00:/, '');
}
// A list already sent to the queue is not lost when another video opens.
let queuedKey = '',
  exportGroup = null,
  exportedIds = new Set(),
  replaceChoice = null,
  pendingEdit = null;
const listKey = () => JSON.stringify(clipSegments);
const unsentSegments = () => clipSegments.length > 0 && listKey() !== queuedKey;
// Extracts of this same list still waiting in the queue.
const queuedBefore = () =>
  exportGroup ? jobs.filter(j => j.edit?.group === exportGroup && j.status !== 'Completato' && !j.runId) : [];
// Offered as the default only when this is a new version of the same export.
const replaceQueued = before =>
  replaceChoice ??
  (before.every(j => !!j.clips === joinSegments()) && (!exportedIds.size || clipSegments.some(s => exportedIds.has(s.id))));
function renderSegments() {
  const active = clipSegments.find(s => s.id === activeSegment),
    changed = !!active && !selectionMatches(active),
    locked = segmentLocked(),
    count = exportCount(),
    several = count > 1;
  $('segmentAdd').disabled = locked || !hasRange() || clipSegments.some(selectionMatches);
  $('segmentAdd').title = !locked && !hasRange() ? tr('Segna prima IN e OUT') : tr('Aggiungi intervallo (A)');
  $('segmentUpdate').hidden = !changed;
  $('segmentTotal').hidden = changed;
  $('segmentUpdate').disabled = locked || !hasRange();
  $('segmentUpdate').textContent = changed ? tr('Aggiorna {0}', numberOf(active)) : tr('Aggiorna');
  $('segmentTotal').textContent = clipSegments.length ? tr('Totale {0}', shortTime(clipModel.total(clipSegments))) : '';
  $('segmentEmpty').hidden = clipSegments.length > 0;
  const together = joinSegments();
  $('exportJoined').disabled = $('exportSeparate').disabled = !several;
  for (const [id, on] of [
    ['exportSeparate', !together],
    ['exportJoined', together]
  ]) {
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-pressed', String(on));
  }
  $('exportOrder').textContent = !several
    ? tr('Per unire più parti in un file unico aggiungi almeno due intervalli.')
    : together
      ? tr('Un solo file con {0} intervalli, nell’ordine dell’elenco.', count)
      : '';
  $('exportOrder').hidden = !$('exportOrder').textContent;
  $('queueClip').textContent = together
    ? tr('Aggiungi file unico alla coda')
    : !clipSegments.length
      ? hasRange() || locked
        ? tr('Aggiungi estratto alla coda')
        : tr('Segna IN e OUT per esportare')
      : count === 1
        ? tr('Aggiungi 1 estratto alla coda')
        : tr('Aggiungi {0} estratti alla coda', count);
  $('keepFullRow').hidden = !(remote && replaceId && jobs.some(j => j.id === replaceId && !isExtract(j)));
  const before = queuedBefore();
  $('replaceQueuedRow').hidden = !before.length;
  if (before.length) $('replaceQueued').checked = replaceQueued(before);
  const key = JSON.stringify([clipSegments, activeSegment, locked]);
  // Rebuild only on real changes: playback must not steal focus from a name.
  if (key !== segmentKey && !segmentDrag) {
    segmentKey = key;
    const list = $('segmentList');
    list.replaceChildren();
    clipSegments.forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'segment' + (s.id === activeSegment ? ' active' : '');
      row.dataset.id = s.id;
      const number = document.createElement('span');
      number.className = 'segment-number';
      number.textContent = i + 1;
      number.title = tr('Trascina per cambiare l’ordine');
      number.style.background = colorOf(s);
      const body = document.createElement('div');
      body.className = 'segment-body';
      const name = document.createElement('input');
      name.value = s.label;
      name.placeholder = tr('Intervallo {0}', i + 1);
      name.maxLength = 40;
      name.setAttribute('aria-label', tr('Nome intervallo {0}', i + 1));
      name.onchange = () => {
        withHistory(() => {
          clipSegments = clipModel.rename(clipSegments, s.id, name.value);
        });
        laneKey = '';
        segmentKey = JSON.stringify([clipSegments, activeSegment, segmentLocked()]);
        refreshClip();
      };
      name.onkeydown = e => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          name.blur();
          focusClip();
        }
      };
      const go = button(shortTime(s.inMs) + '–' + shortTime(s.outMs), () => pickSegment(s), tr('Vai a questo intervallo'));
      go.className = 'segment-time';
      go.disabled = locked;
      body.append(name, go);
      row.append(
        number,
        body,
        segmentButton('up', tr('Sposta su'), () => editSegments(l => clipModel.move(l, s.id, -1)), locked || i === 0),
        segmentButton(
          'downward',
          tr('Sposta giù'),
          () => editSegments(l => clipModel.move(l, s.id, 1)),
          locked || i === clipSegments.length - 1
        ),
        segmentButton(
          'remove',
          tr('Rimuovi intervallo'),
          () => {
            if (activeSegment === s.id) activeSegment = null;
            editSegments(l => clipModel.remove(l, s.id));
          },
          locked
        )
      );
      row.onpointerdown = e => startSegmentDrag(s, row, e);
      list.append(row);
    });
    if (activeSegment !== shownSegment) {
      shownSegment = activeSegment;
      [...list.children].find(r => r.dataset.id === activeSegment)?.scrollIntoView?.({ block: 'nearest' });
    }
  }
}
// Drag a row to change the order. It starts only after a real movement, so a
// click on the name or on the times keeps its meaning.
let segmentDrag = null,
  shownSegment = null;
function startSegmentDrag(s, row, e) {
  if (
    e.button ||
    segmentLocked() ||
    clipSegments.length < 2 ||
    e.target?.closest?.('button.glyph') ||
    (e.target === document.activeElement && e.target?.tagName === 'INPUT')
  )
    return;
  const list = $('segmentList'),
    rows = [...list.children],
    from = rows.indexOf(row),
    boxes = rows.map(r => r.getBoundingClientRect()),
    d = { y: e.clientY, to: from, moving: false };
  const step = boxes.length > 1 ? boxes[1].top - boxes[0].top : row.offsetHeight,
    scroll = [list.closest?.('.clipscroll'), list.closest?.('.clipside')].find(x => x && x.scrollHeight > x.clientHeight + 1),
    scrolled = scroll?.scrollTop || 0;
  const move = ev => {
    if (ev.pointerId !== e.pointerId) return;
    if (scroll && d.moving) {
      const r = scroll.getBoundingClientRect();
      if (ev.clientY < r.top + 24) scroll.scrollTop -= 8;
      else if (ev.clientY > r.bottom - 24) scroll.scrollTop += 8;
    }
    const dy = ev.clientY - d.y + ((scroll?.scrollTop || 0) - scrolled);
    if (!d.moving) {
      if (Math.abs(dy) < 5) return;
      d.moving = true;
      segmentDrag = d;
      row.classList.add('dragging');
      document.activeElement?.blur?.();
      window.getSelection?.()?.removeAllRanges?.();
    }
    d.to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / step)));
    row.style.transform = 'translateY(' + dy + 'px)';
    rows.forEach((r, i) => {
      if (r !== row)
        r.style.transform =
          i > from && i <= d.to ? 'translateY(' + -step + 'px)' : i < from && i >= d.to ? 'translateY(' + step + 'px)' : '';
    });
    ev.preventDefault?.();
  };
  const end = ev => {
    if (ev.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('blur', end);
    if (!d.moving) return;
    segmentDrag = null;
    segmentKey = '';
    // The click that follows the release belongs to the drag.
    const swallow = c => {
      c.stopPropagation();
      c.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    if (ev.type === 'pointerup' && d.to !== from) editSegments(l => clipModel.moveTo(l, s.id, d.to));
    else refreshClip();
    focusClip();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', end);
}
function renderLane(left, right) {
  const key = [left, right, activeSegment, clipSegments.map(s => s.n).join()].join(':');
  if (key === laneKey) return;
  laneKey = key;
  const lane = $('segmentLane'),
    span = right - left;
  lane.replaceChildren();
  lane.hidden = !clipSegments.length;
  clipSegments.forEach((s, i) => {
    const a = Math.max(left, s.inMs / 1000),
      b = Math.min(right, s.outMs / 1000);
    if (b <= a) return;
    const block = button(
      i + 1 + (s.label ? ' ' + s.label : ''),
      () => pickSegment(s),
      tr('Intervallo {0}{1}', i + 1, s.label ? ', ' + s.label : '')
    );
    block.className = s.id === activeSegment ? 'active' : '';
    block.style.left = ((a - left) / span) * 100 + '%';
    block.style.width = ((b - a) / span) * 100 + '%';
    block.style.background = colorOf(s);
    lane.append(block);
  });
}
// All intervals or none: every range is checked again before the first one
// enters the queue, and only then the full download is replaced.
function queueSegments() {
  if (clipSegments.length) withHistory(collectSelection);
  const list = clipSegments.length
    ? clipModel.jobs(clipSegments, $('clipName').value.trim())
    : [{ title: $('clipName').value.trim() || tr('Estratto'), clip: { start: markIn, end: markOut } }];
  if (clipSegments.length) for (const j of list) clipModel.range(j.clip.start, j.clip.end, clipDuration);
  const together = joinSegments(),
    name = $('clipName').value.trim() || (together ? tr('Montaggio') : tr('Estratto'));
  if (together)
    list.splice(0, list.length, { title: name.replace(/ - estratto$/, ' ' + tr('- montaggio')), clips: list.map(j => j.clip) });
  const shared = {
    ...(remote
      ? { url: clipSource, clipQuality: $('clipQuality').value || 'best', expectedHeight: chosenHeight() }
      : { local: clipSource }),
    clipPreset: $('clipPreset').value,
    sourceDuration: clipDuration || undefined
  };
  // What is needed to reopen this very list from the queue or the archive.
  const group = crypto.randomUUID(),
    plan = {
      group,
      name,
      join: together,
      segments: clipSegments.map(({ inMs, outMs, label, n }) => ({ inMs, outMs, label, n }))
    };
  const earlier = queuedBefore(),
    drop = earlier.length && replaceQueued(earlier) ? new Set(earlier) : null;
  const before = jobs.length;
  add(list.map((j, i) => ({ ...j, ...shared, edit: i && list.length > 30 ? { group, name } : plan })));
  if (jobs.length !== before + list.length) throw Error(tr('Estratti non aggiunti alla coda. L’elenco è conservato.'));
  let replaced = false;
  if (remote && replaceId) {
    const full = jobs.find(j => j.id === replaceId && !isExtract(j));
    if (full && !$('keepFull').checked) {
      trash.push(clean(full));
      jobs = jobs.filter(j => j !== full);
      replaced = true;
      render();
      save();
    }
    replaceId = null;
  }
  if (drop) {
    jobs = jobs.filter(j => !drop.has(j));
    render();
    save();
  }
  const n = list.length;
  queuedKey = listKey();
  queuedRange = rangeKey();
  exportGroup = clipSegments.length ? group : null;
  exportedIds = new Set(clipSegments.map(s => s.id));
  replaceChoice = null;
  $('clipStatus').textContent =
    (together
      ? tr('File unico aggiunto alla coda: {0} intervalli, nell’ordine dell’elenco.', list[0].clips.length)
      : n === 1
        ? tr(
            'Estratto aggiunto alla coda{0}',
            joinChosen ? tr(': è segnata una sola parte, quindi non c’è nulla da unire.') : '.'
          )
        : tr('{0} estratti aggiunti alla coda, un file per ciascuno.', n)) +
    (replaced
      ? tr('{0} il video completo.', n === 1 ? ' ' + tr('Sostituisce') : ' ' + tr('Sostituiscono'))
      : drop
        ? ' ' + tr('Prendono il posto dei precedenti.')
        : remote
          ? ' ' + tr('Viene richiesto solo l’intervallo.')
          : '') +
    (clipSegments.length ? ' ' + tr('L’elenco resta qui: puoi modificarlo ed esportare di nuovo.') : '');
  refreshClip();
}
for (const [id, on] of [
  ['exportSeparate', false],
  ['exportJoined', true]
])
  $(id).onclick = () => {
    joinChosen = on;
    replaceChoice = null;
    refreshClip();
    if (clipSource) focusClip();
  };
// Marked pairs of a recording, in the order in which they were marked.
function importSegments(pairs) {
  let list = clipSegments;
  for (const p of pairs)
    try {
      const id = crypto.randomUUID();
      list = clipModel.add(list, id, p.start, Math.min(p.end, clipDuration), clipDuration);
    } catch {}
  const n = list.length - clipSegments.length;
  if (!n) return 0;
  withHistory(() => {
    clipSegments = list;
  });
  segmentKey = laneKey = '';
  refreshClip();
  return n;
}
$('replaceQueued').onchange = () => {
  replaceChoice = $('replaceQueued').checked;
  refreshClip();
};
// Reopen the intervals of an extract. The list waits for the preview, which
// for an online video may come from a second step.
function applyPendingEdit(source) {
  const p = pendingEdit;
  if (!p || p.source !== source) return;
  pendingEdit = null;
  let list = [];
  for (const s of p.segments)
    try {
      const before = list;
      list = clipModel.add(list, crypto.randomUUID(), s.inMs / 1000, Math.min(s.outMs / 1000, clipDuration), clipDuration);
      if (list !== before) Object.assign(list.at(-1), { label: s.label || '', n: s.n || list.length });
    } catch {}
  clipSegments = list;
  activeSegment = null;
  segmentKey = laneKey = '';
  joinChosen = !!p.join;
  exportGroup = p.group;
  exportedIds = new Set(list.map(s => s.id));
  replaceChoice = null;
  queuedKey = listKey();
  const first = list[0],
    r = p.range || (first && { start: first.inMs / 1000, end: first.outMs / 1000 });
  if (r) {
    markIn = r.start;
    markOut = Math.min(r.end, clipDuration);
    if (first) activeSegment = first.id;
    scrubTarget = markIn + STEP_IN;
  }
  if (p.preset) {
    setCut(p.preset === 'remux');
    if (p.preset !== 'remux') {
      $('clipPreset').value = p.preset;
      showCutHint();
    }
  }
  return p;
}
async function restoreEdit(j) {
  const source = j.local || j.url,
    clips = j.clips || (j.clip ? [j.clip] : []);
  if (!source || !clips.length || running || busy || previewBusy) return;
  if (
    unsentSegments() &&
    typeof confirm === 'function' &&
    !confirm(tr('Gli intervalli aperti ora nel Clip Editor non sono ancora in coda. Aprendo questi li perdi. Continuare?'))
  )
    return;
  const plan = j.edit?.segments,
    segments =
      plan ||
      (clips.length > 1
        ? clips.map((c, i) => ({ inMs: Math.round(c.start * 1000), outMs: Math.round(c.end * 1000), label: '', n: i + 1 }))
        : []);
  const name = j.edit?.name || titleOf(j);
  clipSegments = [];
  resetSegments();
  segmentSource = '';
  pendingEdit = {
    source,
    segments,
    join: !!j.clips,
    group: j.edit?.group || null,
    preset: j.clipPreset,
    range: segments.length ? null : clips[0]
  };
  if (j.local) await openClip(source);
  else await openOnline(source);
  if (clipSource === source) {
    $('clipName').value = name;
    $('clipStatus').textContent = tr('Intervalli riaperti. Modificali e premi di nuovo Aggiungi.');
    refreshClip();
  }
}
$('segmentAdd').onclick = addSegment;
$('segmentUpdate').onclick = () => {
  const id = activeSegment;
  if (!segmentLocked() && editSegments(l => clipModel.update(l, id, markIn, markOut, clipDuration))) focusClip();
};
