'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto');
const { JobJournal, identity, same, ownedFile, readSettings, writeSettings } = require('../reliability');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-reliability-')),
  profile = path.join(root, 'profile'),
  dir = path.join(root, 'media');
fs.mkdirSync(dir);
const mk = () => crypto.randomUUID();
(async () => {
  try {
    let journal = new JobJournal(profile);
    const id = mk(),
      base = path.join(dir, 'result.mp4'),
      { r } = await journal.start(id, dir, 'job-v1'),
      temp = path.join(r.stage, 'result.partial.mp4');
    fs.writeFileSync(temp, 'complete-media');
    fs.writeFileSync(base, 'preexisting-media');
    // Crash immediately AFTER successful hard link but BEFORE committed journal.
    const save = journal.save.bind(journal);
    journal.save = x => {
      if (x.state === 'done') throw Error('simulated crash');
      save(x);
    };
    await assert.rejects(journal.ready(r, temp, base, { operation: 'remux', outputBytes: 14 }), /simulated crash/);
    const pending = JSON.parse(fs.readFileSync(journal.file(id), 'utf8'));
    assert.equal(pending.state, 'publish');
    assert(fs.existsSync(pending.target));
    assert.notEqual(pending.target, base);
    // Inspect on restart, not by guessing a filename or accepting arbitrary existing media.
    journal = new JobJournal(profile);
    const res = await journal.recover(journal.read(id));
    assert.equal(res.path, pending.target);
    assert.equal(fs.readFileSync(base, 'utf8'), 'preexisting-media');
    assert.equal(fs.readFileSync(res.path, 'utf8'), 'complete-media');
    assert.equal((await journal.start(id, dir, 'job-v1')).result.path, res.path);
    const recovered = await journal.reconcile({ jobs: [{ id: 'one', workId: id, status: 'In corso', title: 'Clip' }] });
    assert.equal(recovered.jobs[0].status, 'Completato');
    assert.equal(recovered.jobs[0].result, res.path);
    assert.equal(recovered.recovery.count, 1);
    // If the final file is removed or replaced, never assert success or republish.
    fs.unlinkSync(res.path);
    fs.writeFileSync(res.path, 'external replacement');
    await assert.rejects(journal.start(id, dir, 'job-v1'), /spostato/);
    const broken = await journal.reconcile({ jobs: [{ id: 'one', workId: id, status: 'In corso' }] });
    assert.equal(broken.jobs[0].status, 'Errore');
    assert.equal(broken.recovery.issues, 1);
    // A race at publication: another process has created the candidate after
    // the intent was written. No overwrite; retry the next exclusive name.
    const second = (await journal.start(mk(), dir, '2')).r,
      p = path.join(second.stage, 'file.mp4');
    fs.writeFileSync(p, 'different data');
    const desired = path.join(dir, 'race.mp4'),
      realLink = fs.linkSync;
    let injected = false;
    fs.linkSync = (src, dest) => {
      if (!injected && dest === desired) {
        injected = true;
        fs.writeFileSync(dest, 'other process', { flag: 'wx' });
      }
      return realLink(src, dest);
    };
    let output;
    try {
      output = await journal.ready(second, p, desired, { operation: 'original' });
    } finally {
      fs.linkSync = realLink;
    }
    assert(injected);
    assert.equal(fs.readFileSync(desired, 'utf8'), 'other process');
    assert.notEqual(output.path, desired);
    // Crash BEFORE link: an unrelated file at the candidate is not recovery.
    const third = (await journal.start(mk(), dir, '3')).r,
      q = path.join(third.stage, 'file.mp4');
    fs.writeFileSync(q, 'third');
    const thirdBase = path.join(dir, 'third.mp4');
    const stableSave = journal.save.bind(journal);
    journal.save = x => {
      stableSave(x);
      if (x.state === 'publish' && x.target) throw Error('crash before link');
    };
    await assert.rejects(journal.ready(third, q, thirdBase, {}), /crash before link/);
    fs.writeFileSync(thirdBase, 'unrelated');
    journal = new JobJournal(profile);
    assert.equal(await journal.recover(journal.read(third.id)), null);
    const resumed = (await journal.start(third.id, dir, '3')).r,
      thirdOut = await journal.publish(resumed);
    assert.notEqual(thirdOut.path, thirdBase);
    assert.equal(fs.readFileSync(thirdBase, 'utf8'), 'unrelated');
    // Abrupt main crash: do not reopen a directory that an orphaned child
    // might still be writing. A confirmed ordinary stop is resumable.
    const crash = (await journal.start(mk(), dir, 'crash')).r;
    fs.writeFileSync(path.join(crash.stage, 'download.part'), 'leftover');
    const stopped = (await journal.start(mk(), dir, 'stop')).r;
    journal.checkpoint(stopped, 'download', 56.4);
    journal.checkpoint(stopped, 'download', 58.2, { persist: false });
    journal.interrupt(stopped, 'Elaborazione interrotta. Puoi provare a riprenderla.');
    journal.settle(stopped, true);
    const offline = (await journal.start(mk(), dir, 'offline')).r;
    journal.checkpoint(offline, 'download', 31);
    journal.settle(offline, true);
    const migrated = await journal.reconcile({
      jobs: [
        { workId: stopped.id, status: 'In corso' },
        {
          workId: offline.id,
          status: 'Errore',
          error: "Error invoking remote method 'download': Error: Annullato — File di lavoro: test"
        },
        { workId: stopped.id, status: 'Errore', error: 'HTTP Error 403' }
      ]
    });
    assert.equal(migrated.jobs[0].status, 'Interrotto');
    assert.deepEqual(migrated.jobs[0].lastProgress, { phase: 'download', pct: 58.2 });
    assert.equal(migrated.jobs[1].status, 'Interrotto');
    assert.equal(migrated.jobs[1].error, '');
    assert.equal(migrated.jobs[1].lastProgress.pct, 31);
    assert.equal(migrated.jobs[2].status, 'Errore');
    assert.equal(migrated.jobs[2].error, 'HTTP Error 403');
    journal = new JobJournal(profile);
    const newStage = (await journal.start(crash.id, dir, 'crash')).r;
    assert.notEqual(newStage.stage, crash.stage);
    assert(fs.existsSync(path.join(crash.stage, 'download.part')));
    assert.equal((await journal.start(stopped.id, dir, 'stop')).r.stage, stopped.stage);
    const manualPause = (await journal.start(mk(), dir, 'manual-pause')).r;
    fs.writeFileSync(path.join(manualPause.stage, 'file.part'), 'partial');
    journal.checkpoint(manualPause, 'download', 37.5);
    manualPause.resumeWarning = require('../resume-diagnostics').message;
    journal.interrupt(manualPause, 'Pausa', { paused: true });
    journal = new JobJournal(profile);
    const pauseRecovered = await journal.reconcile({ jobs: [{ workId: manualPause.id, status: 'In corso' }] });
    assert.equal(pauseRecovered.jobs[0].status, 'In pausa');
    assert.equal(pauseRecovered.jobs[0].lastProgress.pct, 37.5);
    assert.equal(pauseRecovered.jobs[0].resumeWarning, manualPause.resumeWarning);
    const pauseResumed = (await journal.start(manualPause.id, dir, 'manual-pause')).r;
    assert.equal(pauseResumed.stage, manualPause.stage);
    assert(!pauseResumed.paused);
    assert(fs.existsSync(path.join(pauseResumed.stage, 'file.part')));
    const external = path.join(dir, 'user-original.mp4');
    fs.writeFileSync(external, 'untouched');
    assert.throws(() => ownedFile(newStage, external), /esterno/);
    assert.equal(fs.readFileSync(external, 'utf8'), 'untouched');
    const changed = (await journal.start(stopped.id, dir, 'changed')).r;
    assert.notEqual(changed.stage, stopped.stage);
    // Unsupported filesystems fail closed and keep the verified work file.
    const bad = (await journal.start(mk(), dir, 'bad')).r,
      badTemp = path.join(bad.stage, 'file.mp4');
    fs.writeFileSync(badTemp, 'complete');
    fs.linkSync = () => {
      const e = Error('unsupported');
      e.code = 'ENOTSUP';
      throw e;
    };
    try {
      await assert.rejects(journal.ready(bad, badTemp, path.join(dir, 'unsupported.mp4'), {}), /non supportata/);
    } finally {
      fs.linkSync = realLink;
    }
    assert(fs.existsSync(badTemp));
    assert(!fs.existsSync(path.join(dir, 'unsupported.mp4')));
    const settingsRoot = path.join(root, 'settings');
    fs.mkdirSync(settingsRoot);
    writeSettings(settingsRoot, { jobs: [{ workId: id }], archive: [] });
    writeSettings(settingsRoot, { jobs: [{ workId: id }, { workId: crash.id }], archive: [] });
    assert.equal(readSettings(settingsRoot).jobs.length, 2);
    fs.writeFileSync(path.join(settingsRoot, 'settings.json'), '{truncated');
    const restored = readSettings(settingsRoot);
    assert(restored.settingsRecovered);
    assert.equal(restored.jobs.length, 2);
    assert(fs.readdirSync(settingsRoot).some(n => n.includes('.corrupt-')));
    assert.equal(fs.readFileSync(path.join(settingsRoot, 'settings.json'), 'utf8'), '{truncated');
    writeSettings(settingsRoot, { jobs: restored.jobs, archive: [] });
    assert.equal(readSettings(settingsRoot).jobs.length, 2);
    console.log(
      'PASS: durable job intent, crash before/after publication, exclusive collision protection, verified recovery, changed/missing output rejection and unsupported filesystem preservation'
    );
    console.log(
      'PASS: abandoned crash stages isolated, confirmed-stop resume, external-file rejection, changed options and recoverable settings backup'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
