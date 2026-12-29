import { PIECE } from '../server/group.js';
import { equal, ok, test } from './harness.js';
import { fakeServer } from './fake-server.js';

const sound = (size, n = 1) => new Uint8Array(size).fill(n);
const PASSWORD = 'BANANA';
const SONG = { name: 'Song', artist: 'Wham!', duration: 30, speed: 1, type: 'audio/mp4', size: 10, cover: false };

/** Someone who talks to the server without the app. */
function visitor(server, token) {
  return async (method, path, data) => {
    const raw = data instanceof Uint8Array;
    const r = await server.fetch(`https://server.test/${path}`, {
      method, body: raw ? data : data && JSON.stringify(data), headers: { Origin: 'https://benibogm.github.io', ...(token && { Authorization: `Bearer ${token}` }) },
    });
    const isJson = r.headers.get('Content-Type')?.includes('json');
    return { status: r.status, headers: r.headers, data: isJson ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
  };
}
async function group(server, ...names) {
  const ask = visitor(server), { code } = (await ask('POST', 'setup', { password: PASSWORD })).data;
  const enter = async (secret, name) => { const { data } = await ask('POST', 'join', { password: PASSWORD, code: secret, name }); return Object.assign(visitor(server, data.token), { id: data.me.id }); };
  const owner = await enter(code, 'Beni'), { invite } = (await owner('GET', 'list')).data;
  return { owner, code, invite, friends: await Promise.all(names.map(n => enter(invite, n))), enter };
}
async function send(person, song = SONG, bytes = sound(song.size)) {
  const { data: { id } } = await person('POST', 'songs', song);
  for (let n = 0; n * PIECE < song.size; n++) await person('PUT', `songs/${id}/sound/${n}`, bytes.slice(n * PIECE, (n + 1) * PIECE));
  return { id, done: await person('POST', `songs/${id}/done`) };
}

test('server: only the first one can start the group, and gets the owner code', async () => {
  const server = fakeServer(), ask = visitor(server);
  const page = await ask('GET', '');
  ok(new TextDecoder().decode(page.data).includes('Start the group'), 'the page to start with');
  equal((await ask('POST', 'setup', { password: ' abc ' })).data.error, 'short-password', 'a password that is too short');
  const first = await ask('POST', 'setup', { password: PASSWORD }), second = await ask('POST', 'setup', { password: 'MINE' });
  ok(/^([A-Z2-9]{4}-){2}[A-Z2-9]{4}$/.test(first.data.code), `code: ${first.data.code}`);
  equal([second.status, second.data], [409, { error: 'taken' }], 'the next one');
  ok(!new TextDecoder().decode((await ask('GET', '')).data).includes('Start the group'), 'the button is gone');
});

test('server: you need the code to get in, typed any way you like', async () => {
  const server = fakeServer(), ask = visitor(server);
  equal((await ask('POST', 'join', { password: '', code: '', name: 'X' })).status, 403, 'before there is a group');
  const { invite } = await group(server);
  equal((await ask('POST', 'join', { password: PASSWORD, code: 'AAAA-BBBB-CCCC', name: 'X' })).data.error, 'wrong-code', 'a guess');
  equal((await ask('POST', 'join', { password: PASSWORD, code: invite, name: ' ' })).data.error, 'no-name', 'no name');
  const typed = await ask('POST', 'join', { password: PASSWORD, code: ` ${invite.toLowerCase().replaceAll('-', ' ')} `, name: ' Ola ' });
  equal([typed.status, typed.data.me.name, typed.data.me.owner], [200, 'Ola', false], 'small letters and spaces');
  for (const [method, path] of [['GET', 'list'], ['POST', 'songs'], ['POST', 'invite'], ['GET', 'songs/x/sound/0'], ['DELETE', 'people/x']]) {
    equal((await ask(method, path, method === 'POST' ? {} : undefined)).status, 401, `${method} ${path} without being in the group`);
    equal((await visitor(server, 'f'.repeat(64))(method, path, method === 'POST' ? {} : undefined)).status, 401, `${method} ${path} with a made-up key`);
  }
});

test('server: guessing codes is stopped', async () => {
  const server = fakeServer(), ask = visitor(server), { invite } = await group(server);
  for (let i = 0; i < 100; i++) await ask('POST', 'join', { password: PASSWORD, code: 'AAAABBBB' + i, name: 'X' });
  equal((await ask('POST', 'join', { password: PASSWORD, code: invite, name: 'X' })).status, 429, 'too many tries');
  server.wait(61 * 60_000);
  equal((await ask('POST', 'join', { password: PASSWORD, code: invite, name: 'X' })).status, 200, 'an hour later');
  for (let i = 0; i < 100; i++) await ask('POST', 'enter', { password: 'GUESS' + i });
  equal([(await ask('POST', 'enter', { password: PASSWORD })).status, (await ask('POST', 'join', { password: PASSWORD, code: invite, name: 'X' })).status], [429, 429], 'guessing the password');
});

test('server: without the password you do not get in, not even with the right code', async () => {
  const server = fakeServer(), ask = visitor(server);
  equal((await ask('POST', 'enter', { password: '' })).data.error, 'wrong-password', 'before there is a group');
  const { code, invite, owner, friends: [ola] } = await group(server, 'Ola');
  for (const password of ['', 'WRONG', 'BANANA1', undefined, null, 7, ['BANANA'], {}]) {
    equal((await ask('POST', 'enter', { password })).data.error, 'wrong-password', `password ${JSON.stringify(password)}`);
    for (const secret of [code, invite]) equal((await ask('POST', 'join', { password, code: secret, name: 'X' })).data.error, 'wrong-password', 'joining with it');
  }
  equal([(await ask('POST', 'enter', { password: PASSWORD })).status, (await ask('POST', 'enter', { password: ' banana ' })).status], [200, 200], 'the right one, also in small letters');
  equal((await ask('POST', 'join', { password: PASSWORD, code: PASSWORD, name: 'X' })).data.error, 'wrong-code', 'the password alone');
  equal([(await owner('GET', 'list')).data.password, 'password' in (await ola('GET', 'list')).data], [PASSWORD, false], 'only the owner can look it up');
});

test('server: a song someone adds can be fetched by the others, exactly the same', async () => {
  const server = fakeServer(), { owner, friends: [ola] } = await group(server, 'Ola');
  const bytes = sound(2 * PIECE + 7, 3); bytes[PIECE] = 9;
  const { data: { id } } = await ola('POST', 'songs', { ...SONG, size: bytes.length, cover: true });
  for (const n of [2, 0, 1]) await ola('PUT', `songs/${id}/sound/${n}`, bytes.slice(n * PIECE, (n + 1) * PIECE));
  equal((await ola('POST', `songs/${id}/done`)).data.error, 'not-finished', 'the cover is missing');
  equal((await owner('GET', 'list')).data.songs, [], 'not shown before it is complete');
  await ola('PUT', `songs/${id}/cover`, sound(5, 4));
  equal((await ola('POST', `songs/${id}/done`)).status, 200, 'finished');
  const [song] = (await owner('GET', 'list')).data.songs;
  equal([song.name, song.artist, song.byName, song.size, song.cover, 'ready' in song], ['Song', 'Wham!', 'Ola', bytes.length, true, false], 'in the list');
  const got = await Promise.all([0, 1, 2].map(async n => (await owner('GET', `songs/${id}/sound/${n}`)).data));
  const whole = new Uint8Array(await new Blob(got).arrayBuffer());
  ok(whole.length === bytes.length && whole.every((v, i) => v === bytes[i]), 'the sound');
  equal([...(await owner('GET', `songs/${id}/cover`)).data], [4, 4, 4, 4, 4], 'the cover');
});

test('server: you can only remove your own songs, the owner can remove all', async () => {
  const server = fakeServer(), { owner, friends: [ola, kari] } = await group(server, 'Ola', 'Kari');
  const one = await send(ola), two = await send(ola);
  equal((await kari('DELETE', `songs/${one.id}`)).data.error, 'not-yours', 'someone else');
  equal((await kari('PUT', `songs/${one.id}/sound/0`, sound(10))).status, 403, 'changing the sound');
  equal([(await ola('DELETE', `songs/${one.id}`)).status, (await owner('DELETE', `songs/${two.id}`)).status], [200, 200], 'yours, and the owner');
  equal([(await kari('GET', 'list')).data.songs, (await kari('GET', `songs/${one.id}/sound/0`)).status, server.files()], [[], 404, 0], 'all gone');
});

test('server: someone who is removed is out at once, and a new code replaces the old one', async () => {
  const server = fakeServer(), { owner, invite, friends: [ola, kari] } = await group(server, 'Ola', 'Kari');
  await send(ola);
  equal([(await ola('DELETE', `people/${kari.id}`)).status, (await ola('POST', 'invite')).status, 'invite' in (await ola('GET', 'list')).data], [403, 403, false], 'only the owner');
  await owner('DELETE', `people/${ola.id}`);
  equal((await ola('GET', 'list')).status, 401, 'removed');
  const list = (await owner('GET', 'list')).data;
  equal([list.people.map(p => p.name), list.songs[0].byName], [['Beni', 'Kari'], 'Ola'], 'the song stays');
  const { invite: fresh } = (await owner('POST', 'invite')).data;
  equal([(await visitor(server)('POST', 'join', { password: PASSWORD, code: invite, name: 'Ola' })).status, (await visitor(server)('POST', 'join', { password: PASSWORD, code: fresh, name: 'Per' })).status], [403, 200], 'old and new code');
  await kari('DELETE', `people/${kari.id}`);
  equal((await kari('GET', 'list')).status, 401, 'left by themselves');
});

test('server: it says no to nonsense, too big songs and a full playlist', async () => {
  const server = fakeServer(), { owner } = await group(server);
  const tries = [{ size: 0 }, { size: -5 }, { size: 1.5 }, { size: '9' }, { type: 'text/html' }, { duration: 'x' }, { speed: 99 }, { name: '' }].map(bad => owner('POST', 'songs', { ...SONG, ...bad }));
  equal((await Promise.all(tries)).map(r => r.status), Array(8).fill(400), 'nonsense');
  equal((await owner('POST', 'songs', { ...SONG, size: 61_000_000 })).data.error, 'song-too-big', 'too big');
  const { data: { id } } = await owner('POST', 'songs', SONG);
  equal([(await owner('PUT', `songs/${id}/sound/0`, sound(11))).status, (await owner('PUT', `songs/${id}/sound/1`, sound(10))).status, (await owner('PUT', `songs/${id}/sound/x`, sound(10))).status], [400, 400, 400], 'pieces that do not fit');
  equal((await send(owner, { ...SONG, size: 10 }, sound(9))).done.data.error, 'not-finished', 'a missing piece');
  for (let i = 0; i < 76; i++) await owner('POST', 'songs', { ...SONG, size: 60_000_000 });
  equal((await owner('POST', 'songs', { ...SONG, size: 60_000_000 })).data.error, 'full', 'full');
  server.wait(25 * 60 * 60_000);
  await owner('POST', 'songs', SONG);
  equal((await owner('POST', 'songs', { ...SONG, size: 60_000_000 })).status, 200, 'songs that were never finished make room after a day');
});

test('server: only the app may use it from a web page, and files never open as a page', async () => {
  const server = fakeServer(), { owner } = await group(server), { id } = await send(owner);
  const from = origin => server.fetch('https://server.test/list', { method: 'OPTIONS', headers: { Origin: origin } });
  equal([(await from('https://benibogm.github.io')).headers.get('Access-Control-Allow-Origin'), (await from('https://evil.test')).headers.get('Access-Control-Allow-Origin')], ['https://benibogm.github.io', null], 'who may');
  const { headers } = await owner('GET', `songs/${id}/sound/0`);
  equal([headers.get('Content-Type'), headers.get('X-Content-Type-Options')], ['application/octet-stream', 'nosniff'], 'files');
});
