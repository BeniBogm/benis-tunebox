// Everything the app remembers: songs, their sound and covers, playlists, listening history
// and the background photo.
const SONG_STORES = ['songs', 'sounds', 'covers', 'playlists'];
// 'originals' holds the full version of songs that have been trimmed. 'listens' is one line per song per day.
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
  addSong({ name, duration, audio, cover }) {
    const song = { id: crypto.randomUUID(), name: clean(name), duration, addedAt: this.#now(), hasCover: !!cover };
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

  renameSong(id, name) { return this.#change('songs', id, { name: clean(name) }); }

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

  /** The whole song, even if it has been trimmed. */
  async getFullAudio(id) {
    const full = await this.#read('originals', s => s.get(id));
    return full ? new Blob([full.buffer], { type: full.type }) : this.getAudio(id);
  }

  /** `cut` is {buffer, type, duration, start, end}. null brings the whole song back. */
  saveTrim(id, cut) {
    return this.#write(['songs', 'sounds', 'originals'], async get => {
      const song = await answer(get('songs').get(id));
      const full = await answer(get('originals').get(id));
      if (!song || (!cut && !full)) return;
      const { trim, fullDuration = song.duration, ...rest } = song;
      if (cut) {
        if (!full) get('originals').put(await answer(get('sounds').get(id)));
        get('sounds').put({ id, buffer: cut.buffer, type: cut.type });
        get('songs').put({ ...rest, duration: cut.duration, fullDuration, trim: { start: cut.start, end: cut.end } });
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

function clean(name) {
  const text = String(name ?? '').trim();
  if (!text) throw new StoreError('no-name');
  return text;
}
