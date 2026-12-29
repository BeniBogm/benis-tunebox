import { openStore } from '../js/db.js';
import { invitedWith } from '../js/shared-screen.js';
import { Shared } from '../js/shared.js';
import { fakeServer } from './fake-server.js';
import { equal, ok, rejects, test } from './harness.js';

const SERVER = 'https://server.test';
const PASSWORD = 'BANANA';
const bytes = (size, n) => new Uint8Array(size).fill(n).buffer;
const APP = { Origin: 'https://benibogm.github.io' };

/** Phones with their own storage that all use the same pretend server. */
async function phones(names, work) {
  const server = fakeServer(), opened = [];
  const wipe = name => new Promise(r => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = r; });
  const phone = async name => {
    const db = `benis-tunebox-tests-shared-${name}`;
    await wipe(db);
    const store = await openStore(db), forgotten = [], said = [];
    const net = { online: true };
    const shared = new Shared({
      store, server: SERVER, forget: async id => { forgotten.push(id); await store.deleteSong(id); },
      fetch: (url, init) => (net.online ? server.fetch(url, { ...init, headers: { ...init.headers, ...APP } }) : Promise.reject(new TypeError('Failed to fetch'))),
    });
    for (const e of ['out', 'problem']) shared.addEventListener(e, () => said.push(e));
    await shared.open();
    const p = { name, store, shared, net, forgotten, said, names: async () => (await store.listSongs()).filter(s => s.shared).map(s => s.name).sort() };
    p.import = async (title, { size = 10, fill = 1, cover = null, ...more } = {}) => {
      const song = await store.addSong({ name: title, artist: 'Wham!', duration: 30, audio: { buffer: bytes(size, fill), type: 'audio/mp4' }, cover, ...more });
      return (await store.listSongs()).find(s => s.id === song.id);
    };
    opened.push([store, db]);
    return p;
  };
  try {
    const { code } = await (await server.fetch(`${SERVER}/setup`, { method: 'POST', headers: APP, body: JSON.stringify({ password: PASSWORD }) })).json();
    const [owner, ...friends] = await Promise.all(names.map(phone));
    for (const p of [owner, ...friends]) await p.shared.unlock(PASSWORD);
    await owner.shared.join(code, owner.name); await owner.shared.sync();
    for (const f of friends) { await f.shared.join(owner.shared.invite, f.name); await f.shared.sync(); }
    await work({ server, code, owner, friends, phone });
  } finally {
    for (const [store, db] of opened) { store.close(); await wipe(db); }
  }
}

test('shared: a song one of you adds comes to everyone, sound, cover and all', () => phones(['Beni', 'Ola', 'Kari'], async ({ owner, friends: [ola, kari], server }) => {
  const song = await ola.import('Last Christmas', { size: 2_300_000, fill: 7, cover: { buffer: bytes(50, 3), type: 'image/jpeg' }, speed: 0.8 });
  await ola.import('My own secret');
  await ola.shared.share(song);
  await Promise.all([owner.shared.sync(), kari.shared.sync()]);
  equal([await owner.names(), await ola.names(), await kari.names()], [['Last Christmas'], ['Last Christmas'], ['Last Christmas']], 'on every phone, and only this one');
  const got = (await owner.store.listSongs())[0], sound = await owner.store.getAudio(got.id), cover = await owner.store.getCover(got.id);
  equal([got.artist, got.speed, got.duration, sound.size, sound.type, cover.size], ['Wham!', 0.8, 30, 2_300_000, 'audio/mp4', 50], 'the same song');
  ok(new Uint8Array(await sound.arrayBuffer()).every(v => v === 7), 'the same sound');
  equal(owner.shared.songs[0].byName, 'Ola', 'who added it');
  const before = server.asked.length;
  await owner.shared.sync();
  equal(server.asked.slice(before), ['GET /list'], 'nothing is fetched twice');
}));

test('shared: the one who adds a song does not have to download it again', () => phones(['Beni'], async ({ owner, server }) => {
  const song = await owner.import('A', { size: 1_500_000 });
  await owner.shared.share(song);
  equal([server.asked.filter(a => a.startsWith('GET /songs')), await owner.names()], [[], ['A']], 'no download');
  const mine = (await owner.store.listSongs()).find(s => !s.shared);
  ok(owner.shared.has(mine.sharedAs), 'remembers that it is shared');
}));

test('shared: a removed song disappears everywhere, but your own copy stays', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola] }) => {
  await ola.shared.share(await ola.import('A'));
  await owner.shared.sync();
  const id = ola.shared.songs[0].id;
  equal([ola.shared.mayRemove(id), owner.shared.mayRemove(id)], [true, true], 'who may');
  await owner.shared.remove(id);
  await ola.shared.sync();
  equal([await owner.names(), await ola.names(), (await ola.store.listSongs()).map(s => s.name)], [[], [], ['A']], 'only the shared one is gone');
  equal(ola.forgotten, [`shared-${id}`], 'the player is told');
  await owner.shared.share(await owner.import('B'));
  await ola.shared.sync();
  const other = ola.shared.songs[0].id;
  equal(ola.shared.mayRemove(other), false, 'not your song');
  await rejects(ola.shared.remove(other), 'not-yours', 'trying anyway');
}));

test('shared: without internet everything stays, and it catches up later', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola] }) => {
  await owner.shared.share(await owner.import('A'));
  await ola.shared.sync();
  ola.net.online = false;
  await owner.shared.share(await owner.import('B'));
  await ola.shared.sync();
  equal([await ola.names(), ola.shared.joined, ola.said], [['A'], true, []], 'offline');
  await rejects(ola.shared.share(await ola.import('C')), 'offline', 'sharing');
  equal([await ola.names(), ola.shared.doing], [['A'], null], 'nothing half done');
  ola.net.online = true;
  await ola.shared.sync();
  equal(await ola.names(), ['A', 'B'], 'back online');
}));

test('shared: a download that stops halfway is picked up again', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola], server }) => {
  await owner.shared.share(await owner.import('Long', { size: 3_000_000 }));
  await owner.shared.share(await owner.import('Short'));
  const real = server.fetch;
  let pieces = 0;
  server.fetch = (url, init) => (url.includes('/sound/') && ++pieces === 3 ? Promise.reject(new TypeError('gone')) : real(url, init));
  await ola.shared.sync();
  ok((await ola.names()).length < 2, 'stopped');
  await ola.shared.sync();
  equal(await ola.names(), ['Long', 'Short'], 'complete');
}));

test('shared: closing the app and opening it again keeps you in the group', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola] }) => {
  await owner.shared.share(await owner.import('A'));
  await ola.shared.sync();
  const again = new Shared({ store: ola.store, server: SERVER, forget: () => {}, fetch: () => Promise.reject(new TypeError('offline')) });
  await again.open();
  await again.sync();
  equal([again.joined, again.me.name, again.songs.map(s => s.name)], [true, 'Ola', ['A']], 'also without internet');
}));

test('shared: leaving takes the shared songs away, but not yours', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola] }) => {
  await owner.shared.share(await owner.import('A'));
  await ola.shared.sync();
  await ola.import('Mine');
  await ola.shared.leave();
  equal([ola.shared.joined, (await ola.store.listSongs()).map(s => s.name)], [false, ['Mine']], 'after leaving');
  await owner.shared.sync();
  equal(owner.shared.people.map(p => p.name), ['Beni'], 'seen by the others');
}));

test('shared: someone the owner removes is told, and loses the shared songs', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola] }) => {
  await owner.shared.share(await owner.import('A'));
  await ola.shared.sync(); await owner.shared.sync();
  await owner.shared.removePerson(owner.shared.people.find(p => p.name === 'Ola').id);
  await ola.shared.sync();
  equal([ola.said, ola.shared.joined, await ola.names()], [['out'], false, []], 'removed');
}));

test('shared: a wrong code and a new code', () => phones(['Beni'], async ({ owner, phone, code }) => {
  const per = await phone('Per'), old = owner.shared.invite;
  await per.shared.unlock(PASSWORD);
  await rejects(per.shared.join('AAAA-AAAA-AAAA', 'Per'), 'wrong-code', 'a guess');
  await owner.shared.newInvite();
  ok(owner.shared.invite !== old, 'a different code');
  await rejects(per.shared.join(old, 'Per'), 'wrong-code', 'the old one');
  await per.shared.join(code, 'Beni on another phone');
  equal(per.shared.me.owner, true, 'the owner can come back on a new phone');
}));

test('shared: sharing and getting at the same time loses nothing', () => phones(['Beni', 'Ola'], async ({ owner, friends: [ola] }) => {
  const mine = await Promise.all(['A', 'B', 'C'].map(n => owner.import(n))), theirs = await Promise.all(['X', 'Y'].map(n => ola.import(n)));
  await Promise.all([
    (async () => { for (const s of mine) { owner.shared.sync(); await owner.shared.share(s); } })(),
    (async () => { for (const s of theirs) { await ola.shared.share(s); ola.shared.sync(); } })(),
  ]);
  await Promise.all([owner.shared.sync(), ola.shared.sync()]);
  equal([await owner.names(), await ola.names()], [['A', 'B', 'C', 'X', 'Y'], ['A', 'B', 'C', 'X', 'Y']], 'both phones');
  equal(owner.forgotten, [], 'nothing was thrown away on the way');
}));

test('shared: the password is asked once on every phone', () => phones(['Beni'], async ({ owner, phone }) => {
  const per = await phone('Per'), reopen = async () => { const s = new Shared({ store: per.store, server: SERVER, forget: () => {}, fetch: () => Promise.reject(new TypeError('offline')) }); await s.open(); return s; };
  equal(per.shared.unlocked, false, 'a new phone');
  await rejects(per.shared.unlock('WRONG'), 'wrong-password', 'a guess');
  await rejects(per.shared.join(owner.shared.invite, 'Per'), 'wrong-password', 'skipping it');
  equal([per.shared.unlocked, (await reopen()).unlocked], [false, false], 'still locked');
  per.net.online = false;
  await rejects(per.shared.unlock(PASSWORD), 'offline', 'without internet');
  equal(per.shared.unlocked, false, 'does not open by itself');
  per.net.online = true;
  await per.shared.unlock('banana');
  equal([per.shared.unlocked, (await reopen()).unlocked], [true, true], 'also after closing the app');
  await per.shared.join(owner.shared.invite, 'Per'); await per.shared.sync();
  await per.shared.leave();
  equal(per.shared.unlocked, true, 'not again after leaving');
  equal([owner.shared.password, per.shared.password], [PASSWORD, null], 'only the owner sees it');
}));

test('shared: the code in an invite link', () => {
  equal([invitedWith('#join=K7QM-93XD-FH2P'), invitedWith('#join=k7qm93xdfh2p'), invitedWith(''), invitedWith('#join=<script>'), invitedWith('#other')],
    ['K7QM-93XD-FH2P', 'K7QM-93XD-FH2P', null, null, null], 'codes');
});
