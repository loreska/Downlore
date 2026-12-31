'use strict';
// Run by makensis while it builds the EXE, when the program is complete and
// signed: how many files there are, how large, and a fingerprint of them all.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
function measure(dir) {
  const hash = crypto.createHash('sha256');
  let bytes = 0,
    files = 0;
  (function walk(at, inside) {
    for (const e of fs.readdirSync(at, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(at, e.name),
        name = inside + e.name;
      if (e.isDirectory()) walk(full, name + '/');
      else {
        const data = fs.readFileSync(full);
        bytes += data.length;
        files++;
        hash.update(name + '\0' + data.length + '\0').update(data);
      }
    }
  })(dir, '');
  return { bytes, files, id: hash.digest('hex').slice(0, 12) };
}
module.exports = { measure };
if (require.main === module) {
  const [dir, out] = process.argv.slice(2),
    m = measure(dir);
  if (!m.files) throw Error('Empty folder: ' + dir);
  fs.writeFileSync(out, `!define DL_ID "${m.id}"\n!define DL_BYTES ${m.bytes}\n!define DL_FILES ${m.files}\n`);
}
