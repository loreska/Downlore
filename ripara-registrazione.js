'use strict';
// Ripara gli MP4 del Live Recorder creati con la 0.9.0 beta 3: le immagini ci
// sono tutte, ma con tempi sbagliati. L'originale non viene modificato.
// Uso: node ripara-registrazione.js "C:\cartella\Downlore-live-....mp4"
const fs = require('node:fs'),
  path = require('node:path'),
  { spawnSync } = require('node:child_process');
function tool(name, dir) {
  const file = path.join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
  return fs.existsSync(file) ? file : name;
}
function repair(input, dir) {
  const ffmpeg = tool('ffmpeg', dir),
    ffprobe = tool('ffprobe', dir);
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
    if (r.error || r.status) throw Error(r.error?.message || r.stderr || 'Operazione non riuscita');
    return r.stdout;
  };
  const read = f => {
    const j = JSON.parse(
      run(ffprobe, [
        '-v',
        'error',
        '-count_packets',
        '-show_entries',
        'stream=codec_type,codec_name,duration,nb_read_packets',
        '-of',
        'json',
        f
      ])
    );
    return { v: j.streams.find(s => s.codec_type === 'video'), a: j.streams.find(s => s.codec_type === 'audio') };
  };
  const { v, a } = read(input);
  if (!v || v.codec_name !== 'h264') throw Error('Non è una registrazione MP4 di Downlore.');
  if (!a) throw Error('Senza audio non si può risalire alla durata reale.');
  if (Number(v.duration) > Number(a.duration) * 0.5) return null;
  const rate = Number(v.nb_read_packets) / Number(a.duration);
  if (!(rate > 5 && rate < 61)) throw Error('Fotogrammi e durata non corrispondono: file non riparabile.');
  let output = input.replace(/\.mp4$/i, '') + '-riparato.mp4';
  for (let i = 2; fs.existsSync(output); i++) output = input.replace(/\.mp4$/i, '') + '-riparato-' + i + '.mp4';
  run(ffmpeg, [
    '-nostdin',
    '-v',
    'error',
    '-n',
    '-i',
    input,
    '-map',
    '0',
    '-c',
    'copy',
    '-bsf:v',
    "setts=ts='round(N/" + rate.toFixed(6) + "/TB)'",
    '-video_track_timescale',
    '30000',
    '-movflags',
    '+faststart',
    output
  ]);
  const done = read(output);
  if (done.v.nb_read_packets !== v.nb_read_packets || Math.abs(done.v.duration - done.a.duration) > 0.5) {
    fs.unlinkSync(output);
    throw Error('Il risultato non è corretto: nessun file salvato.');
  }
  return { output, rate };
}
module.exports = { repair };
if (require.main === module) {
  const files = process.argv.slice(2),
    dir = path.join(process.env.APPDATA || '', 'lore-download', 'engines');
  if (!files.length) console.log('Uso: node ripara-registrazione.js "percorso del file.mp4"');
  for (const f of files)
    try {
      const r = repair(path.resolve(f), dir);
      console.log(r ? 'Riparato: ' + r.output + ' (' + r.rate.toFixed(1) + ' fotogrammi al secondo)' : 'Già corretto: ' + f);
    } catch (e) {
      console.error('Non riparato: ' + f + '\n' + e.message);
      process.exitCode = 1;
    }
}
