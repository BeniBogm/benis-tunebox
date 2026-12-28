import { openStore } from '../js/db.js';
import { equal, rejects, test } from './harness.js';

const NAME = 'benis-tunebox-tests';
const bytes = (...n) => new Uint8Array(n).buffer;
const sound = (...n) => ({ buffer: bytes(...n), type: 'audio/mp4' });
const read = async blob => blob && [...new Uint8Array(await blob.arrayBuffer())];

async function fresh(fn) {
  const wipe = () => new Promise(r => { const q = indexedDB.deleteDatabase(NAME); q.onsuccess = q.onerror = q.onblocked = r; });
  await wipe();
  const store = await openStore(NAME);
  try { await fn(store); } finally { store.close(); await wipe(); }
}
const add = (store, name, extra) => store.addSong({ name, duration: 10, audio: sound(1, 2, 3), cover: null, ...extra });

test('db: a song is still there after closing the app', () => fresh(async store => {
  const saved = await add(store, 'Phonk 3', { cover: { buffer: bytes(9, 8), type: 'image/jpeg' } });
  store.close();
  const again = await openStore(NAME);
  equal((await again.listSongs()).map(s => [s.name, s.duration, s.hasCover]), [['Phonk 3', 10, true]], 'songs');
  const blob = await again.getAudio(saved.id);
  equal([blob.type, await read(blob)], ['audio/mp4', [1, 2, 3]], 'sound');
  equal(await read(await again.getCover(saved.id)), [9, 8], 'cover');
  again.close();
}));

test('db: it reconnects by itself if the phone drops the connection', () => fresh(async store => {
  await add(store, 'A');
  store.close();
  equal((await store.listSongs()).length, 1, 'songs after a dropped connection');
}));

test('db: newest song first', () => fresh(async store => {
  for (const n of ['one', 'two', 'three']) await add(store, n);
  equal((await store.listSongs()).map(s => s.name), ['three', 'two', 'one'], 'order');
}));

test('db: names are tidied, and blank ones are refused', () => fresh(async store => {
  const song = await add(store, '  Night  ');
  equal(song.name, 'Night', 'trimmed name');
  await rejects((async () => add(store, '   '))(), 'no-name', 'blank song name');
  await rejects((async () => store.setDetails(song.id, { name: ' ' }))(), 'no-name', 'blank new name');
  await rejects((async () => store.createPlaylist(''))(), 'no-name', 'blank playlist name');
  await store.setDetails(song.id, { name: '<b>x</b> 🎧' });
  equal((await store.listSongs()).map(s => s.name), ['<b>x</b> 🎧'], 'songs');
}));

test('db: deleting a song removes it everywhere', () => fresh(async store => {
  const [a, b] = [await add(store, 'A', { cover: { buffer: bytes(1), type: 'image/jpeg' } }), await add(store, 'B')];
  const list = await store.createPlaylist('Gym');
  await store.setPlaylistSongs(list.id, [a.id, b.id]);
  await store.deleteSong(a.id);
  equal((await store.listSongs()).map(s => s.name), ['B'], 'songs');
  equal((await store.listPlaylists())[0].songIds, [b.id], 'playlist');
  equal(await store.getCover(a.id), null, 'cover');
  await rejects(store.getAudio(a.id), 'storage', 'sound of a deleted song');
}));

test('db: deleting a playlist keeps its songs', () => fresh(async store => {
  const song = await add(store, 'A');
  const list = await store.createPlaylist('Gym');
  await store.addToPlaylist(list.id, song.id);
  await store.deletePlaylist(list.id);
  equal([(await store.listPlaylists()).length, (await store.listSongs()).length], [0, 1], 'playlists and songs');
}));

test('db: a song is only in a playlist once, and order is kept', () => fresh(async store => {
  const list = await store.createPlaylist('Gym');
  for (const id of ['x', 'y', 'x']) await store.addToPlaylist(list.id, id);
  equal((await store.listPlaylists())[0].songIds, ['x', 'y'], 'after adding');
  await store.setPlaylistSongs(list.id, ['y', 'x']);
  await store.renamePlaylist(list.id, 'Run');
  const after = (await store.listPlaylists())[0];
  equal([after.name, after.songIds], ['Run', ['y', 'x']], 'after moving and renaming');
}));

test('db: a full phone gives a clear message and leaves no half-saved song', () => fresh(async store => {
  const real = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value) {
    if (this.name === 'sounds') throw new DOMException('full', 'QuotaExceededError');
    return real.call(this, value);
  };
  try { await rejects(add(store, 'Too big'), 'full', 'saving'); } finally { IDBObjectStore.prototype.put = real; }
  equal((await store.listSongs()).length, 0, 'songs');
}));

test('db: a song can get an artist and your own cover', () => fresh(async store => {
  const picture = n => ({ buffer: new Uint8Array([n]).buffer, type: 'image/jpeg' });
  const first = async id => [...new Uint8Array(await (await store.getCover(id)).arrayBuffer())][0];
  const { id } = await store.addSong({ name: 'A', artist: ' Wham! ', duration: 5, audio: picture(1), cover: null });
  equal((await store.listSongs())[0].artist, 'Wham!', 'artist from the import');
  await store.setFavourite(id, true);
  await store.setDetails(id, { name: ' B ', artist: 'X', cover: picture(7) });
  let [song] = await store.listSongs();
  equal([song.name, song.artist, song.hasCover, song.coverNumber, song.favourite, await first(id)], ['B', 'X', true, 1, true, 7], 'everything new');
  await store.setDetails(id, { name: 'B', artist: '' });
  [song] = await store.listSongs();
  equal([song.artist, song.coverNumber, await first(id)], ['', 1, 7], 'artist taken away, cover kept');
}));
