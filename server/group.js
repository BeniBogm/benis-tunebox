// Who is in the group, which songs they share, and who may do what. Nothing in here is secret: the codes are made, and the
// password is chosen, on the server when it is first opened. They are only kept there.
import { page } from './page.js';

export const PIECE = 1_000_000;                 // sounds travel in pieces of this many bytes
const MOST = { people: 30, songs: 2000, sound: 60_000_000, cover: 1_000_000, all: 4_600_000_000 };
const DAY = 24 * 60 * 60_000;
const APPS = ['https://benibogm.github.io', 'http://localhost:8770'];       // the pages that may use this server

class Refused extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

/** Every request comes in here first. */
export async function answer(request, env) {
  const origin = request.headers.get('Origin');
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  if (APPS.includes(origin)) {
    Object.assign(headers, {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400',
    });
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  const reply = await env.GROUP.get(env.GROUP.idFromName('group')).fetch(request);
  const out = new Response(reply.body, reply);
  for (const [name, value] of Object.entries(headers)) out.headers.set(name, value);
  return out;
}

export class GroupRoom {
  #store;
  #files;
  #now;
  #wrong = { count: 0, since: 0 };

  constructor(storage, env, { now = () => Date.now() } = {}) {
    this.#store = storage;
    this.#files = env.FILES;
    this.#now = now;
  }

  async fetch(request) {
    try {
      const done = await this.#route(request);
      return done instanceof Response ? done : Response.json(done ?? {});
    } catch (e) {
      if (e instanceof Refused) return Response.json({ error: e.code }, { status: e.status });
      console.error(e);
      return Response.json({ error: 'server' }, { status: 500 });
    }
  }

  async #route(request) {
    const [, what = '', id, part, number] = new URL(request.url).pathname.split('/');
    const is = (method, path) => request.method === method && what === path;

    if (is('GET', '')) return page(!!await this.#store.get('codes'));
    if (is('POST', 'setup')) return this.#setUp(await body(request));
    if (is('POST', 'enter')) return this.#checkPassword(await body(request));
    if (is('POST', 'join')) return this.#join(await body(request));

    const me = await this.#who(request);
    if (is('GET', 'list')) return this.#list(me);
    if (is('POST', 'invite')) return this.#newInvite(me);
    if (is('DELETE', 'people')) return this.#removePerson(me, id);
    if (is('POST', 'songs') && !id) return this.#addSong(me, await body(request));
    if (what !== 'songs') throw new Refused(404, 'unknown');

    const song = await this.#store.get(`song:${id}`);
    if (!song) throw new Refused(404, 'no-song');
    const file = this.#files.get(this.#files.idFromName(id));
    if (request.method === 'DELETE' && !part) return this.#removeSong(me, song, file);
    if (request.method === 'GET' && (part === 'sound' || part === 'cover')) return file.fetch(`https://file/${part}/${number ?? ''}`);

    // What is left is sending in a new song, piece by piece.
    if (song.by !== me.id || song.ready) throw new Refused(403, 'not-yours');
    if (request.method === 'PUT' && part === 'sound') {
      const n = Number(number), pieces = Math.ceil(song.size / PIECE);
      if (!Number.isInteger(n) || n < 0 || n >= pieces) throw new Refused(400, 'bad');
      return this.#keep(file, `sound/${n}`, request, n === pieces - 1 ? song.size - n * PIECE : PIECE, true);
    }
    if (request.method === 'PUT' && part === 'cover') return this.#keep(file, 'cover/', request, MOST.cover, false);
    if (request.method === 'POST' && part === 'done') return this.#finishSong(song, file);
    throw new Refused(404, 'unknown');
  }

  // ---------- people ----------
  /** Whoever opens the server first starts the group, chooses the password and gets the owner's code. */
  async #setUp({ password }) {
    if (await this.#store.get('codes')) throw new Refused(409, 'taken');
    const codes = { owner: makeCode(), invite: makeCode(), password: tidyPassword(password) };
    if (codes.password.length < 4) throw new Refused(400, 'short-password');
    await this.#store.put('codes', codes);
    return { code: codes.owner, password: codes.password };
  }

  /** The first lock. A password can be short and easy to guess, so you also need a code to get in. */
  async #checkPassword({ password }) {
    const codes = await this.#store.get('codes');
    if (this.#now() - this.#wrong.since > 60 * 60_000) this.#wrong = { count: 0, since: this.#now() };
    if (this.#wrong.count >= 100) throw new Refused(429, 'too-many');
    if (!codes || tidyPassword(password) !== codes.password) { this.#wrong.count++; throw new Refused(403, 'wrong-password'); }
  }

  async #join({ password, code, name }) {
    await this.#checkPassword({ password });
    const codes = await this.#store.get('codes'), given = tidyCode(code), owner = given === codes.owner;
    if (!owner && given !== codes.invite) { this.#wrong.count++; throw new Refused(403, 'wrong-code'); }

    const people = await this.#store.list({ prefix: 'person:' });
    if (people.size >= MOST.people && !owner) throw new Refused(409, 'group-full');
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
    const person = { id: crypto.randomUUID(), name: text(name, 40, 'no-name'), owner, joinedAt: this.#now(), key: await fingerprint(token) };
    await this.#store.put({ [`person:${person.id}`]: person, [`key:${person.key}`]: person.id });
    return { token, me: shown(person) };
  }

  async #who(request) {
    const token = request.headers.get('Authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    const id = token && await this.#store.get(`key:${await fingerprint(token)}`);
    const person = id && await this.#store.get(`person:${id}`);
    if (!person) throw new Refused(401, 'not-in-group');
    return person;
  }

  async #removePerson(me, id) {
    if (!me.owner && id !== me.id) throw new Refused(403, 'not-yours');
    const person = await this.#store.get(`person:${id}`);
    if (person) await this.#store.delete([`person:${id}`, `key:${person.key}`]);
  }

  /** The old invite stops working. People who already joined stay. */
  async #newInvite(me) {
    if (!me.owner) throw new Refused(403, 'not-yours');
    const codes = { ...await this.#store.get('codes'), invite: makeCode() };
    await this.#store.put('codes', codes);
    return { invite: codes.invite };
  }

  // ---------- songs ----------
  async #list(me) {
    const [songs, people, codes] = await Promise.all([this.#store.list({ prefix: 'song:' }), this.#store.list({ prefix: 'person:' }), this.#store.get('codes')]);
    return {
      me: shown(me),
      people: [...people.values()].sort((a, b) => b.owner - a.owner || a.joinedAt - b.joinedAt).map(shown),
      songs: [...songs.values()].filter(s => s.ready).sort((a, b) => b.addedAt - a.addedAt).map(({ ready, ...song }) => song),
      ...(me.owner && { invite: codes.invite, password: codes.password }),
    };
  }

  async #addSong(me, { name, artist, duration, speed, type, size, cover }) {
    const songs = [...(await this.#store.list({ prefix: 'song:' })).values()];
    for (const old of songs) {      // never finished, for example because someone lost their connection
      if (!old.ready && this.#now() - old.addedAt > DAY) await this.#forgetSong(old.id);
    }
    if (!(Number.isInteger(size) && size > 0)) throw new Refused(400, 'bad');
    if (size > MOST.sound) throw new Refused(413, 'song-too-big');
    if (songs.length >= MOST.songs || songs.reduce((sum, s) => sum + s.size, size) > MOST.all) throw new Refused(507, 'full');
    if (!/^(audio|video)\/[\w.+-]{1,40}(; ?codecs=[\w.,"+ -]{1,60})?$/.test(type)) throw new Refused(400, 'bad');
    if (!(duration > 0 && duration < DAY) || !(speed >= 0.25 && speed <= 4)) throw new Refused(400, 'bad');
    const song = {
      id: crypto.randomUUID(), name: text(name, 120, 'no-name'), artist: text(artist, 120), duration, speed, type, size, cover: !!cover,
      by: me.id, byName: me.name, addedAt: this.#now(), ready: false,
    };
    await this.#store.put(`song:${song.id}`, song);
    return { id: song.id };
  }

  async #keep(file, path, request, size, exactly) {
    if (Number(request.headers.get('Content-Length')) > MOST.cover) throw new Refused(413, 'song-too-big');
    const bytes = await request.arrayBuffer();
    if (exactly ? bytes.byteLength !== size : bytes.byteLength > size || !bytes.byteLength) throw new Refused(400, 'bad');
    const reply = await file.fetch(`https://file/${path}`, { method: 'PUT', body: bytes });
    if (!reply.ok) throw new Refused(507, 'full');
  }

  async #finishSong(song, file) {
    const { sounds, cover } = await (await file.fetch('https://file/count')).json();
    if (sounds !== Math.ceil(song.size / PIECE) || cover !== song.cover) throw new Refused(409, 'not-finished');
    if (!await this.#store.get(`song:${song.id}`)) throw new Refused(404, 'no-song');      // removed in the meantime
    await this.#store.put(`song:${song.id}`, { ...song, ready: true, addedAt: this.#now() });
  }

  async #removeSong(me, song) {
    if (!me.owner && song.by !== me.id) throw new Refused(403, 'not-yours');
    await this.#forgetSong(song.id);
  }

  async #forgetSong(id) {
    await this.#store.delete(`song:${id}`);
    await this.#files.get(this.#files.idFromName(id)).fetch('https://file/', { method: 'DELETE' });
  }
}

export class SongStore {
  #store;
  constructor(storage) { this.#store = storage; }

  async fetch(input, init) {
    const request = new Request(input, init), key = new URL(request.url).pathname.slice(1);
    if (request.method === 'DELETE') { await this.#store.deleteAll(); return new Response(null, { status: 204 }); }
    if (request.method === 'PUT') { await this.#store.put(key, await request.arrayBuffer()); return new Response(null, { status: 204 }); }
    if (key === 'count') {
      const kept = [...(await this.#store.list({ prefix: 'sound/' })).keys()].length;
      return Response.json({ sounds: kept, cover: await this.#store.get('cover/') !== undefined });
    }
    const bytes = await this.#store.get(key);
    if (!bytes) return Response.json({ error: 'no-song' }, { status: 404 });
    // Never says it is a sound or picture, so nobody can use this server to show their own pages.
    return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } });
  }
}

// ---------- small things ----------
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';      // without the ones that look alike

/** Twelve letters like K7QM-93XD-FH2P: too many possibilities to guess. */
function makeCode() {
  let code = '';
  while (code.length < 12) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < 248) code += LETTERS[n % 31];
  }
  return code.match(/.{4}/g).join('-');
}
const tidyCode = code => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') ?? '';

/** Big or small letters do not matter: a phone likes to change those by itself. */
const tidyPassword = password => (typeof password === 'string' ? password.trim().slice(0, 40).toUpperCase() : '');

const shown = ({ id, name, owner }) => ({ id, name, owner });

async function fingerprint(token) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function text(value, longest, needed) {
  const tidy = typeof value === 'string' ? value.trim().slice(0, longest) : '';
  if (!tidy && needed) throw new Refused(400, needed);
  return tidy;
}

async function body(request) {
  try {
    const got = JSON.parse((await request.text()).slice(0, 10_000));
    if (got && typeof got === 'object') return got;
  } catch { /* below */ }
  throw new Refused(400, 'bad');
}
