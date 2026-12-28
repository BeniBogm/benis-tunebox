// Plays songs one after another, including while the phone is locked.
import { Queue } from './queue.js';

// A moment of silence, used once to get iPhone's permission to play during the first tap.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

// After a real pause, play on the lock screen gives no sound: iPhone says the song plays, but it does not move
// (seen on an iPhone in December 2026). It may also put the app to sleep when there is no sound. So while a song is
// paused and you are not in the app, it plays silence instead. Not forever, to save battery.
const STAY_AWAKE = 30 * 60_000;

let quietUrl = null;
/** Two seconds of complete silence, made to be repeated. */
function quiet() {
  if (quietUrl) return quietUrl;
  const rate = 8000, samples = rate * 2, v = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, samples * 2, true);
  return quietUrl = URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }));
}

/** Slower also sounds deeper and faster sounds higher, like a record. */
export function setSpeed(audio, speed) {
  audio.preservesPitch = false;
  audio.webkitPreservesPitch = false;
  audio.defaultPlaybackRate = speed;      // kept when a new song is loaded
  audio.playbackRate = speed;
}

export class Player extends EventTarget {
  #audio;
  #load;
  #describe;
  #session;
  #queue = null;
  #shuffle = false;
  #repeat = 'off';
  #allowed = false;   // has iPhone let us play yet?
  #loadedId = null;   // the song that is in the audio element
  #url = null;
  #ready = null;      // {id, url}: the next song, loaded ahead of time
  #turn = 0;          // goes up with every new request, so slow old ones can be dropped
  #failsInARow = 0;
  #edited = false;    // the sound was changed while paused: load it again before playing
  #shown = '';        // what the lock screen says now
  #finished = false;  // played to the end, so the next play is a new start
  #pausedByYou = false;   // and not because another app took over the sound
  #silent = false;    // paused: the audio element holds silence instead of the song
  #silentUntil = 0;
  #parked = null;     // {position, duration} of the song, from the silence until the song is loaded again

  constructor(audio, { loadAudio, describe, session = navigator.mediaSession, page = document }) {
    super();
    this.#audio = audio;
    this.#load = loadAudio;
    this.#describe = describe;
    this.#session = session;
    audio.addEventListener('ended', () => this.#onEnded());
    audio.addEventListener('error', () => { if (this.#loadedId && !this.#silent) this.#onBroken(this.#loadedId); });
    audio.addEventListener('playing', () => {
      this.#connectLockScreen();    // iPhone ignores these until there is sound
      if (!this.#loadedId) return;
      if (!audio.paused) this.#pausedByYou = this.#silent;     // silence can also go on by itself, like after a phone call
      this.#failsInARow = 0;
      if (audio.playbackRate !== this.state.speed) setSpeed(audio, this.state.speed);   // in case the phone reset it
    });
    audio.addEventListener('loadedmetadata', () => this.#unpark());
    // Silence that stops while you are away was stopped by another app. Do not take the sound back from it later.
    audio.addEventListener('pause', () => { if (this.#silent && page.hidden && audio.paused) this.#pausedByYou = false; });
    page.addEventListener('visibilitychange', () => {
      if (page.hidden && this.#pausedByYou && this.#loadedId && Date.now() < this.#silentUntil) this.#stayAwake();
    });
    for (const e of ['play', 'pause', 'durationchange', 'seeked']) audio.addEventListener(e, () => { if (!this.#silent) this.#changed(); });
    audio.addEventListener('timeupdate', () => {
      if (!this.#silent) this.dispatchEvent(new Event('time'));
      else if (Date.now() > this.#silentUntil) audio.pause();
    });
    this.#connectLockScreen();
  }

  get state() {
    const loaded = this.#loadedId !== null;
    const { position, duration } = this.#parked ?? { position: this.#audio.currentTime, duration: this.#audio.duration };
    return {
      id: this.#queue?.current ?? null,
      playing: loaded && !this.#silent && !this.#audio.paused,
      position: loaded ? position : 0,
      duration: loaded && Number.isFinite(duration) ? duration : 0,
      speed: loaded ? this.#describe(this.#loadedId).speed ?? 1 : 1,
      shuffle: this.#shuffle,
      repeat: this.#repeat,
      chosen: this.#queue?.chosen ?? [],
    };
  }

  playFrom(ids, startId) {
    this.#askPermission();
    this.#failsInARow = 0;
    this.#queue = new Queue(ids, startId, { shuffle: this.#shuffle, chosen: this.#queue?.chosen });
    return this.#start();
  }

  toggle() {
    if (!this.#loadedId) return;
    if (!this.state.playing) return this.#resume();
    this.#youPaused();
    this.#audio.pause();
  }

  pause() { this.#audio.pause(); }

  next() {
    if (!this.#queue) return;
    this.#queue.skip();
    return this.#start();
  }

  previous() {
    if (!this.#queue) return;
    if (this.state.position > 3) {
      this.seek(0);
      this.#announceStart();
      return;
    }
    this.#queue.back();
    return this.#start();
  }

  seek(seconds) {
    if (!this.#loadedId) return;
    if (this.#parked) this.#parked.position = seconds;
    if (this.#silent) return this.#changed();
    this.#audio.currentTime = seconds;
  }

  setShuffle(on) {
    this.#shuffle = on;
    this.#queue?.setShuffle(on);
    this.#changed();
    return this.#prepareNext();
  }

  setRepeat(mode) {
    this.#repeat = mode;
    this.#changed();
    return this.#prepareNext();
  }

  /** Plays this song when the current one is done, without changing any list. */
  playNext(id) {
    if (!this.#queue) return this.playFrom([id], id);
    this.#queue.choose(id);
    if (this.#finished && !this.state.playing) return this.next();      // the music had stopped, so its turn is now
    this.#changed();
    return this.#prepareNext();
  }

  dontPlayNext(id) {
    this.#queue?.unchoose(id);
    this.#changed();
    return this.#prepareNext();
  }

  /** Call when the list being played has changed. */
  listChanged(ids) {
    this.#queue?.update(ids);
    return this.#prepareNext();
  }

  /** Call after a song was edited. `newSound`: the sound itself is different now. */
  songEdited(id, { newSound }) {
    if (newSound && this.#ready?.id === id) {
      URL.revokeObjectURL(this.#takeReady().url);
      this.#prepareNext();
    }
    if (this.#loadedId !== id) return;
    if (newSound && this.state.playing) return this.#start();
    if (newSound) {
      this.#edited = true;
      this.seek(0);
    }
    setSpeed(this.#audio, this.state.speed);
    this.#changed();
  }

  songDeleted(id) {
    if (!this.#queue) return;
    const wasCurrent = this.#queue.current === id;
    const wasPlaying = this.state.playing;
    this.#queue.remove(id);
    if (!wasCurrent) return this.#prepareNext();
    if (this.#queue.current && wasPlaying) return this.#start();
    this.#stop();
  }

  // ---------- moving between songs ----------
  #onEnded() {
    if (!this.#loadedId || this.#silent) return;
    const next = this.#queue.advance(this.#repeat);
    this.#finished = true;
    if (next === null) return this.#changed();
    if (next === this.#loadedId) return this.#resume();
    // Must happen right now, not after waiting for anything: a locked iPhone may freeze us in the silence.
    if (this.#ready?.id === next) return this.#swapIn(this.#takeReady());
    return this.#start();
  }

  async #start() {
    const id = this.#queue.current;
    const turn = ++this.#turn;
    this.#changed();
    if (id === null) return this.#stop();
    if (this.#ready?.id === id) return this.#swapIn(this.#takeReady());
    let song;
    try {
      song = { id, url: URL.createObjectURL(await this.#load(id)) };
    } catch {
      if (turn === this.#turn) this.#onBroken(id);
      return;
    }
    if (turn !== this.#turn) return URL.revokeObjectURL(song.url);
    return this.#swapIn(song);
  }

  #swapIn({ id, url }) {
    const old = this.#url;
    this.#turn++;
    this.#url = url;
    this.#loadedId = id;
    this.#edited = this.#finished = false;
    this.#parked = null;
    this.#putIn(url);
    this.#announceStart();
    this.#play();
    if (old) URL.revokeObjectURL(old);
    this.#changed();
    return this.#prepareNext();
  }

  /** Always followed by play(): setting src right before it avoids an iOS 26 bug where there is no sound. */
  #putIn(url) {
    this.#silent = false;
    this.#audio.loop = false;
    this.#audio.src = url;
    setSpeed(this.#audio, this.state.speed);
  }

  // ---------- staying awake while paused ----------
  #youPaused() {
    this.#pausedByYou = true;
    this.#silentUntil = Date.now() + STAY_AWAKE;
  }

  #pausedOnLockScreen() {
    if (!this.state.playing && !this.#silent) return;
    this.#youPaused();
    this.#stayAwake();
  }

  /** Swaps the song for silence, so iPhone keeps the app awake and play still works later. */
  #stayAwake() {
    const { position, duration } = this.state;
    this.#parked = { position, duration };
    this.#silent = true;
    this.#audio.loop = true;
    this.#audio.src = quiet();
    this.#play();
    // iPhone takes silence for a playing song, and its button would pause it. Only a change from "playing" to "paused"
    // tells it otherwise, and after a pause in the app it is on "paused" already.
    if (this.#session) this.#session.playbackState = 'playing';
    this.#changed();
  }

  /** The song is back in the audio element: go to where it was. */
  #unpark() {
    if (this.#silent || !this.#parked || this.#audio.readyState === 0) return;    // 0: this was still about the silence
    const { position } = this.#parked;
    this.#parked = null;
    this.#audio.currentTime = position;
  }

  #resume() {
    if (this.#edited) return this.#start();
    if (this.#silent) this.#putIn(this.#url);
    if (this.#finished) {
      this.#finished = false;
      this.#announceStart();
    }
    this.#play();
  }

  #announceStart() {
    this.dispatchEvent(new CustomEvent('start', { detail: { id: this.#loadedId } }));
  }

  #play() {
    this.#audio.play()?.catch(() => this.#changed());   // refusals show as "paused"; broken files fire 'error'
  }

  async #prepareNext() {
    const id = this.#queue?.upNext(this.#repeat) ?? null;
    if (this.#ready?.id === id) return;
    if (this.#ready) URL.revokeObjectURL(this.#takeReady().url);
    if (id === null || id === this.#loadedId) return;
    try {
      const url = URL.createObjectURL(await this.#load(id));
      const stillWanted = !this.#ready && this.#queue?.upNext(this.#repeat) === id;
      if (stillWanted) this.#ready = { id, url }; else URL.revokeObjectURL(url);
    } catch { /* it gets reported when its turn comes */ }
  }

  #takeReady() {
    const song = this.#ready;
    this.#ready = null;
    return song;
  }

  #onBroken(id) {
    this.dispatchEvent(new CustomEvent('problem', { detail: { id } }));
    this.#failsInARow++;
    if (!this.#queue || this.#failsInARow >= this.#queue.size) return this.#stop();
    this.#queue.skip();
    return this.#start();
  }

  #stop() {
    this.#turn++;
    this.#queue = null;
    this.#loadedId = this.#parked = null;
    this.#silent = this.#audio.loop = false;
    this.#audio.pause();
    this.#audio.removeAttribute('src');
    this.#audio.load();
    for (const url of [this.#url, this.#takeReady()?.url]) if (url) URL.revokeObjectURL(url);
    this.#url = null;
    this.#changed();
  }

  #askPermission() {
    if (this.#allowed) return;
    this.#allowed = true;
    this.#audio.src = SILENCE;
    this.#audio.play()?.catch(() => {});
  }

  // ---------- telling the app and the lock screen ----------
  #changed() {
    this.#updateLockScreen();
    this.dispatchEvent(new Event('change'));
  }

  #connectLockScreen() {
    const on = (action, fn) => { try { this.#session?.setActionHandler(action, fn); } catch { /* not supported */ } };
    on('play', () => { if (this.#loadedId) this.#resume(); });
    on('pause', () => this.#pausedOnLockScreen());
    on('nexttrack', () => this.next());
    on('previoustrack', () => this.previous());
    on('seekto', e => this.seek(e.seekTime));
    on('seekbackward', null);       // with these, iPhone shows skip-10-seconds instead of next and back
    on('seekforward', null);
  }

  #updateLockScreen() {
    if (!this.#session) return;
    const { id, playing, position, duration, speed } = this.state;
    if (id === null) {
      this.#session.metadata = null;
      this.#session.playbackState = 'none';
      return;
    }
    const { name, artist, covers = [] } = this.#describe(id);
    const show = JSON.stringify([name, artist, covers]);
    if (!this.#session.metadata || this.#shown !== show) {
      this.#shown = show;
      // Several addresses for the same cover: iPhone goes on to the next one if it cannot open the first.
      this.#session.metadata = new MediaMetadata({
        title: name, artist: artist || 'Benis Tunebox',
        artwork: covers.map(src => ({ src, sizes: '512x512', type: 'image/jpeg' })),
      });
    }
    this.#session.playbackState = playing ? 'playing' : 'paused';
    if (duration > 0) {
      try {
        // iPhone thinks silence is a playing song and would count on, so tell it that time hardly moves (0 is not allowed).
        this.#session.setPositionState({ duration, playbackRate: this.#silent ? 0.001 : speed, position: Math.min(position, duration) });
      } catch { /* only affects the progress bar */ }
    }
  }
}
