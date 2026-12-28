import { COLOURS, DEFAULT, preparePhoto, readChoice, saveChoice, textFor } from '../js/background.js';
import { openStore } from '../js/db.js';
import { equal, ok, rejects, test } from './harness.js';

const KEY = 'benis-tunebox-background';
async function keepingYours(fn) {      // never lose the real choice while testing
  const real = localStorage.getItem(KEY);
  try { await fn(); } finally { if (real === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, real); }
}
const contrast = (hex, tone) => {
  const lum = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [a, b] = [lum(hex), tone === 'light' ? lum('#15171b') : lum('#f4f5f7')].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

test('background: text can be read on every colour, even odd ones', () => {
  const odd = ['#ff0000', '#00ff00', '#0000ff', '#808080', '#ffd24a', '#7a7a7a', '#a0522d'];
  for (const hex of [...COLOURS.map(c => c[1]), ...odd]) {
    const c = contrast(hex, textFor(hex).tone);
    ok(c >= 3.9, `${hex} only has a contrast of ${c.toFixed(1)}`);
  }
  equal([textFor('#ffffff').tone, textFor('#000000').tone], ['light', 'dark'], 'white and black');
});

test('background: your choice is remembered', () => keepingYours(() => {
  const mine = { kind: 'colour', colour: '#101c33', darken: 40 };
  saveChoice(mine);
  equal(readChoice(), mine, 'choice');
}));

test('background: a damaged setting falls back to the normal one', () => keepingYours(() => {
  for (const bad of ['', 'nonsense', '{}', '{"kind":"colour","colour":"red;}","darken":5}']) {
    localStorage.setItem(KEY, bad);
    equal(readChoice(), DEFAULT, `after ${bad || 'nothing'}`);
  }
}));

test('background: a big photo is made smaller and keeps its shape', async () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 3000, height: 4000 });
  canvas.getContext('2d').fillRect(0, 0, 3000, 4000);
  const file = await new Promise(r => canvas.toBlob(r, 'image/png'));
  const photo = await preparePhoto(file);
  const made = await createImageBitmap(new Blob([photo.buffer], { type: photo.type }));
  equal([made.width, made.height, photo.type], [1200, 1600, 'image/jpeg'], 'photo');
});

test('background: a file that is not a picture says so', async () => {
  await rejects(preparePhoto(new Blob(['nope'], { type: 'image/jpeg' })), 'bad-photo', 'text file');
});

test('background: the photo is saved, and songs from the first version are kept', async () => {
  const NAME = 'benis-tunebox-tests-upgrade';
  const wipe = () => new Promise(r => { const q = indexedDB.deleteDatabase(NAME); q.onsuccess = q.onerror = q.onblocked = r; });
  await wipe();
  await new Promise((done, fail) => {      // exactly what version 1 of the app made
    const q = indexedDB.open(NAME, 1);
    q.onupgradeneeded = () => {
      for (const s of ['songs', 'sounds', 'covers', 'playlists']) q.result.createObjectStore(s, { keyPath: 'id' });
      q.transaction.objectStore('songs').put({ id: 'old', name: 'Old song', duration: 5, addedAt: 1, hasCover: false });
    };
    q.onsuccess = () => { q.result.close(); done(); };
    q.onerror = fail;
  });
  const store = await openStore(NAME);
  equal((await store.listSongs()).map(s => s.name), ['Old song'], 'songs after the update');
  equal(await store.getPhoto(), null, 'photo before choosing one');
  await store.savePhoto({ buffer: new Uint8Array([7, 7]).buffer, type: 'image/jpeg' });
  store.close();
  const again = await openStore(NAME);
  equal((await again.getPhoto()).size, 2, 'photo after closing the app');
  again.close();
  await wipe();
});
