'use strict';
const { tr } = require('./i18n');
const { stripVTControlCharacters } = require('node:util');
// The diagnostic is emitted by the downloader, not inferred from a smaller
// percent, an HTTP status, a different track, or an Accept-Ranges header.
const message = () => tr('Ripresa non riuscita: il trasferimento potrebbe ricominciare da zero.');
function resumeWarning(line) {
  const text = stripVTControlCharacters(String(line)).trim();
  if (/^\[download\]\s+Unable to resume(?:[.!:]|\s|$)/i.test(text)) return message();
  if (
    /^\[download\]\s+Restarting (?:the )?download (?:from (?:the )?beginning|from (?:byte )?0|from scratch)(?:[.!:]|\s|$)/i.test(
      text
    )
  )
    return message();
  return '';
}
module.exports = {
  resumeWarning,
  get message() {
    return message();
  }
};
