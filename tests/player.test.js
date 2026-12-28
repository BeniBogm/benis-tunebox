import { Player } from '../js/player.js';
import { extractSong } from '../js/extract.js';
import { makeClip } from './fixtures.js';
import { equal, near, ok, test } from './harness.js';

// Stands in for the phone's audio player, so a test can decide exactly when a song ends.
class FakeAudio extends EventTarget {
  paused = true; currentTime = 0; duration = 30; ended = false; calls = []; #src = '';
  constructor(log) { super(); this.log = log; }
  get src() { return this.#src; }
  set src(url) {
    this.#src = url; this.currentTime = 0; this.ended = false; this.playbackRate = this.defaultPlaybackRate ?? 1; this.paused = true; if (url.startsWith('blob:')) this.log.push('src');
    setTimeout(() => { if (this.#src === url) this.dispatchEvent(new Event('loadedmetadata')); });
  }
  play() { this.calls.push('play'); this.paused = this.ended = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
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

function setUp({ broken = [], speeds = {} } = {}) {
  const log = [], problems = [], handlers = {};
  const audio = new FakeAudio(log);
  const buttons = [];
  const session = { metadata: null, setActionHandler: (name, fn) => { handlers[name] = fn; buttons.push([name, fn !== null]); }, setPositionState() {} };
  const soundSession = { set type(kind) { audio.calls.push(kind); } };
  const player = new Player(audio, {
    loadAudio: async id => { log.push('load ' + id); if (broken.includes(id)) throw new Error('gone'); return new Blob([id]); },
    describe: id => ({ name: 'Song ' + id, artwork: null, speed: speeds[id] }),
    session, soundSession,
  });
  player.addEventListener('problem', e => problems.push(e.detail.id));
  return { log, problems, handlers, buttons, audio, session, player };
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
  ok(!('seekforward' in handlers) && !('seekbackward' in handlers), 'iPhone would show skip-10-seconds instead of next');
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

// After a pause iPhone may play without any sound, and forget the next and back buttons, until it is told everything again.
const AWAKE = ['transient-solo', 'playback', 'play'];

test('player: play after a pause brings the sound back, from the same place', async () => {
  const { player, audio, log, handlers } = setUp({ speeds: { a: 0.8 } });
  const starts = [];
  player.addEventListener('start', e => starts.push(e.detail.id));
  await player.playFrom(ABC, 'a'); await settle();
  equal(audio.calls.filter(c => c !== 'play'), [], 'nothing special on the first play');
  audio.currentTime = 12;
  handlers.pause();
  log.length = audio.calls.length = 0;
  handlers.play();
  equal(audio.calls, AWAKE, 'told before it plays');
  equal(log, ['src'], 'the same song, put in again');
  audio.currentTime = 0;                       // some phones only accept a position once they know the song
  equal([player.state.position, player.state.duration], [12, 30], 'the bar does not jump meanwhile');
  audio.dispatchEvent(new Event('loadedmetadata'));
  equal([audio.currentTime, player.state.position, player.state.playing, audio.playbackRate], [12, 12, true, 0.8], 'goes on');
  equal(starts, ['a'], 'does not count as a new start');
});

test('player: play after a pause brings the lock screen buttons back', async () => {
  const { player, buttons, handlers } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  handlers.pause();
  buttons.length = 0;
  handlers.play();
  await new Promise(r => setTimeout(r, 200));
  equal(buttons, [['seekto', false], ['seekto', true]], 'one goes and comes back, which makes the phone read them all again');
});

test('player: a song that follows by itself leaves the sound settings alone', async () => {
  const { player, audio } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.finish(); await settle();
  audio.finish(); await settle();
  equal([player.state.id, audio.calls.filter(c => c !== 'play')], ['c', []], 'a locked phone could stop if these change while playing');
});

test('player: after a pause, another song or the end of the list has sound too', async () => {
  const { player, audio, log } = setUp();
  await player.playFrom(ABC, 'b'); await settle();
  player.pause();
  log.length = audio.calls.length = 0;
  await player.next(); await settle();
  equal([audio.calls, log.filter(x => x === 'src').length, player.state.id], [AWAKE, 1, 'c'], 'next song');
  audio.currentTime = 30;
  audio.finish();
  audio.calls.length = 0;
  player.toggle();
  audio.dispatchEvent(new Event('loadedmetadata'));
  equal([audio.calls, audio.currentTime, player.state.playing], [AWAKE, 0, true], 'played again after the end, from the start');
});

test('player: jumping in the song right after pressing play is kept', async () => {
  const { player, audio } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.currentTime = 12;
  player.pause(); player.toggle();
  player.seek(20);
  audio.dispatchEvent(new Event('loadedmetadata'));
  equal(audio.currentTime, 20, 'position');
});

test('player: after the end, going back into the song plays from there', async () => {
  const { player, audio } = setUp();
  await player.playFrom(['a'], 'a'); await settle();
  audio.finish();
  player.seek(9);
  audio.ended = false;                         // as on a real phone
  player.toggle();
  audio.dispatchEvent(new Event('loadedmetadata'));
  equal([audio.currentTime, player.state.playing], [9, true], 'position');
});

test('player: when the phone starts the music again by itself, nothing is changed while it plays', async () => {
  const { player, audio } = setUp();
  await player.playFrom(ABC, 'a'); await settle();
  audio.pause(); await audio.play();           // a phone call came and went
  audio.dispatchEvent(new Event('playing'));
  await player.next(); await settle();
  equal(audio.calls.filter(c => c !== 'play'), [], 'sound settings');
});

test('player: with real songs, a pause and play goes on from the same place and then into the next song', async () => {
  const songs = {};
  for (const id of ['a', 'b']) songs[id] = await extractSong(await makeClip({ seconds: 4 }));
  const audio = Object.assign(new Audio(), { muted: true });      // browsers let a test play without a tap if it is muted
  const handlers = {}, positions = [], wait = ms => new Promise(r => setTimeout(r, ms));
  const player = new Player(audio, {
    loadAudio: async id => new Blob([songs[id].buffer], { type: songs[id].type }),
    describe: id => ({ name: id, artwork: null, speed: 1.25 }),
    session: { metadata: null, setActionHandler: (name, fn) => { handlers[name] = fn; }, setPositionState() {} },
  });
  const until = async (what, isTrue) => {
    for (let i = 0; i < 100; i++) { if (isTrue()) return; await wait(50); }
    ok(false, 'waited too long for: ' + what);
  };
  await player.playFrom(['a', 'b'], 'a');
  await until('the first song to play', () => player.state.position > 1);
  handlers.pause(); await wait(300);
  const at = player.state.position;
  player.addEventListener('time', () => positions.push(audio.currentTime));
  player.addEventListener('change', () => positions.push(player.state.position));
  handlers.play();
  await until('it to go on', () => player.state.position > at + 0.5);
  ok(Math.min(...positions) >= at - 0.05, `never jumps back from ${at}: ${positions}`);
  equal(audio.playbackRate, 1.25, 'still at its own speed');
  await until('the next song', () => player.state.id === 'b' && player.state.position > 0.2);
  near(audio.duration, 4, 0.2, 'length of the next song');
  await player.songDeleted('a'); await player.songDeleted('b');
});
