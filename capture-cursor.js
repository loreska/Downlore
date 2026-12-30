'use strict';
// Standard capture constraints only; no system-wide cursor manipulation.
(function (root, factory) {
  const v = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = v;
  else root.CaptureCursor = v;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  function supported(devices) {
    try {
      return devices?.getSupportedConstraints?.().cursor === true;
    } catch {
      return false;
    }
  }
  function constraints(devices, exclude = true) {
    const video = { frameRate: { ideal: 30, max: 30 } };
    if (supported(devices)) video.cursor = exclude ? 'never' : 'always';
    return video;
  }
  function current(track) {
    try {
      const v = track?.getSettings?.().cursor;
      return ['never', 'always', 'motion'].includes(v) ? v : 'unknown';
    } catch {
      return 'unknown';
    }
  }
  async function configure(track, devices, exclude = true) {
    const wanted = exclude ? 'never' : 'always';
    let actual = current(track),
      attempted = false;
    if (actual !== wanted && supported(devices) && typeof track?.applyConstraints === 'function') {
      let can = true;
      try {
        const c = track.getCapabilities?.().cursor;
        if (Array.isArray(c) && !c.includes(wanted)) can = false;
      } catch {}
      if (can) {
        attempted = true;
        let timer;
        try {
          const previous = track.getConstraints?.() || {};
          await Promise.race([
            track.applyConstraints({ ...previous, cursor: { exact: wanted } }),
            new Promise(resolve => {
              timer = setTimeout(resolve, 2500);
            })
          ]);
        } catch {
        } finally {
          clearTimeout(timer);
        }
        actual = current(track);
      }
    }
    return { wanted, actual, confirmed: actual === wanted, supported: supported(devices), attempted };
  }
  return { supported, constraints, configure, current };
});
