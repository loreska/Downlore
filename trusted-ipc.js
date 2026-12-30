'use strict';
const { tr } = require('./i18n');
function trusted(event, win) {
  try {
    const wc = win?.webContents,
      a = event?.senderFrame,
      b = wc?.mainFrame;
    return (
      !!wc &&
      !win.isDestroyed() &&
      event.sender.id === wc.id &&
      !!a &&
      !!b &&
      a.processId === b.processId &&
      a.routingId === b.routingId
    );
  } catch {
    return false;
  }
}
function register(ipc, getWin, name, handler) {
  ipc.handle(name, (event, ...args) => {
    if (!trusted(event, getWin())) throw Error(tr('Richiesta non autorizzata'));
    return handler(event, ...args);
  });
}
module.exports = { trusted, register };
