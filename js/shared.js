// The playlist you share with friends. Songs are stored online, and every phone keeps its own copy so they also
// play without internet and while locked.
import { StoreError } from './db.js';

/** Where the shared songs are. Empty means that the shared playlist is not there yet. */
export const SERVER = '';

const PIECE = 1_000_000;        // the same as in server/group.js
const PATIENCE = 60_000;

const MESSAGES = {
  offline: 'No internet. Try again when you are online.',
  server: 'The shared playlist does not answer right now. Try again later.',
  'wrong-password': 'That is not the right password. Try again.',
  'wrong-code': 'That code does not work. Check it and try again.',
  'too-many': 'Too many tries. Wait an hour and try again.',
  'no-name': 'It needs a name first.',
  'group-full': 'The group is full.',
  'not-in-group': 'You are not in the group any more. Ask for a new code to come back.',
  'not-yours': 'Only the one who added it can do that.',
  'song-too-big': 'This song is too big to share.',
  full: 'The shared playlist is full. Remove some songs first.',
};
export class SharedError extends Error {
  constructor(code, cause) {
    super(MESSAGES[code] ?? MESSAGES.server, { cause });
    this.code = code;
  }
}

/**
 * Says 'change' when there is something new to show, 'progress' while songs travel, and 'out' if you were removed.
 * `forget(id)` removes a song from this phone and stops it if it plays.
 */
export class Shared extends EventTarget {
  #store;
  #server;
  #fetch;
  #forget;
  #password = null;   // the right one, once you have typed it on this phone
  #group = null;      // {token, me, people, songs, invite, password}: what the server said last time
  #syncing = null;

  constructor({ store, forget, server = SERVER, fetch = (...a) => globalThis.fetch(...a) }) {
    super();
    this.#store = store;
    this.#forget = forget;
    this.#server = server;
    this.#fetch = fetch;
    this.doing = null;      // {what: 'share' | 'get', name, part, left}
  }

  async open() {
    this.#group = await this.#store.getSetting('shared') ?? null;
    this.#password = await this.#store.getSetting('shared-password') ?? null;
  }

  get exists() { return !!this.#server; }
  get unlocked() { return !!this.#password; }
  get joined() { return !!this.#group; }
  get me() { return this.#group?.me ?? null; }
  get people() { return this.#group?.people ?? []; }
  get songs() { return this.#group?.songs ?? []; }
  get invite() { return this.#group?.invite ?? null; }
  get password() { return this.#group?.password ?? null; }      // only the owner gets to see it
  has(sharedId) { return this.songs.some(s => s.id === sharedId); }
  mayRemove(sharedId) { return !!this.me && (this.me.owner || this.songs.find(s => s.id === sharedId)?.by === this.me.id); }

  /** The first time on this phone, you need the password before you can do anything else. */
  async unlock(password) {
    await this.#ask('POST', 'enter', { password });
    await this.#keepPassword(password);
  }

  async join(code, name) {
    const { token, me } = await this.#ask('POST', 'join', { password: this.#password, code, name }).catch(async e => {
      if (e.code === 'wrong-password') await this.#keepPassword(null);      // it was changed since you typed it
      throw e;
    });
    await this.#keep({ token, me, people: [me], songs: [] });
    this.#tell('change');
    this.sync();
  }

  async leave() {
    try {
      await this.#ask('DELETE', `people/${this.me.id}`);
    } catch (e) { if (e.code !== 'not-in-group') throw e; }
    await this.#goOut();
  }

  /** Brings this phone up to date. Never fails: without internet everything stays as it was. */
  sync() {
    if (!this.exists || !this.joined) return Promise.resolve();
    return this.#syncing ??= this.#sync()
      .catch(e => {
        if (e.code === 'not-in-group') return this.#goOut().then(() => this.#tell('out'));
        if (e instanceof StoreError) return this.#tell('problem', e.message);
        console.warn('The shared playlist was not brought up to date', e);
      })
      .finally(() => { this.#syncing = null; this.#do(null); });
  }

  async #sync() {
    const mine = new Map((await this.#songsHere()).map(s => [s.shared, s]));     // before asking, so a song shared right now is not missed
    const list = await this.#ask('GET', 'list');
    const token = this.#group?.token;
    if (!token) return;       // left in the meantime
    await this.#keep({ token, ...list });
    for (const [id, song] of mine) if (!this.has(id)) await this.#forget(song.id);
    this.#tell('change');

    const missing = list.songs.filter(s => !mine.has(s.id));
    for (const [i, song] of missing.entries()) {
      if (!this.joined) return;
      this.#do({ what: 'get', name: song.name, left: missing.length - i });
      try {
        await this.#bringHere(song);
        this.#tell('change');
      } catch (e) {
        if (e.code !== 'no-song' && e.code !== 'broken') throw e;       // just removed, or damaged on the way: the others still come
      }
    }
  }

  async #bringHere(song) {
    const pieces = [];
    for (let n = 0; n * PIECE < song.size; n++) pieces.push(await this.#ask('GET', `songs/${song.id}/sound/${n}`));
    const sound = new Blob(pieces);
    if (sound.size !== song.size) throw new SharedError('broken');
    const cover = song.cover ? await this.#ask('GET', `songs/${song.id}/cover`) : null;
    if (!this.has(song.id)) return;
    await this.#addHere(song, await sound.arrayBuffer(), cover && await cover.arrayBuffer());
  }

  #addHere(song, sound, cover) {
    return this.#store.addSong({
      id: `shared-${song.id}`, shared: song.id, name: song.name, artist: song.artist, duration: song.duration, speed: song.speed, addedAt: song.addedAt,
      audio: { buffer: sound, type: song.type }, cover: cover && { buffer: cover, type: 'image/jpeg' },
    });
  }

  /** Puts one of your songs in the shared playlist, the way it sounds now. */
  async share(song, left = 1) {
    const sound = await this.#store.getAudio(song.id), cover = await this.#store.getCover(song.id);
    const type = sound.type || 'audio/mp4', speed = song.speed ?? 1;
    this.#do({ what: 'share', name: song.name, part: 0, left });
    let id;
    try {
      ({ id } = await this.#ask('POST', 'songs', {
        name: song.name, artist: song.artist ?? '', duration: song.duration, speed, type, size: sound.size, cover: !!cover,
      }));
      for (let n = 0; n * PIECE < sound.size; n++) {
        await this.#ask('PUT', `songs/${id}/sound/${n}`, sound.slice(n * PIECE, (n + 1) * PIECE));
        this.#do({ what: 'share', name: song.name, part: Math.min(1, ((n + 1) * PIECE) / sound.size), left });
      }
      if (cover) await this.#ask('PUT', `songs/${id}/cover`, cover);
      await this.#ask('POST', `songs/${id}/done`);
      // This phone has the sound already, so it does not need to come back from the internet.
      await this.#addHere({ id, name: song.name, artist: song.artist, duration: song.duration, speed, type, addedAt: Date.now() }, await sound.arrayBuffer(), cover && await cover.arrayBuffer());
      await this.#store.setSharedAs(song.id, id);
    } catch (e) {
      if (id) this.#ask('DELETE', `songs/${id}`).catch(() => { /* the server clears it after a day */ });
      throw e;
    } finally {
      this.#do(null);
    }
    await this.#syncing;
    await this.sync();
  }

  async remove(sharedId) {
    try {
      await this.#ask('DELETE', `songs/${sharedId}`);
    } catch (e) { if (e.code !== 'no-song') throw e; }
    await this.#syncing;
    await this.sync();
  }

  async removePerson(id) {
    await this.#ask('DELETE', `people/${id}`);
    await this.sync();
  }

  async newInvite() {
    const { invite } = await this.#ask('POST', 'invite');
    await this.#keep({ ...this.#group, invite });
    this.#tell('change');
  }

  // ---------- plumbing ----------
  async #songsHere() { return (await this.#store.listSongs()).filter(s => s.shared); }

  async #goOut() {
    for (const song of await this.#songsHere()) await this.#forget(song.id);
    await this.#keep(null);
    this.#tell('change');
  }

  async #keep(group) {
    this.#group = group;
    await this.#store.saveSetting('shared', group);
  }

  async #keepPassword(password) {
    this.#password = password;
    await this.#store.saveSetting('shared-password', password);
  }

  #tell(what, detail) { this.dispatchEvent(new CustomEvent(what, { detail })); }
  #do(doing) {
    if (!doing && !this.doing) return;
    this.doing = doing;
    this.#tell('progress');
  }

  async #ask(method, path, data) {
    const isFile = data instanceof Blob;
    let reply;
    try {
      reply = await this.#fetch(`${this.#server}/${path}`, {
        method, body: isFile ? data : data && JSON.stringify(data), signal: AbortSignal.timeout(PATIENCE), credentials: 'omit',
        headers: {
          ...(this.#group && { Authorization: `Bearer ${this.#group.token}` }),
          ...(data && { 'Content-Type': isFile ? 'application/octet-stream' : 'application/json' }),
        },
      });
      if (reply.ok) return reply.headers.get('Content-Type')?.includes('json') ? await reply.json() : await reply.blob();
    } catch (e) {
      throw new SharedError('offline', e);
    }
    const { error = 'server' } = await reply.json().catch(() => ({}));
    throw new SharedError(error);
  }
}
