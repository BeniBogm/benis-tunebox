import { ALL_FORMATS, BlobSource, Input } from '../vendor/mediabunny/mediabunny.min.mjs';
import { openStore } from '../js/db.js';
import { extractSong } from '../js/extract.js';
import { soundWave, trimSound } from '../js/trim.js';
import { equal, near, ok, rejects, test } from './harness.js';
import { makeClip, makeWav } from './fixtures.js';

const NAME = 'benis-tunebox-tests-edit';
const wipe = () => new Promise(r => { const q = indexedDB.deleteDatabase(NAME); q.onsuccess = q.onerror = q.onblocked = r; });
const blobOf = s => new Blob([s.buffer], { type: s.type });

test('edit: trimming keeps exactly the part you picked', async () => {
  // Silent except between 1 and 2 seconds.
  const song = await extractSong(await makeClip({ seconds: 4, loud: [1, 2] }));
  const cut = await trimSound(blobOf(song), 1, 2);
  equal(cut.type, 'audio/mp4', 'type');
  near(cut.duration, 1, 0.1, 'length');
  const wave = await soundWave(blobOf(cut), cut.duration, 10);
  ok(wave.slice(1, 9).every(v => v > 0.5), `the loud part should fill it: ${wave.map(v => v.toFixed(1))}`);
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blobOf(cut)) });
  equal([(await input.getVideoTracks()).length, await (await input.getPrimaryAudioTrack()).getCodec()], [0, 'aac'], 'still the same kind of sound');
});

test('edit: a sound file can be trimmed too', async () => {
  const cut = await trimSound(makeWav({ seconds: 3 }), 0.5, 2);
  equal(cut.type, 'audio/wav', 'type');
  near(cut.duration, 1.5, 0.1, 'length');
});

test('edit: a file that cannot be trimmed gives a clear message', async () => {
  await rejects(trimSound(new Blob(['nope']), 0, 1), 'trim', 'text file');
});

test('edit: the sound wave shows where it is loud, and gives up on very long songs', async () => {
  const song = await extractSong(await makeClip({ seconds: 4, loud: [2, 3] }));
  const wave = await soundWave(blobOf(song), song.duration, 8);
  ok(wave[1] < 0.1 && wave[4] > 0.5 && wave[7] < 0.1, `wave: ${wave.map(v => v.toFixed(1))}`);
  equal(await soundWave(blobOf(song), 3600, 8), null, 'one hour');
});

test('edit: a trim and bass can be changed and undone, and survive closing the app', async () => {
  await wipe();
  const bytes = async blob => [...new Uint8Array(await blob.arrayBuffer())];
  const sound = (n, duration) => ({ buffer: new Uint8Array([n]).buffer, type: 'audio/mp4', duration });
  let store = await openStore(NAME);
  const { id } = await store.addSong({ name: 'A', duration: 60, audio: { buffer: new Uint8Array([1, 2, 3]).buffer, type: 'audio/mp4' }, cover: null });
  await store.setSpeed(id, 0.8);
  await store.setFavourite(id, true);
  await store.saveSound(id, sound(6, 60), { trim: false, bass: 4, bassWay: 2 });
  const [onlyBass] = await store.listSongs();
  equal([onlyBass.duration, onlyBass.fullDuration, onlyBass.trim, onlyBass.bass, onlyBass.bassWay], [60, 60, undefined, 4, 2], 'only more bass');
  await store.saveSound(id, sound(7, 20), { trim: { start: 10, end: 30 }, bass: 0 });
  const [noBass] = await store.listSongs();
  equal([noBass.bass, noBass.bassWay], [undefined, undefined], 'bass back to normal');
  await store.saveSound(id, sound(8, 10), { trim: { start: 5, end: 15 }, bass: -2 });      // editing again must not lose the original
  store.close();
  store = await openStore(NAME);
  const [song] = await store.listSongs();
  equal([song.duration, song.fullDuration, song.trim, song.bass, song.speed, song.favourite], [10, 60, { start: 5, end: 15 }, -2, 0.8, true], 'song');
  equal([await bytes(await store.getAudio(id)), await bytes(await store.getFullAudio(id))], [[8], [1, 2, 3]], 'sounds');
  await store.saveSound(id, null);
  const [back] = await store.listSongs();
  equal([back.duration, back.trim, back.bass, back.fullDuration, back.speed], [60, undefined, undefined, undefined, 0.8], 'after undoing');
  equal(await bytes(await store.getAudio(id)), [1, 2, 3], 'whole sound is back');
  store.close();
  await wipe();
});

test('edit: songs, playlists and photo from the version on your phone survive the update', async () => {
  await wipe();
  await new Promise((done, fail) => {      // exactly what version 2 of the app made
    const q = indexedDB.open(NAME, 2);
    q.onupgradeneeded = () => {
      for (const s of ['songs', 'sounds', 'covers', 'playlists', 'settings']) q.result.createObjectStore(s, { keyPath: 'id' });
      const put = (s, v) => q.transaction.objectStore(s).put(v);
      put('songs', { id: 'old', name: 'Old song', duration: 5, addedAt: 1, hasCover: true });
      put('sounds', { id: 'old', buffer: new Uint8Array([4, 5]).buffer, type: 'audio/mp4' });
      put('covers', { id: 'old', buffer: new Uint8Array([6]).buffer, type: 'image/jpeg' });
      put('playlists', { id: 'p', name: 'Gym', songIds: ['old'], createdAt: 1 });
      put('settings', { id: 'photo', buffer: new Uint8Array([9]).buffer, type: 'image/jpeg' });
    };
    q.onsuccess = () => { q.result.close(); done(); };
    q.onerror = fail;
  });
  const store = await openStore(NAME);
  equal([(await store.listSongs())[0].name, (await store.listPlaylists())[0].songIds], ['Old song', ['old']], 'songs and playlists');
  equal([(await store.getAudio('old')).size, (await store.getFullAudio('old')).size, (await store.getCover('old')).size, (await store.getPhoto()).size], [2, 2, 1, 1], 'sound, cover and photo');
  await store.addListening({ day: '2026-12-28', songId: 'old', seconds: 5, plays: 1 });
  equal((await store.listListening()).length, 1, 'history works');
  store.close();
  await wipe();
});
