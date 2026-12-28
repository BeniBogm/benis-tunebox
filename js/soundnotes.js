// Notes what the phone does at a pause, to find out why a song has no sound afterwards. Stays on the phone.
const KEY = 'benis-tunebox-soundnotes', MOST = 16;

export class SoundNotes {
  #list = [];
  #from = null;       // where the song was when play was pressed, until it moves again
  #last = '';
  #awakeAt = Date.now();

  /** Give `session` to the player instead of navigator.mediaSession: it notes the buttons and passes everything on. */
  constructor(audio, real = navigator.mediaSession, page = document) {
    const notes = this;
    try { this.#list = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { /* starts empty */ }
    this.session = real && {
      setActionHandler(name, fn) {
        real.setActionHandler(name, fn && (e => {
          if (name === 'play' || name === 'pause') notes.add(name.toUpperCase());
          if (name === 'play') notes.#from = notes.position();
          return fn(e);
        }));
      },
      setPositionState: state => real.setPositionState(state),
      get metadata() { return real.metadata; }, set metadata(m) { real.metadata = m; },
      get playbackState() { return real.playbackState; }, set playbackState(s) { real.playbackState = s; },
    };
    for (const e of ['playing', 'pause', 'waiting', 'stalled', 'error']) audio.addEventListener(e, () => {
      const what = (audio.loop ? 'silence-' : '') + e;
      if (audio.loop && (e === 'waiting' || what === this.#last)) return;     // silence repeats every 2 seconds; once is enough
      this.add(what);
    });
    page.addEventListener('visibilitychange', () => this.add(page.hidden ? 'left' : 'back'));
    setInterval(() => this.#noticeSleep(), 1000);
  }

  /** Set by the app: where the song is now, in seconds. */
  position = () => 0;

  /** Call while the song plays. */
  moved() {
    if (this.#from === null || this.position() - this.#from < 0.3) return;
    this.#from = null;
    this.add('moves');
  }

  add(what) {
    this.#noticeSleep();
    this.#last = what;
    this.#list = [...this.#list, [Date.now(), what]].slice(-MOST);
    try { localStorage.setItem(KEY, JSON.stringify(this.#list)); } catch { /* only for this visit then */ }
  }

  /** Everything noted, in seconds since the first one. */
  text() {
    const first = this.#list[0]?.[0];
    return this.#list.map(([at, what]) => `${what} ${((at - first) / 1000).toFixed(1)}`).join(', ');
  }

  #noticeSleep() {
    const now = Date.now(), away = now - this.#awakeAt;
    this.#awakeAt = now;
    if (away > 5000) this.add(`asleep for ${Math.round(away / 1000)}, until`);
  }
}
