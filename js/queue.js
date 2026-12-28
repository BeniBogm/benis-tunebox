// Which song comes next. Only ids and order, nothing about sound.
export class Queue {
  #original;
  #order;
  #at;
  #random;
  #shuffled = false;
  #chosen;            // songs picked with "Play next". They go first and are not part of the order.
  #guest = null;      // the chosen song that is playing now

  constructor(ids, startId, { shuffle = false, random = Math.random, chosen = [] } = {}) {
    this.#chosen = chosen.filter(id => id !== startId);
    this.#original = [...ids];
    this.#order = [...ids];
    this.#at = Math.max(0, ids.indexOf(startId));
    this.#random = random;
    if (shuffle) this.setShuffle(true);
  }

  get current() { return this.#guest ?? this.#order[this.#at] ?? null; }
  get size() { return this.#order.length + this.#chosen.length + (this.#guest === null ? 0 : 1); }
  get chosen() { return [...this.#chosen]; }

  /** Plays this song after the current one, and after others that were chosen before it. */
  choose(id) { this.#chosen = [...this.#chosen.filter(x => x !== id), id]; }
  unchoose(id) { this.#chosen = this.#chosen.filter(x => x !== id); }

  /** What plays when the current song ends by itself. null means the music stops. */
  upNext(repeat) {
    if (this.#chosen.length) return this.#chosen[0];
    if (repeat === 'one') return this.current;
    if (repeat === 'all') return this.#order[(this.#at + 1) % this.#order.length] ?? null;
    return this.#order[this.#at + 1] ?? null;
  }

  advance(repeat) {
    const next = this.upNext(repeat);
    if (next === null || (repeat === 'one' && !this.#chosen.length)) return next;
    return this.skip();
  }

  /** The next button. After the last song it goes round to the first. */
  skip() {
    this.#guest = this.#chosen.shift() ?? null;
    if (this.#guest === null) this.#at = (this.#at + 1) % this.#order.length;
    return this.current;
  }

  back() {
    if (this.#guest !== null) this.#guest = null;     // back to the song before it
    else this.#at = Math.max(0, this.#at - 1);
    return this.current;
  }

  setShuffle(on) {
    const now = this.#order[this.#at] ?? null;
    this.#shuffled = on;
    if (on) {
      const rest = this.#original.filter(id => id !== now);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(this.#random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      this.#order = now === null ? rest : [now, ...rest];
      this.#at = 0;
    } else {
      this.#order = [...this.#original];
      this.#at = Math.max(0, this.#order.indexOf(now));
    }
  }

  /** The list being played was changed: songs added, removed or moved. */
  update(ids) {
    const now = this.#order[this.#at] ?? null;
    if (!ids.includes(now)) return;      // the playing song left the list: finish the old order
    this.#original = [...ids];
    this.#order = this.#shuffled
      ? [...this.#order.filter(id => ids.includes(id)), ...ids.filter(id => !this.#order.includes(id))]
      : [...ids];
    this.#at = this.#order.indexOf(now);
  }

  remove(id) {
    this.unchoose(id);
    if (this.#guest === id) this.skip();
    const i = this.#order.indexOf(id);
    if (i < 0) return;
    this.#original = this.#original.filter(x => x !== id);
    this.#order.splice(i, 1);
    if (i < this.#at) this.#at--;
    if (this.#at >= this.#order.length) this.#at = 0;
  }
}
