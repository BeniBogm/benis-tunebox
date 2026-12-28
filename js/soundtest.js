// Finds out why a song has no sound after a pause on the lock screen. Plays one of your songs in different ways and
// notes what the phone does. Everything stays on the phone; the result is shown on the screen.
import { openStore } from './db.js';
import { Player, quiet, setSpeed } from './player.js';
import { el } from './ui.js';

const WAYS = {
  first: { name: 'Like the first version' },
  speed: { name: 'With the speed setting', pitch: true },
  swap: { name: 'Silence instead of the song', silence: 'swap' },
  beside: { name: 'Silence next to the song', silence: 'beside' },
  now: { name: 'Like the app now', player: true },
};
const ORDER = Object.keys(WAYS);
const KEY = 'benis-tunebox-soundtest';
const view = document.getElementById('view'), title = document.getElementById('title');
const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? { yellow: null, results: [] };
const save = () => localStorage.setItem(KEY, JSON.stringify(saved));
const button = (text, onclick, look = 'accent') => el('button', { class: `button ${look}`, onclick }, text);
const show = (...nodes) => view.replaceChildren(...nodes);

// ---------- what happens, and when ----------
let notes = [], startedAt = 0, awakeAt = 0;
const since = at => ((at - startedAt) / 1000).toFixed(1);
function noticeSleep() {
  const now = Date.now();
  if (startedAt && now - awakeAt > 3000) notes.push(`asleep ${since(awakeAt)}-${since(now)}`);
  awakeAt = now;
}
function note(what) {
  noticeSleep();
  if (startedAt) notes.push(`${what} ${since(Date.now())}`);
}
setInterval(noticeSleep, 250);

function watch(audio, label = '') {
  let last = '';
  for (const e of ['playing', 'pause', 'waiting', 'stalled', 'error', 'ended']) audio.addEventListener(e, () => {
    const what = label + (audio.loop && !label ? 'silence-' : '') + e;
    if (audio.loop && (e === 'waiting' || what === last)) return;   // silence repeats every 2 seconds; once is enough
    last = what;
    note(what);
  });
}

// ---------- playing in one of the ways ----------
let moving = null;      // where the song was when play was pressed, until it moves again
let stopSound = () => {};

function begin(way, song, sound) {
  notes = []; startedAt = awakeAt = Date.now(); moving = null;
  const audio = document.body.appendChild(el('audio', { preload: 'auto' }));
  watch(audio);
  const real = navigator.mediaSession;
  const told = { play: 'PLAY', pause: 'PAUSE' };
  // Notes every button before passing it on.
  const setButton = (name, fn) => real?.setActionHandler(name, fn && (e => { if (told[name]) note(told[name]); return fn(e); }));
  const notice = position => {
    if (moving === null) return;
    if (position - moving > 0.3) { moving = null; note('moves'); }
  };

  if (way.player) {
    const session = {
      setActionHandler: (name, fn) => setButton(name, name === 'play' ? e => { moving = player.state.position; return fn(e); } : fn),
      setPositionState: s => real?.setPositionState(s),
      get metadata() { return real?.metadata; }, set metadata(m) { if (real) real.metadata = m; },
      set playbackState(s) { if (real) real.playbackState = s; },
    };
    const player = new Player(audio, { loadAudio: async () => sound, describe: () => ({ name: song.name, artwork: null, speed: 1 }), session });
    player.addEventListener('time', () => notice(player.state.position));
    player.setRepeat('one');
    player.playFrom([song.id], song.id);
    stopSound = () => player.songDeleted(song.id);
    return;
  }

  const url = URL.createObjectURL(sound);
  let place = 0, silent = false, helper = null;
  const play = (a = audio) => a.play()?.catch(e => note('refused ' + e.name));
  const tell = playing => {
    if (!real) return;
    real.playbackState = playing ? 'playing' : 'paused';
    const position = silent ? place : audio.currentTime;
    if (audio.duration > 0) try { real.setPositionState({ duration: song.duration, playbackRate: 1, position: Math.min(position, song.duration) }); } catch { /* only the bar */ }
  };
  audio.addEventListener('playing', () => {
    setButton('play', () => {
      moving = silent ? place : audio.currentTime;
      if (silent) {
        silent = false;
        audio.loop = false; audio.src = url;
        audio.addEventListener('loadedmetadata', () => { audio.currentTime = place; }, { once: true });
      }
      play();
    });
    setButton('pause', () => {
      if (way.silence !== 'swap') return audio.pause();
      if (silent) return;
      place = audio.currentTime; silent = true;
      audio.loop = true; audio.src = quiet();
      play();
      tell(false);
    });
    for (const name of ['nexttrack', 'previoustrack']) setButton(name, () => {});
    if (!silent) tell(true);
  });
  audio.addEventListener('pause', () => { if (!silent) tell(false); });
  audio.addEventListener('timeupdate', () => { if (!silent) notice(audio.currentTime); });
  audio.addEventListener('ended', () => play());
  if (real) real.metadata = new MediaMetadata({ title: song.name, artist: 'Sound test' });
  if (way.silence === 'beside') {
    helper = document.body.appendChild(el('audio', { loop: true }));
    watch(helper, 'silence-');
    helper.src = quiet();
    play(helper);
  }
  audio.src = url;
  if (way.pitch) setSpeed(audio, 1);
  play();
  stopSound = () => { for (const a of [audio, helper]) if (a) { a.pause(); a.removeAttribute('src'); a.load(); a.remove(); } };
}

// ---------- the screens ----------
const nextWay = () => {
  const said = Object.fromEntries(saved.results.map(r => [r.way, r.heard]));
  if (said.first === true && said.speed === false) return null;     // that already tells what is wrong
  return ORDER.find(way => !(way in said)) ?? null;
};

function askBattery() {
  show(el('p', {}, '2 to 5 short tests with one of your own songs. They show what your iPhone does when you pause on the lock screen.'),
    el('p', {}, 'Is your battery symbol yellow right now?'),
    el('div', { class: 'two' }, ...[['Yes', true], ['No', false]].map(([text, yellow]) =>
      button(text, () => { saved.yellow = yellow; save(); next(); }, ''))),
    backToApp());
}
const backToApp = () => el('button', { class: 'text-button', onclick: () => { localStorage.removeItem(KEY); location.href = './'; } }, 'Back to the app');

async function askToStart(key, problem = null) {
  title.textContent = `Test ${saved.results.length + 1}`;
  const store = await openStore();
  const songs = (await store.listSongs()).filter(s => s.duration < 600).sort((a, b) => b.duration - a.duration);
  if (!songs.length) return show(el('p', {}, 'Import a song in the app first, then come back here.'), backToApp());
  const sound = await store.getAudio(songs[0].id);
  store.close();
  show(problem && el('p', { class: 'soft' }, problem) || '',
    el('ol', {}, ...['Press Start. A song plays.', 'Lock your phone.', 'Press pause on the lock screen.', 'Count to 5, then press play there.',
      'Listen for 5 seconds. Is there sound?', 'Unlock your phone and come back here.'].map(t => el('li', {}, t))),
    button('Start', () => {
      begin(WAYS[key], songs[0], sound);
      show(el('p', {}, 'Playing. Lock your phone now, then pause, count to 5, press play and listen for 5 seconds.'));
      waitForReturn(key);
    }), backToApp());
}

function waitForReturn(key) {
  const changed = () => {
    note(document.hidden ? 'left' : 'back');
    if (document.hidden) return;
    setTimeout(() => {                                      // some things only happen once the phone is open
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', changed);
      const list = notes.slice();
      startedAt = 0;
      stopSound();
      if (!list.some(n => n.startsWith('PAUSE'))) return askToStart(key, 'The pause did not arrive. Try this one again.');
      askHeard(key, list);
    }, 1500);
  };
  document.addEventListener('visibilitychange', changed);
}

function askHeard(key, list) {
  show(el('p', {}, 'Did the sound come back while your phone was still locked?'),
    el('div', { class: 'two' }, ...[['Yes', true], ['No', false]].map(([text, heard]) => button(text, () => {
      saved.results.push({ way: key, heard, list }); save();
      location.reload();                                    // every test starts fresh
    }, ''))));
}

async function report() {
  title.textContent = 'Done, thank you!';
  const version = (await caches?.keys() ?? []).find(n => n.startsWith('benis-tunebox-'))?.slice(14) ?? 'unknown';
  const ios = navigator.userAgent.match(/(?:OS |Version\/)[\d_.]+/g)?.join(' ') ?? '';
  show(el('p', {}, 'Take a screenshot of this screen and send it to Claude.'),
    el('p', { class: 'result soft' }, `Version ${version}, ${ios || 'not an iPhone'}, battery yellow: ${saved.yellow ? 'yes' : 'no'}`),
    ...saved.results.map(r => el('div', { class: 'result' }, el('strong', {}, `${WAYS[r.way].name}: ${r.heard ? 'sound' : 'NO sound'}`), el('span', { class: 'soft' }, r.list.join(', ')))),
    button('Back to the app', () => { localStorage.removeItem(KEY); location.href = './'; }));
}

function next() {
  if (saved.yellow === null) return askBattery();
  const key = nextWay();
  return key ? askToStart(key) : report();
}
next();
