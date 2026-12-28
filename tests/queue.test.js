import { Queue } from '../js/queue.js';
import { equal, test } from './harness.js';

const ABC = ['a', 'b', 'c'];
const playOut = (queue, repeat, limit = 7) => {
  const heard = [queue.current];
  while (heard.length < limit) {
    const next = queue.advance(repeat);
    if (next === null) break;
    heard.push(next);
  }
  return heard.join('');
};

test('queue: repeat off plays to the end and stops', () => {
  equal(playOut(new Queue(ABC, 'b'), 'off'), 'bc', 'heard');
});
test('queue: repeat all goes round', () => {
  equal(playOut(new Queue(ABC, 'b'), 'all'), 'bcabcab', 'heard');
});
test('queue: repeat one stays on the song, but the next button still moves', () => {
  const q = new Queue(ABC, 'a');
  equal(playOut(q, 'one', 3), 'aaa', 'heard');
  equal(q.skip(), 'b', 'after next');
});
test('queue: next goes round at the end, back stops at the start', () => {
  const q = new Queue(ABC, 'c');
  equal([q.skip(), q.back(), q.skip(), q.back()], ['a', 'a', 'b', 'a'], 'moves');
});
test('queue: shuffle keeps the current song first and plays each song once', () => {
  const ids = [...'abcdefgh'];
  const heard = playOut(new Queue(ids, 'd', { shuffle: true }), 'off', 20);
  equal(heard[0], 'd', 'first song');
  equal([...heard].sort().join(''), 'abcdefgh', 'all songs once');
});
test('queue: shuffle really changes the order', () => {
  const q = new Queue([...'abcd'], 'a', { shuffle: true, random: () => 0 });
  equal(playOut(q, 'off'), 'acdb', 'heard');
});
test('queue: turning shuffle off carries on in the normal order', () => {
  const q = new Queue(ABC, 'b', { shuffle: true });
  q.setShuffle(false);
  equal(playOut(q, 'off'), 'bc', 'heard');
});
test('queue: removing songs', () => {
  const q = new Queue(ABC, 'b');
  q.remove('a'); equal(q.current, 'b', 'after removing an earlier song');
  q.remove('b'); equal(q.current, 'c', 'after removing the current song');
  q.remove('c'); equal([q.current, q.upNext('all'), q.upNext('off')], [null, null, null], 'when empty');
});
test('queue: moving, adding and removing songs while the list is playing', () => {
  const q = new Queue(ABC, 'b');
  q.update(['c', 'b', 'd', 'a']);
  equal(playOut(q, 'off'), 'bda', 'heard');
  const s = new Queue(ABC, 'a', { shuffle: true, random: () => 0 });
  s.update(['a', 'b', 'c', 'd']);
  equal(playOut(s, 'off'), 'acbd', 'shuffled: new songs go at the end');
  const gone = new Queue(ABC, 'a');
  gone.update(['b', 'c']);
  equal(playOut(gone, 'off'), 'abc', 'playing song was taken out of the list');
});

test('queue: chosen songs play in the order you chose them, before the rest', () => {
  const q = new Queue(ABC, 'a');
  q.choose('x'); q.choose('y'); q.choose('b');
  equal(playOut(q, 'off'), 'axybbc', 'heard');
});
test('queue: choosing a song again moves it, and it can be taken away', () => {
  const q = new Queue(ABC, 'a');
  q.choose('x'); q.choose('y'); q.choose('x');
  equal(q.chosen, ['y', 'x'], 'moved');
  q.unchoose('y');
  equal([q.chosen, q.upNext('off')], [['x'], 'x'], 'taken away');
});
test('queue: a chosen song also goes before repeating', () => {
  const one = new Queue(ABC, 'a'), all = new Queue(ABC, 'c');
  one.choose('x'); all.choose('x');
  equal([playOut(one, 'one', 4), playOut(all, 'all', 5)], ['axxx', 'cxabc'], 'heard');
});
test('queue: next and back around a chosen song', () => {
  const q = new Queue(ABC, 'a');
  q.choose('x');
  equal([q.skip(), q.back(), q.skip(), q.skip(), q.skip()], ['x', 'a', 'b', 'c', 'a'], 'moves');
});
test('queue: shuffling and changing the list while a chosen song plays', () => {
  const q = new Queue(ABC, 'a');
  q.choose('x'); q.skip();
  q.setShuffle(true);
  equal(q.current, 'x', 'still playing');
  equal(playOut(q, 'off').split('').sort().join(''), 'bcx', 'the rest once each');
  const r = new Queue(ABC, 'a');
  r.choose('x'); r.skip(); r.update(['c', 'a', 'b']);
  equal(playOut(r, 'off'), 'xb', 'new order');
});
test('queue: deleting a chosen song', () => {
  const q = new Queue(ABC, 'a');
  q.choose('x'); q.choose('b'); q.remove('b');
  equal(playOut(q, 'off'), 'axc', 'while waiting');
  const r = new Queue(ABC, 'a');
  r.choose('x'); r.choose('y'); r.skip(); r.remove('x');
  equal(playOut(r, 'off'), 'ybc', 'while playing');
});
