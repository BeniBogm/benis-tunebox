import { Player } from '../js/player.js';
import { extractSong } from '../js/extract.js';
import { makeClip } from './fixtures.js';
import { equal, near, ok, test } from './harness.js';

// Stands in for the phone's audio player, so a test can decide exactly when a song ends.
class FakeAudio extends EventTarget {
  paused = true; currentTime = 0; duration = 30; ended = false; loop = false; hasPlayed = false; stuck = false; onSound = () => {}; #src = '';
  constructor(log) { super(); this.log = log; }
  get src() { return this.#src; }
  set src(url) {
    this.#src = url; this.currentTime = 0; this.ended = this.stuck = false; this.playbackRate = this.defaultPlaybackRate ?? 1; this.paused = true; if (url.startsWith('blob:')) this.log.push('src');
    setTimeout(() => { if (this.#src === url) this.dispatchEvent(new Event('loadedmetadata')); });
  }
  play() {
    this.paused = this.ended = false; this.hasPlayed = true;
    this.onSound();
    this.dispatchEvent(new Event('play'));
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } }
  removeAttribute() { this.#src = ''; }
  load() {}
  finish() {      // a real phone also says "paused" at the end of every song
    this.paused = this.ended = true;
    this.dispatchEvent(new Event('pause'));
    this.dispatchEvent(new Event('ended'));
  }
}
const settle = () => new Promise(r => setTimeout(r, 20));

function setUp({ broken = [], speeds = {}, details = {} } = {}) {
  const log = [], problems = [], handlers = {};
  const audio = new FakeAudio(log);
  const session = {
    metadata: null, shown: {}, buttons: new Set(),
    // Any sound counts as playing, even silence. Saying "paused" only helps if you said "playing" before it.
    looksPlaying: false, said: 'none',
    get playbackState() { return this.said; },
    set playbackState(state) { if (this.said === 'playing' && state !== 'playing') this.looksPlaying = false; this.said = state; },
    // iPhone forgets which buttons to show if it is told before any sound has played.
    setActionHandler(name, fn) { handlers[name] = fn; if (audio.hasPlayed) this.buttons[fn ? 'add' : 'delete'](name); },
    setPositionState(state) { this.shown = state; },
  };
  // On the lock screen, iPhone puts the app to sleep about 10 seconds after its sound stops. Then buttons do nothing.
  const press = button => { if (!audio.paused) return handlers[button](); };
  // There is only one button for play and pause. What it does depends on what iPhone thinks is going on.
  const pressMiddle = () => press(session.looksPlaying ? 'pause' : 'play');
  audio.onSound = () => { session.looksPlaying = true; };
  const page = Object.assign(new EventTarget(), { hidden: false });
  const look = hidden => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); };
  const leave = () => look(true), comeBack = () => look(false);
  // A song that was really paused says it plays when you press play on the lock screen, but it does not move.
  audio.addEventListener('pause', () => { audio.stuck = true; });
  const hasSound = () => player.state.playing && !(audio.stuck && page.hidden);
  const player = new Player(audio, {
    loadAudio: async id => { log.push('load ' + id); if (broken.includes(id)) throw new Error('gone'); return new Blob([id]); },
    describe: id => ({ name: 'Song ' + id, speed: speeds[id], ...details[id] }),
    session, page,
  });
  player.addEventListener('problem', e => problems.push(e.detail.id));
  return { log, problems, handlers, press, pressMiddle, hasSound, leave, comeBack, audio, session, player };
}
const ABC = ['a', 'b', 'c'];

test('player: the next song starts the instant one ends, with no waiting', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  equal(log, ['load a', 'src', 'load b'], 'b is loaded while a is playing');
  log.length = 0;
  audio.finish();
  equal(log[0], 'src', 'first thing that happens when a ends');
  equal([player.state.id, player.state.playing], ['b', true], 'now playing');
});

test('player: stops after the last song, then can be played again', async () => {
  const { player, audio } = setUp();
  await player.playFrom(['a'], 'a'); await settle();
  audio.finish();
  equal([player.state.id, player.state.playing], ['a', false], 'after the end');
  player.toggle();
  equal(player.state.playing, true, 'after pressing play');
});

test('player: repeat one plays the same song again', async () => {
  const { player, audio, log } = setUp();
  player.setRepeat('one');
  await player.playFrom(ABC, 'a'); await settle();
  audio.finish(); audio.finish();
  equal([player.state.id, player.state.playing, log], ['a', true, ['load a', 'src']], 'state');
});

test('player: turning repeat on at the last song gets the first one ready', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'c'); await settle();
  await player.setRepeat('all');
  log.length = 0;
  audio.finish();
  equal([log[0], player.state.id], ['src', 'a'], 'state');
});

test('player: back restarts the song after 3 seconds, before that it goes back one', async () => {
  const { player, audio } = setUp();
  await player.playFrom(ABC, 'b'); await settle();
  audio.currentTime = 10;
  player.previous();
  equal([player.state.id, audio.currentTime], ['b', 0], 'after 10 seconds');
  await player.previous();
  equal(player.state.id, 'a', 'at the start');
});

test('player: tapping fast ends on the last song tapped', async () => {
  const { player, log } = setUp();
  await Promise.all([player.playFrom(ABC, 'a'), player.next(), player.next()]); await settle();
  equal(player.state.id, 'c', 'song');
  equal(log.filter(x => x === 'src').length, 1, 'songs actually started');
});

test('player: deleting the playing song moves on, deleting the only song stops', async () => {
  const { player, session } = setUp();
  await player.playFrom(['a', 'b'], 'a'); await settle();
  await player.songDeleted('a'); await settle();
  equal([player.state.id, player.state.playing], ['b', true], 'after deleting a');
  await player.songDeleted('b');
  equal([player.state.id, player.state.playing, session.metadata], [null, false, null], 'after deleting b');
});

test('player: a song deleted while waiting its turn is not played', async () => {
  const { player, audio } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  await player.songDeleted('b'); await settle();
  audio.finish();
  equal(player.state.id, 'c', 'song after a');
});

test('player: a broken song is reported and skipped; if all are broken it stops', async () => {
  const one = setUp({ broken: ['b'] });
  await one.player.playFrom(ABC, 'b'); await settle();
  equal([one.problems, one.player.state.id], [['b'], 'c'], 'one broken');
  const all = setUp({ broken: ABC });
  await all.player.playFrom(ABC, 'a'); await settle();
  equal([all.problems, all.player.state.id], [ABC, null], 'all broken');
});

test('player: the lock screen shows the song and its buttons work', async () => {
  const { player, handlers, session } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  equal([session.metadata.title, session.playbackState], ['Song a', 'playing'], 'shown');
  await handlers.nexttrack();
  equal([session.metadata.title, player.state.playing], ['Song b', true], 'after next');
  handlers.pause();
  equal(session.playbackState, 'paused', 'after pause');
  handlers.play();
  equal(session.playbackState, 'playing', 'after play');
  ok(!handlers.seekforward && !handlers.seekbackward, 'iPhone would show skip-10-seconds instead of next');
});

test('player: moving songs in the playing list changes what comes next', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  await player.listChanged(['a', 'c', 'b']); await settle();
  log.length = 0;
  audio.finish();
  equal([log[0], player.state.id], ['src', 'c'], 'after a');
});

test('player: every song plays at its own speed', async () => {
  const speeds = { a: 0.8 };
  const { player, audio } = setUp({ speeds });
  await player.playFrom(ABC, 'a'); await settle();
  equal([audio.playbackRate, audio.preservesPitch, player.state.speed], [0.8, false, 0.8], 'slowed song');
  audio.finish();
  equal(audio.playbackRate, 1, 'next song');
  speeds.b = 1.25;
  player.songEdited('b', { newSound: false });
  equal([audio.playbackRate, player.state.playing], [1.25, true], 'changed while playing');
});

test('player: a trimmed song is loaded again, right away or on the next play', async () => {
  const { player, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  log.length = 0;
  await player.songEdited('a', { newSound: true }); await settle();
  equal([log.slice(0, 2), player.state.playing], [['load a', 'src'], true], 'while playing');
  player.pause();
  log.length = 0;
  await player.songEdited('a', { newSound: true });
  equal([log, player.state.playing], [[], false], 'while paused it stays paused');
  await player.toggle(); await settle();
  equal([log.slice(0, 2), player.state.playing], [['load a', 'src'], true], 'on the next play');
});

test('player: a song that was trimmed while waiting its turn is loaded fresh', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  log.length = 0;
  await player.songEdited('b', { newSound: true }); await settle();
  equal(log, ['load b'], 'loaded again');
  audio.finish();
  equal(log[1], 'src', 'and ready when a ends');
});

test('player: says when a song starts, also when it repeats or restarts', async () => {
  const { player, audio } = setUp();
  const starts = [];
  player.addEventListener('start', e => starts.push(e.detail.id));
  player.setRepeat('one');
  await player.playFrom(['a', 'b'], 'a'); await settle();
  audio.finish();
  player.pause(); player.toggle(); await settle();
  equal(starts, ['a', 'a'], 'repeat counts, pause does not');
  audio.currentTime = 9; player.previous();
  equal(starts.length, 3, 'going back to the start counts');
  player.setRepeat('off');
  await player.next(); await settle();
  audio.finish(); player.toggle();
  equal(starts, ['a', 'a', 'a', 'b', 'b'], 'playing again after the end counts');
});

test('player: play on the lock screen still works after a long pause there', async () => {
  const { player, audio, press, session, log } = setUp({ speeds: { a: 0.8 } });
  const starts = [];
  player.addEventListener('start', e => starts.push(e.detail.id));
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  await press('pause'); await settle();
  equal([player.state.playing, player.state.position, player.state.duration], [false, 12, 30], 'the app shows it as paused');
  equal([session.playbackState, session.shown.position, session.shown.duration], ['paused', 12, 30], 'and so does the lock screen');
  ok(session.shown.playbackRate < 0.01, 'where the time stands still');
  equal([audio.paused, audio.loop, audio.src.startsWith('blob:')], [false, true, true], 'while silence keeps the app awake');
  audio.currentTime = 1.5;                     // the silence runs
  equal(player.state.position, 12, 'the song stays where it was');
  log.length = 0;
  await press('play');
  equal([log, audio.loop, player.state.position, player.state.playing], [['src'], false, 12, true], 'the song is back');
  await settle();
  equal([audio.currentTime, player.state.position, audio.playbackRate, session.playbackState], [12, 12, 0.8, 'playing'], 'and goes on');
  equal(session.shown.playbackRate, 0.8, 'the time runs again');
  equal(starts, ['a'], 'without counting as a new start');
});

test('player: next, back and jumping work from the lock screen after a long pause', async () => {
  const { player, audio, press, session } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  await press('pause');
  await press('nexttrack'); await settle();
  equal([player.state.id, player.state.playing, audio.loop, audio.currentTime], ['b', true, false, 0], 'next');
  audio.currentTime = 12;
  await press('pause');
  player.seek(20);
  equal([player.state.playing, player.state.position, session.shown.position], [false, 20, 20], 'jumping while paused');
  await press('play');
  player.seek(25); await settle();             // and again before the song is back in
  equal([audio.currentTime, player.state.playing], [25, true], 'plays from there');
});

test('player: pressing pause twice on the lock screen never starts the music', async () => {
  const { player, audio, press } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  await press('pause'); await press('pause'); await settle();
  equal([player.state.playing, player.state.position], [false, 12], 'state');
});

test('player: the silence stops by itself after a while, and when another app plays something', async () => {
  const realNow = Date.now;
  try {
    const { player, audio, press } = setUp();
    await player.playFrom(ABC, 'a'); await settle();
    audio.currentTime = 12;
    await press('pause');
    Date.now = () => realNow() + 29 * 60_000; audio.dispatchEvent(new Event('timeupdate'));
    equal(audio.paused, false, 'after 29 minutes');
    Date.now = () => realNow() + 31 * 60_000; audio.dispatchEvent(new Event('timeupdate'));
    equal([audio.paused, player.state.playing, player.state.position], [true, false, 12], 'after 31 minutes');
    player.toggle(); await settle();
    equal([audio.currentTime, player.state.playing], [12, true], 'the app can still play it');
    await press('pause'); audio.pause();       // another app takes over the sound
    equal([player.state.playing, player.state.position], [false, 12], 'taken over');
    player.toggle(); await settle();
    equal([audio.currentTime, player.state.playing], [12, true], 'and played again');
  } finally { Date.now = realNow; }
});

test('player: if the silence cannot play, the song is only paused, not skipped', async () => {
  const { player, press, audio, problems } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  await press('pause');
  audio.paused = true; audio.dispatchEvent(new Event('error'));
  equal([player.state.id, player.state.playing, problems], ['a', false, []], 'state');
  player.toggle(); await settle();
  equal([audio.currentTime, player.state.playing], [12, true], 'plays on');
});

test('player: a pause inside the app is a real pause', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  log.length = 0;
  player.toggle();
  equal([audio.paused, log], [true, []], 'paused');
  player.toggle();
  equal([player.state.playing, log], [true, []], 'playing again');
});

test('player: play on the lock screen works after a pause inside the app', async () => {
  const { player, audio, press, leave, comeBack, session, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  player.toggle();
  equal(audio.paused, true, 'no silence while the app is open');
  leave(); await settle();
  equal([audio.paused, audio.loop, player.state.playing, player.state.position], [false, true, false, 12], 'silence once you leave');
  equal([session.playbackState, session.shown.position, session.shown.playbackRate < 0.01], ['paused', 12, true], 'lock screen');
  await press('pause');                       // it can look like it is playing, so you may press this first
  equal([player.state.playing, player.state.position], [false, 12], 'pause does not start it');
  log.length = 0;
  await press('play'); await settle();
  equal([log, audio.currentTime, audio.loop, player.state.playing], [['src'], 12, false, true], 'play does');
  comeBack(); player.toggle(); leave(); comeBack(); player.toggle(); await settle();
  equal([audio.currentTime, player.state.playing], [12, true], 'and so does play in the app');
});

test('player: one press on the lock screen brings the sound back, wherever you paused', async () => {
  const { player, audio, pressMiddle, hasSound, leave, comeBack } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  leave();
  await pressMiddle(); equal(player.state.playing, false, 'paused on the lock screen');
  await pressMiddle(); await settle();
  equal([hasSound(), audio.currentTime], [true, 12], 'sound after pausing on the lock screen');
  comeBack(); player.toggle(); await settle();
  equal(player.state.playing, false, 'paused in the app');
  leave(); await settle();
  await pressMiddle(); await settle();
  equal([hasSound(), audio.currentTime], [true, 12], 'sound after pausing in the app');
  comeBack(); player.toggle(); leave(); comeBack(); leave(); await settle();
  await pressMiddle(); await settle();
  equal([hasSound(), audio.currentTime], [true, 12], 'also after opening the app in between');
});

test('player: if iPhone still shows pause while paused, pressing it makes the next press play', async () => {
  const { player, audio, session, pressMiddle, hasSound, leave } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  player.toggle(); leave(); await settle();
  session.looksPlaying = true;
  await pressMiddle(); await settle();
  equal([player.state.playing, player.state.position], [false, 12], 'still paused');
  await pressMiddle(); await settle();
  equal([hasSound(), audio.currentTime], [true, 12], 'sound');
});

test('player: leaving the app only starts silence if you paused it yourself, not long ago', async () => {
  const realNow = Date.now;
  try {
    const { player, audio, leave, comeBack, log } = setUp();
    leave(); comeBack();
    await player.playFrom(ABC, 'a'); await settle();
    log.length = 0;
    leave(); comeBack();
    equal([log, player.state.playing], [[], true], 'a playing song is left alone');
    leave(); audio.pause(); comeBack(); leave();        // another music app started, which pauses ours
    equal([log, audio.paused], [[], true], 'does not take the sound back from another app');
    comeBack(); player.toggle(); player.toggle();
    audio.dispatchEvent(new Event('playing'));           // arrives late when you tap fast
    leave();
    equal(audio.paused, false, 'silence');
    audio.pause(); comeBack(); leave();                  // another app started during the silence
    equal(audio.paused, true, 'does not take it back then either');
    await audio.play();                                  // a phone call ended: the phone goes on by itself
    comeBack(); audio.pause(); leave();
    equal(audio.paused, false, 'but after a phone call it goes on');
    comeBack(); player.toggle(); await settle(); player.toggle();
    Date.now = () => realNow() + 31 * 60_000; leave();
    equal(audio.paused, true, 'paused half an hour ago');
  } finally { Date.now = realNow; }
});

test('player: a song that is trimmed or deleted during a long pause is handled', async () => {
  const { player, press, audio, session } = setUp();
  await player.playFrom(['a', 'b'], 'a'); await settle();
  audio.currentTime = 12;
  await press('pause');
  await player.songEdited('a', { newSound: true });
  equal(player.state.playing, false, 'still paused after trimming');
  await player.toggle(); await settle();
  equal([player.state.id, player.state.playing, player.state.position, audio.loop], ['a', true, 0, false], 'plays the trimmed song');
  await press('pause');
  await player.songDeleted('a');
  equal([player.state.id, player.state.playing, session.metadata, audio.paused, audio.loop], [null, false, null, true, false], 'after deleting');
});

test('player: next and back show on the lock screen from the very first song', async () => {
  const { player, session } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  equal([...session.buttons].sort(), ['nexttrack', 'pause', 'play', 'previoustrack', 'seekto'], 'buttons');
});

test('player: with real songs, play after a pause on the lock screen goes on from the same place, then into the next song', async () => {
  const songs = {};
  for (const id of ['a', 'b']) songs[id] = await extractSong(await makeClip({ seconds: 4 }));
  const audio = Object.assign(new Audio(), { muted: true });      // browsers let a test play without a tap if it is muted
  const handlers = {}, positions = [], wait = ms => new Promise(r => setTimeout(r, ms));
  const player = new Player(audio, {
    loadAudio: async id => new Blob([songs[id].buffer], { type: songs[id].type }),
    describe: id => ({ name: id, speed: 1.25 }),
    session: { metadata: null, setActionHandler: (name, fn) => { handlers[name] = fn; }, setPositionState() {} },
  });
  const until = async (what, isTrue) => {
    for (let i = 0; i < 100; i++) { if (isTrue()) return; await wait(50); }
    ok(false, 'waited too long for: ' + what);
  };
  await player.playFrom(['a', 'b'], 'a');
  await until('the first song to play', () => player.state.position > 1);
  handlers.pause();
  const at = player.state.position;
  player.addEventListener('time', () => positions.push(player.state.position));
  player.addEventListener('change', () => positions.push(player.state.position));
  await wait(2600);                            // longer than the silence, so it has to repeat
  equal([audio.paused, player.state.playing, player.state.position], [false, false, at], 'awake, but paused');
  handlers.play(); handlers.pause(); handlers.play();      // fumbling with the buttons
  await until('it to go on', () => player.state.position > at + 0.5);
  ok(Math.min(...positions) >= at - 0.05, `never jumps back from ${at}: ${positions}`);
  equal(audio.playbackRate, 1.25, 'still at its own speed');
  await until('the next song', () => player.state.id === 'b' && player.state.position > 0.2);
  near(audio.duration, 4, 0.2, 'length of the next song');
  await player.songDeleted('a'); await player.songDeleted('b');
});

test('player: the lock screen shows the artist and both addresses of the cover, also after a change', async () => {
  const details = { a: { artist: 'Wham!', covers: ['https://x.test/cover/a?v=1', 'blob:https://x.test/1'] } };
  const { player, session } = setUp({ details });
  const shown = () => [session.metadata.artist, session.metadata.artwork.map(p => p.src)];
  await player.playFrom(ABC, 'a'); await settle();
  equal(shown(), ['Wham!', details.a.covers], 'at first');
  details.a = { artist: '', covers: [] };
  player.songEdited('a', { newSound: false });
  equal(shown(), ['Benis Tunebox', []], 'after the change');
  const same = session.metadata;
  player.seek(5); player.pause();
  ok(session.metadata === same, 'sent again although nothing changed');
});

test('player: a song chosen to play next comes first, then the list goes on', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  await player.playNext('z'); await settle();
  equal(player.state.chosen, ['z'], 'waiting');
  ok(log.includes('load z'), 'got ready ahead of time');
  const heard = [];
  for (let i = 0; i < 3; i++) { audio.finish(); heard.push(player.state.id); await settle(); }
  equal([heard, player.state.chosen], [['z', 'b', 'c'], []], 'order');
});

test('player: play next still counts after picking another song, and can be taken back', async () => {
  const { player, audio } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  await player.playNext('z');
  await player.playFrom(['x', 'y'], 'x'); await settle();
  audio.finish(); await settle();
  equal(player.state.id, 'z', 'after picking another song');
  await player.playNext('a'); await player.dontPlayNext('a'); await settle();
  audio.finish(); await settle();
  equal(player.state.id, 'y', 'after taking it back');
});

test('player: play next starts right away when nothing is playing any more', async () => {
  const { player, audio } = setUp();
  await player.playNext('z'); await settle();
  equal([player.state.id, player.state.playing], ['z', true], 'nothing loaded');
  audio.finish(); await settle();
  equal(player.state.playing, false, 'stopped at the end');
  await player.playNext('b'); await settle();
  equal([player.state.id, player.state.playing], ['b', true], 'after the end');
});

test('player: play next waits its turn during a pause on the lock screen', async () => {
  const { player, press, pressMiddle, audio, leave } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  await player.playNext('z');
  leave(); pressMiddle(); await settle();
  equal([player.state.id, player.state.playing], ['a', false], 'paused');
  pressMiddle(); await settle();
  equal([player.state.id, player.state.playing], ['a', true], 'same song goes on');
  await press('nexttrack'); await settle();
  equal([player.state.id, player.state.playing], ['z', true], 'next button');
});

test('player: a chosen song that is deleted or broken is skipped', async () => {
  const { player, audio, problems } = setUp({ broken: ['z'] });
  await player.playFrom(ABC, 'a'); await settle();
  await player.playNext('z'); await player.playNext('y'); await settle();
  player.songDeleted('y');
  audio.finish(); await settle();
  equal([player.state.id, problems], ['b', ['z']], 'goes on with the list');
});
