// Everything the app remembers: songs, their sound and covers, playlists, listening history
// and the background photo.
const SONG_STORES = ['songs', 'sounds', 'covers', 'playlists'];
// 'originals' holds the untouched version of songs that have been trimmed or had their bass changed. 'listens' is one line per song per day.
const ALL_STORES = [...SONG_STORES, 'settings', 'originals', 'listens'];

const MESSAGES = {
  'no-name': 'It needs a name first.',
  full: 'Your phone is out of space. Free some up and try again.',
  storage: 'Could not save to your phone. Close the app, open it and try again.',
};

export class StoreError extends Error {
  constructor(code, cause) {
    super(MESSAGES[code], { cause });
    this.name = 'StoreError';
    this.code = code;
  }
}

export async function openStore(dbName = 'benis-tunebox') {
  const store = new Store(dbName);
  await store.open();
  return store;
}

class Store {
  #dbName;
  #db = null;
  #lastTime = 0;

  constructor(dbName) { this.#dbName = dbName; }

  open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.#dbName, 3);
      request.onupgradeneeded = () => {      // only adds what is missing, so songs survive app updates
        const have = request.result.objectStoreNames;
        ALL_STORES.filter(s => !have.contains(s)).forEach(s => request.result.createObjectStore(s, { keyPath: 'id' }));
      };
      request.onerror = () => reject(new StoreError('storage', request.error));
      request.onsuccess = () => {
        this.#db = request.result;
        this.#db.onclose = () => { this.#db = null; };
        this.#db.onversionchange = () => this.close();   // lets a newer version of the app take over
        resolve();
      };
    });
  }

  close() {
    this.#db?.close();
    this.#db = null;
  }

  // ---------- songs ----------
  /** `shared` is the song's number in the shared playlist, for songs that come from there. */
  addSong({ id = crypto.randomUUID(), name, artist, duration, audio, cover, speed, shared, addedAt = this.#now() }) {
    const song = { id, name: clean(name), artist: tidy(artist), duration, addedAt, hasCover: !!cover, ...(speed && speed !== 1 && { speed }), ...(shared && { shared }) };
    return this.#write(SONG_STORES, get => {
      get('songs').put(song);
      get('sounds').put({ id: song.id, buffer: audio.buffer, type: audio.type });
      if (cover) get('covers').put({ id: song.id, buffer: cover.buffer, type: cover.type });
      return song;
    });
  }

  async listSongs() {
    return newestFirst(await this.#read('songs', s => s.getAll()), 'addedAt');
  }

  /** Leave `cover` out to keep the one it has. */
  setDetails(id, { name, artist, cover }) {
    return this.#write(['songs', 'covers'], async get => {
      const song = await answer(get('songs').get(id));
      if (!song) return;
      const changed = { ...song, name: clean(name), artist: tidy(artist) };
      if (cover) {
        get('covers').put({ id, buffer: cover.buffer, type: cover.type });
        Object.assign(changed, { hasCover: true, coverNumber: (song.coverNumber ?? 0) + 1 });    // so nothing keeps showing the old one
      }
      get('songs').put(changed);
    });
  }

  deleteSong(id) {
    return this.#write([...SONG_STORES, 'originals'], async get => {
      ['songs', 'sounds', 'covers', 'originals'].forEach(s => get(s).delete(id));
      for (const list of await answer(get('playlists').getAll())) {
        if (list.songIds.includes(id)) {
          get('playlists').put({ ...list, songIds: list.songIds.filter(s => s !== id) });
        }
      }
    });
  }

  async getAudio(id) {
    const sound = await this.#read('sounds', s => s.get(id));
    if (!sound) throw new StoreError('storage');
    return new Blob([sound.buffer], { type: sound.type });
  }

  setFavourite(id, favourite) { return this.#change('songs', id, { favourite }); }

  setSpeed(id, speed) { return this.#change('songs', id, { speed }); }

  /** Remembers that this song of yours is in the shared playlist too. */
  setSharedAs(id, sharedAs) { return this.#change('songs', id, { sharedAs }); }

  /** The whole song as it was imported, even if it has been edited. */
  async getFullAudio(id) {
    const full = await this.#read('originals', s => s.get(id));
    return full ? new Blob([full.buffer], { type: full.type }) : this.getAudio(id);
  }

  /** `sound` is {buffer, type, duration} and `edits` says how it was made: {trim: {start, end}, bass}. null brings the original back. */
  saveSound(id, sound, { trim, bass, bassWay } = {}) {
    return this.#write(['songs', 'sounds', 'originals'], async get => {
      const song = await answer(get('songs').get(id));
      const full = await answer(get('originals').get(id));
      if (!song || (!sound && !full)) return;
      const { trim: oldTrim, bass: oldBass, bassWay: oldWay, fullDuration = song.duration, ...rest } = song;
      if (sound) {
        if (!full) get('originals').put(await answer(get('sounds').get(id)));
        get('sounds').put({ id, buffer: sound.buffer, type: sound.type });
        get('songs').put({ ...rest, duration: sound.duration, fullDuration, ...(trim && { trim }), ...(bass && { bass, bassWay }) });
      } else {
        get('sounds').put(full);
        get('originals').delete(id);
        get('songs').put({ ...rest, duration: fullDuration });
      }
    });
  }

  async getCover(id) {
    const cover = await this.#read('covers', s => s.get(id));
    return cover ? new Blob([cover.buffer], { type: cover.type }) : null;
  }

  // ---------- playlists ----------
  createPlaylist(name) {
    const list = { id: crypto.randomUUID(), name: clean(name), songIds: [], createdAt: this.#now() };
    return this.#write(['playlists'], get => { get('playlists').put(list); return list; });
  }

  async listPlaylists() {
    return newestFirst(await this.#read('playlists', s => s.getAll()), 'createdAt');
  }

  renamePlaylist(id, name) { return this.#change('playlists', id, { name: clean(name) }); }

  deletePlaylist(id) { return this.#write(['playlists'], get => { get('playlists').delete(id); }); }

  addToPlaylist(id, songId) {
    return this.#write(['playlists'], async get => {
      const list = await answer(get('playlists').get(id));
      if (list && !list.songIds.includes(songId)) {
        get('playlists').put({ ...list, songIds: [...list.songIds, songId] });
      }
    });
  }

  setPlaylistSongs(id, songIds) { return this.#change('playlists', id, { songIds: [...new Set(songIds)] }); }

  // ---------- listening history ----------
  addListening({ day, songId, seconds, plays }) {
    const id = `${day}|${songId}`;
    return this.#write(['listens'], async get => {
      const old = await answer(get('listens').get(id)) ?? { id, day, songId, seconds: 0, plays: 0 };
      get('listens').put({ ...old, seconds: old.seconds + seconds, plays: old.plays + plays });
    });
  }

  listListening() { return this.#read('listens', s => s.getAll()); }

  // ---------- other things to remember ----------
  async getSetting(id) { return (await this.#read('settings', s => s.get(id)))?.value; }
  saveSetting(id, value) { return this.#write(['settings'], get => { get('settings').put({ id, value }); }); }

  // ---------- background photo ----------
  savePhoto({ buffer, type }) {
    return this.#write(['settings'], get => { get('settings').put({ id: 'photo', buffer, type }); });
  }

  async getPhoto() {
    const photo = await this.#read('settings', s => s.get('photo'));
    return photo ? new Blob([photo.buffer], { type: photo.type }) : null;
  }

  // ---------- plumbing ----------
  #now() { return (this.#lastTime = Math.max(Date.now(), this.#lastTime + 1)); }

  #read(storeName, ask) { return this.#run([storeName], 'readonly', get => answer(ask(get(storeName)))); }

  #write(stores, work) { return this.#run(stores, 'readwrite', work); }

  #change(storeName, id, changes) {
    return this.#write([storeName], async get => {
      const old = await answer(get(storeName).get(id));
      if (old) get(storeName).put({ ...old, ...changes });
    });
  }

  // One transaction per call: either all of it is saved or none of it.
  async #run(stores, mode, work, retry = true) {
    let tx = null;
    try {
      if (!this.#db) await this.open();
      tx = this.#db.transaction(stores, mode);
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error ?? new DOMException('Not saved', 'AbortError'));
      });
      done.catch(() => {});
      const value = await work(name => tx.objectStore(name));
      await done;
      return value;
    } catch (e) {
      try { tx?.abort(); } catch { /* already over */ }
      // iPhone can drop the connection while the app is in the background. Reconnect and try once more.
      if (retry && (e.name === 'InvalidStateError' || e.name === 'UnknownError')) {
        this.close();
        return this.#run(stores, mode, work, false);
      }
      if (e instanceof StoreError) throw e;
      throw new StoreError(e.name === 'QuotaExceededError' ? 'full' : 'storage', e);
    }
  }
}

const answer = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const newestFirst = (items, key) => items.sort((a, b) => b[key] - a[key]);

const tidy = text => String(text ?? '').trim();

function clean(name) {
  const text = tidy(name);
  if (!text) throw new StoreError('no-name');
  return text;
}
