import { updateByItself } from '../js/update.js';
import { equal, test } from './harness.js';

const MINUTE = 60_000;

function setUp({ first = false } = {}) {
  const workers = Object.assign(new EventTarget(), { controller: first ? null : {}, checks: 0 });
  workers.ready = Promise.resolve({ update: async () => { workers.checks++; } });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const app = { busy: false, playing: false, loaded: false };
  let at = 1e9, restarts = 0;
  updateByItself({ workers, page, now: () => app, clock: () => at, reload: () => { restarts++; } });
  const look = hidden => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); };
  return {
    app, workers, touch: () => page.dispatchEvent(new Event('pointerdown')),
    arrives: () => workers.dispatchEvent(new Event('controllerchange')),
    away: minutes => { look(true); at += minutes * MINUTE; look(false); },
    wait: async seconds => { at += seconds * 1000; await new Promise(r => setTimeout(r, 1100)); },
    get restarts() { return restarts; },
  };
}

test('update: a new version starts by itself when you just opened the app', () => {
  const t = setUp();
  t.arrives();
  equal(t.restarts, 1, 'restarts');
});

test('update: the first time you open the app is not an update', () => {
  const t = setUp({ first: true });
  t.arrives();
  equal(t.restarts, 0, 'first version');
  t.arrives();
  equal(t.restarts, 1, 'the one after');
});

test('update: never while a song plays, and not while a sheet is open', async () => {
  const t = setUp();
  Object.assign(t.app, { playing: true, loaded: true });
  t.arrives(); t.away(60); await t.wait(10);
  equal(t.restarts, 0, 'playing');
  Object.assign(t.app, { playing: false, loaded: false, busy: true });
  await t.wait(10);
  equal(t.restarts, 0, 'sheet open');
  t.app.busy = false;
  await t.wait(10);
  equal(t.restarts, 1, 'when it closed');
});

test('update: waits until you have stopped tapping', async () => {
  const t = setUp();
  t.touch(); t.arrives();
  equal(t.restarts, 0, 'just tapped');
  await t.wait(6);
  equal(t.restarts, 1, 'a moment later');
});

test('update: a paused song is kept, unless you were away for a long time', () => {
  const t = setUp();
  t.app.loaded = true;
  t.arrives(); t.away(10);
  equal(t.restarts, 0, 'paused a short while');
  t.away(31);
  equal(t.restarts, 1, 'paused a long while');
});

test('update: looks for a new version when you come back, but not all the time', async () => {
  const t = setUp();
  t.away(1); await Promise.resolve(); await Promise.resolve();
  equal(t.workers.checks, 0, 'a minute later');
  t.away(15); t.away(1); await new Promise(r => setTimeout(r));
  equal(t.workers.checks, 1, 'after a longer while');
});
