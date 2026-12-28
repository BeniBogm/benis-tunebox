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
