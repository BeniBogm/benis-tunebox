// Switches to a new version by itself, but only at a moment when you would not notice.
const AWAY = 30 * 60_000;       // after this long, play on the lock screen needs the app opened anyway
const CHECK_EVERY = 10 * 60_000;
const QUIET = 5000;

/**
 * `now()` tells what is going on: {busy, playing, loaded}. `busy` is an open sheet, typing, or picking a file.
 * `reload()` starts the app again, in the new version.
 */
export function updateByItself({ now, reload, workers = navigator.serviceWorker, page = document, clock = () => Date.now() }) {
  let hadVersion = !!workers.controller;      // the very first version is not an update
  let isWaiting = false, timer = null;
  let leftAt = 0, awayFor = 0, touchedAt = -Infinity, checkedAt = clock();

  const trySwitch = () => {
    if (!isWaiting || page.hidden) return;
    const { busy, playing, loaded } = now();
    if (busy || playing || (loaded && awayFor < AWAY) || clock() - touchedAt < QUIET) return;
    isWaiting = false;
    clearInterval(timer);
    timer = null;
    reload();
  };

  workers.addEventListener('controllerchange', () => {
    if (!hadVersion) { hadVersion = true; return; }
    isWaiting = true;
    timer ??= setInterval(trySwitch, 1000);
    trySwitch();
  });
  for (const e of ['pointerdown', 'keydown', 'scroll']) {
    page.addEventListener(e, () => { touchedAt = clock(); awayFor = 0; }, { capture: true, passive: true });
  }
  page.addEventListener('visibilitychange', () => {
    if (page.hidden) { leftAt = clock(); return; }
    awayFor = clock() - leftAt;
    touchedAt = -Infinity;
    trySwitch();
    if (clock() - checkedAt < CHECK_EVERY) return;
    checkedAt = clock();
    workers.ready.then(app => app.update()).catch(() => { /* no internet: next time */ });
  });
}
