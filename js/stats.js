// Counts what you listen to, and adds it up. Nothing here leaves the phone.

export function dayKey(date = new Date()) {
  const two = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The last n days, oldest first, ending today. */
export function lastDays(n, today = new Date()) {
  return Array.from({ length: n }, (_, i) =>
    dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1 - i))));
}

export class Tally {
  #save;
  #now;
  #id = null;
  #need = 0;
  #heard = 0;
  #counted = false;
  #last = null;
  #waiting = { seconds: 0, plays: 0 };

  constructor(save, now = Date.now) {
    this.#save = save;
    this.#now = now;
  }

  /** A song starts from the beginning. `length` is how long it takes to hear it all at its speed. */
  start(id, length) {
    this.flush();
    this.#id = id;
    this.#need = Math.min(30, length / 2);      // half the song, or 30 seconds, makes it a play
    this.#heard = 0;
    this.#counted = false;
    this.#last = null;
  }

  /** Call often while playing. Only counts time that really passed AND really played, so pauses and jumps add nothing. */
  tick(position, speed) {
    if (this.#id === null) return;
    const at = this.#now();
    if (this.#last) {
      const gain = Math.min((at - this.#last.at) / 1000, (position - this.#last.position) / speed);
      if (gain > 0) {
        this.#heard += gain;
        this.#waiting.seconds += gain;
        if (!this.#counted && this.#heard >= this.#need) {
          this.#counted = true;
          this.#waiting.plays++;
        }
      }
    }
    this.#last = { at, position };
    if (this.#waiting.seconds >= 10) this.flush();
  }

  /** Saves what has been counted so far. */
  flush() {
    const { seconds, plays } = this.#waiting;
    if (this.#id === null || (seconds < 0.05 && !plays)) return Promise.resolve();
    this.#waiting = { seconds: 0, plays: 0 };
    return this.#save({ day: dayKey(new Date(this.#now())), songId: this.#id, seconds, plays });
  }
}

/** Adds everything up. `days` limits it to those days; leave it out for all time. */
export function addUp(listens, days = null) {
  const wanted = days && new Set(days);
  const songs = new Map(), perDay = new Map();
  let seconds = 0, plays = 0;
  for (const l of listens) {
    if (wanted && !wanted.has(l.day)) continue;
    seconds += l.seconds;
    plays += l.plays;
    perDay.set(l.day, (perDay.get(l.day) ?? 0) + l.seconds);
    const song = songs.get(l.songId) ?? { id: l.songId, seconds: 0, plays: 0 };
    song.seconds += l.seconds;
    song.plays += l.plays;
    songs.set(l.songId, song);
  }
  return { seconds, plays, songs: [...songs.values()], perDay };
}

export const byTime = (a, b) => b.seconds - a.seconds || b.plays - a.plays;
export const byPlays = (a, b) => b.plays - a.plays || b.seconds - a.seconds;

export function longTime(seconds) {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}
