// Which song comes next. Only ids and order, nothing about sound.
export class Queue {
  #original;
  #order;
  #at;
  #random;
  #shuffled = false;

  constructor(ids, startId, { shuffle = false, random = Math.random } = {}) {
    this.#original = [...ids];
    this.#order = [...ids];
    this.#at = Math.max(0, ids.indexOf(startId));
    this.#random = random;
    if (shuffle) this.setShuffle(true);
  }

  get current() { return this.#order[this.#at] ?? null; }
  get size() { return this.#order.length; }

  /** What plays when the current song ends by itself. null means the music stops. */
  upNext(repeat) {
    if (repeat === 'one') return this.current;
    if (repeat === 'all') return this.#order[(this.#at + 1) % this.size] ?? null;
    return this.#order[this.#at + 1] ?? null;
  }

  advance(repeat) {
    const next = this.upNext(repeat);
    if (next !== null) this.#at = this.#order.indexOf(next);
    return next;
  }

  /** The next button. After the last song it goes round to the first. */
  skip() {
    this.#at = (this.#at + 1) % this.size;
    return this.current;
  }

  back() {
    this.#at = Math.max(0, this.#at - 1);
    return this.current;
  }

  setShuffle(on) {
    const now = this.current;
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
    const now = this.current;
    if (!ids.includes(now)) return;      // the playing song left the list: finish the old order
    this.#original = [...ids];
    this.#order = this.#shuffled
      ? [...this.#order.filter(id => ids.includes(id)), ...ids.filter(id => !this.#order.includes(id))]
      : [...ids];
    this.#at = this.#order.indexOf(now);
  }

  remove(id) {
    const i = this.#order.indexOf(id);
    if (i < 0) return;
    this.#original = this.#original.filter(x => x !== id);
    this.#order.splice(i, 1);
    if (i < this.#at) this.#at--;
    if (this.#at >= this.size) this.#at = 0;
  }
}
