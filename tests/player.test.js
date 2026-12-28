import { Player } from '../js/player.js';
import { equal, ok, test } from './harness.js';

// Stands in for the phone's audio player, so a test can decide exactly when a song ends.
class FakeAudio extends EventTarget {
  paused = true; currentTime = 0; duration = 30; #src = '';
  constructor(log) { super(); this.log = log; }
  get src() { return this.#src; }
  set src(url) { this.#src = url; this.currentTime = 0; this.paused = true; if (url.startsWith('blob:')) this.log.push('src'); }
  play() { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } }
  removeAttribute() { this.#src = ''; }
  load() {}
  finish() { this.paused = true; this.dispatchEvent(new Event('ended')); }
}
const settle = () => new Promise(r => setTimeout(r, 20));

function setUp({ broken = [] } = {}) {
  const log = [], problems = [], handlers = {};
  const audio = new FakeAudio(log);
  const session = { metadata: null, setActionHandler: (name, fn) => { handlers[name] = fn; }, setPositionState() {} };
  const player = new Player(audio, {
    loadAudio: async id => { log.push('load ' + id); if (broken.includes(id)) throw new Error('gone'); return new Blob([id]); },
    describe: id => ({ name: 'Song ' + id, artwork: null }),
    session,
  });
  player.addEventListener('problem', e => problems.push(e.detail.id));
  return { log, problems, handlers, audio, session, player };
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
