// Plays songs one after another, including while the phone is locked.
import { Queue } from './queue.js';

// A moment of silence, used once to get iPhone's permission to play during the first tap.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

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
  #finished = false;  // played to the end, so the next play is a new start
  #rested = false;    // the music has been paused, so the phone may have shut its sound down
  #reloading = null;  // {position, duration} while the same song is being put in again
  #soundSession;

  constructor(audio, { loadAudio, describe, session = navigator.mediaSession, soundSession = navigator.audioSession }) {
    super();
    this.#audio = audio;
    this.#load = loadAudio;
    this.#describe = describe;
    this.#session = session;
    this.#soundSession = soundSession;
    audio.addEventListener('ended', () => this.#onEnded());
    audio.addEventListener('error', () => { if (this.#loadedId) this.#onBroken(this.#loadedId); });
    audio.addEventListener('playing', () => {
      if (!this.#loadedId) return;
      this.#failsInARow = 0;
      this.#rested = false;       // also when the phone starts it again by itself, like after a call
      if (audio.playbackRate !== this.state.speed) setSpeed(audio, this.state.speed);   // in case the phone reset it
    });
    // Songs also "pause" when they end, but then the next one follows by itself.
    audio.addEventListener('pause', () => { if (audio.paused && !audio.ended) this.#rested = true; });
    audio.addEventListener('loadedmetadata', () => this.#reloaded());
    for (const e of ['play', 'pause', 'durationchange', 'seeked']) audio.addEventListener(e, () => this.#changed());
    audio.addEventListener('timeupdate', () => this.dispatchEvent(new Event('time')));
    this.#connectLockScreen();
  }

  get state() {
    const loaded = this.#loadedId !== null;
    const { currentTime, duration } = this.#audio;
    return {
      id: this.#queue?.current ?? null,
      playing: loaded && !this.#audio.paused,
      position: loaded ? this.#reloading?.position ?? currentTime : 0,
      duration: loaded ? this.#reloading?.duration ?? (Number.isFinite(duration) ? duration : 0) : 0,
      speed: loaded ? this.#describe(this.#loadedId).speed ?? 1 : 1,
      shuffle: this.#shuffle,
      repeat: this.#repeat,
    };
  }

  playFrom(ids, startId) {
    this.#askPermission();
    this.#failsInARow = 0;
    this.#queue = new Queue(ids, startId, { shuffle: this.#shuffle });
    return this.#start();
  }

  toggle() {
    if (!this.#loadedId) return;
    if (this.#audio.paused) return this.#resume();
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
    if (this.#reloading) this.#reloading.position = seconds;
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

  /** Call when the list being played has changed. */
  listChanged(ids) {
    this.#queue?.update(ids);
    return this.#prepareNext();
  }

  /** Call after a song was trimmed or got a new speed. */
  songEdited(id, { newSound }) {
    if (newSound && this.#ready?.id === id) {
      URL.revokeObjectURL(this.#takeReady().url);
      this.#prepareNext();
    }
    if (this.#loadedId !== id) return;
    if (newSound && !this.#audio.paused) return this.#start();
    if (newSound) {
      this.#edited = true;
      this.#audio.currentTime = 0;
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
    if (!this.#loadedId) return;
    const next = this.#queue.advance(this.#repeat);
    this.#finished = true;
    this.#rested = next === null;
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
    this.#reloading = null;
    this.#audio.src = url;      // set right before play(): avoids an iOS 26 bug where there is no sound
    setSpeed(this.#audio, this.state.speed);
    this.#announceStart();
    this.#play();
    if (old) URL.revokeObjectURL(old);
    this.#changed();
    return this.#prepareNext();
  }

  #resume() {
    if (this.#edited) return this.#start();
    if (this.#rested) this.#reload(this.#audio.ended ? 0 : this.state.position);
    if (this.#finished) {
      this.#finished = false;
      this.#announceStart();
    }
    this.#play();
  }

  /** Puts the same song in again: after a pause, iPhone can play the old one without any sound. */
  #reload(position) {
    this.#reloading = { position, duration: this.state.duration };
    this.#audio.src = this.#url;
    setSpeed(this.#audio, this.state.speed);
    this.#audio.currentTime = position;
  }

  #reloaded() {
    if (!this.#reloading) return;
    const { position } = this.#reloading;
    this.#reloading = null;
    if (Math.abs(this.#audio.currentTime - position) > 0.3) this.#audio.currentTime = position;   // it was too early before
  }

  #announceStart() {
    this.dispatchEvent(new CustomEvent('start', { detail: { id: this.#loadedId } }));
  }

  #play() {
    if (this.#rested) this.#wakeSound();
    this.#audio.play()?.catch(() => this.#changed());   // refusals show as "paused"; broken files fire 'error'
  }

  /**
   * While music is paused, iOS can shut down the part of the phone that plays it. The new one is not told that this
   * is music, so it stays silent, and shows skip-10-seconds instead of next and back. iPhone only passes on changes,
   * so change both and change them back. Never do this while playing: a locked phone could stop the music.
   */
  #wakeSound() {
    this.#rested = false;
    if (this.#soundSession) {
      this.#soundSession.type = 'transient-solo';
      this.#soundSession.type = 'playback';
    }
    this.#onButton('seekto', null);
    setTimeout(() => this.#connectSeekBar(), 100);      // at the same moment the two would cancel out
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
    this.#loadedId = this.#reloading = null;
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
    this.#onButton('play', () => { if (this.#loadedId) this.#resume(); });
    this.#onButton('pause', () => this.#audio.pause());
    this.#onButton('nexttrack', () => this.next());
    this.#onButton('previoustrack', () => this.previous());
    this.#connectSeekBar();
  }

  #connectSeekBar() { this.#onButton('seekto', e => this.seek(e.seekTime)); }

  #onButton(action, fn) {
    try { this.#session?.setActionHandler(action, fn); } catch { /* not supported */ }
  }

  #updateLockScreen() {
    if (!this.#session) return;
    const { id, playing, position, duration, speed } = this.state;
    if (id === null) {
      this.#session.metadata = null;
      this.#session.playbackState = 'none';
      return;
    }
    const { name, artwork } = this.#describe(id);
    const shown = this.#session.metadata;
    if (shown?.title !== name || shown?.artwork?.[0]?.src !== artwork) {
      this.#session.metadata = new MediaMetadata({
        title: name, artist: 'Benis Tunebox',
        artwork: artwork ? [{ src: artwork, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    }
    this.#session.playbackState = playing ? 'playing' : 'paused';
    if (duration > 0) {
      try {
        this.#session.setPositionState({ duration, playbackRate: speed, position: Math.min(position, duration) });
      } catch { /* only affects the progress bar */ }
    }
  }
}
