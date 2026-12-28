import { openStore } from '../js/db.js';
import { Tally, addUp, byPlays, byTime, dayKey, lastDays, longTime } from '../js/stats.js';
import { equal, near, test } from './harness.js';

function setUp() {
  const saved = [];
  let now = new Date(2026, 11, 28, 20, 0, 0).getTime();
  const tally = new Tally(async l => { saved.push(l); }, () => now);
  // Plays from one position to another, telling the tally every `every` seconds.
  const listen = (from, to, { speed = 1, every = 0.25 } = {}) => {
    tally.tick(from, speed);
    for (let p = from + every * speed; p <= to + 1e-9; p += every * speed) { now += every * 1000; tally.tick(p, speed); }
  };
  const total = () => { tally.flush(); return addUp(saved); };
  return { tally, listen, total, saved, wait: s => { now += s * 1000; } };
}

test('stats: counts listening time, and half a song is a play', () => {
  const { tally, listen, total } = setUp();
  tally.start('a', 40); listen(0, 19);
  equal(total().plays, 0, 'plays after 19 of 40 seconds');
  listen(19, 21);
  near(total().seconds, 21, 0.01, 'seconds'); equal(total().plays, 1, 'plays after 21 seconds');
  listen(21, 40);
  equal(total().plays, 1, 'still one play at the end');
});

test('stats: 30 seconds is enough for a long song', () => {
  const { tally, listen, total } = setUp();
  tally.start('a', 600); listen(0, 31);
  equal(total().plays, 1, 'plays');
});

test('stats: pausing and jumping around add nothing', () => {
  const { tally, listen, total, wait } = setUp();
  tally.start('a', 100); listen(0, 5);
  wait(3600); listen(5, 6);
  near(total().seconds, 6, 0.3, 'after an hour paused');
  tally.tick(90, 1); listen(90, 92); tally.tick(10, 1); listen(10, 11);
  near(total().seconds, 9, 0.3, 'after jumping forward and back');
});

test('stats: works when the locked phone only reports now and then', () => {
  const { tally, listen, total } = setUp();
  tally.start('a', 200); listen(0, 120, { every: 20 });
  near(total().seconds, 120, 0.01, 'seconds');
});

test('stats: a slowed song counts the time you really listened', () => {
  const { tally, listen, total } = setUp();
  tally.start('a', 100 / 0.5); listen(0, 50, { speed: 0.5 });
  near(total().seconds, 100, 0.5, 'seconds');
});

test('stats: a song on repeat counts every time', () => {
  const { tally, listen, total } = setUp();
  for (let i = 0; i < 3; i++) { tally.start('a', 10); listen(0, 10); }
  equal(total().plays, 3, 'plays');
});

test('stats: adds up per song and per day, and ranks both ways', () => {
  const listens = [
    { day: '2026-12-28', songId: 'long', seconds: 300, plays: 2 }, { day: '2026-12-28', songId: 'short', seconds: 100, plays: 9 },
    { day: '2026-12-01', songId: 'long', seconds: 50, plays: 1 },
  ];
  const all = addUp(listens);
  equal([all.seconds, all.plays], [450, 12], 'all time');
  equal([[...all.songs].sort(byTime)[0].id, [...all.songs].sort(byPlays)[0].id], ['long', 'short'], 'favourites');
  const week = addUp(listens, lastDays(7, new Date(2026, 11, 28)));
  equal([week.seconds, week.perDay.get('2026-12-28'), week.perDay.has('2026-12-01')], [400, 400, false], 'this week');
});

test('stats: days are right across months and years', () => {
  equal(lastDays(3, new Date(2027, 0, 1, 0, 5)), ['2026-12-30', '2026-12-31', '2027-01-01'], 'days');
  equal(dayKey(new Date(2026, 2, 5, 23, 59)), '2026-03-05', 'late evening');
});

test('stats: times read well', () => {
  equal([0, 59, 60, 3540, 3600, 11520].map(longTime), ['0 sec', '59 sec', '1 min', '59 min', '1 h', '3 h 12 min'], 'times');
});

test('stats: history adds up in storage', async () => {
  const NAME = 'benis-tunebox-tests-stats';
  const wipe = () => new Promise(r => { const q = indexedDB.deleteDatabase(NAME); q.onsuccess = q.onerror = q.onblocked = r; });
  await wipe();
  const store = await openStore(NAME);
  const one = { day: '2026-12-28', songId: 'a', seconds: 10, plays: 1 };
  await Promise.all([store.addListening(one), store.addListening(one), store.addListening({ ...one, day: '2026-12-29' })]);
  const saved = await store.listListening();
  equal(saved.map(l => [l.day, l.seconds, l.plays]), [['2026-12-28', 20, 2], ['2026-12-29', 10, 1]], 'saved');
  store.close();
  await wipe();
});
