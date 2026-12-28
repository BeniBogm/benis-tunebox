import { bassName, bassSteps, changeBass } from '../js/bass.js';
import { extractSong } from '../js/extract.js';
import { equal, near, ok, rejects, test } from './harness.js';
import { makeClip, makeTones } from './fixtures.js';

const blobOf = s => new Blob([s.buffer], { type: s.type });
const open = async (blob, rate = 44100) => new OfflineAudioContext(2, 1, rate).decodeAudioData(await blob.arrayBuffer());

/** How strong one tone is in the sound, in dB, between two moments. */
function strength(sound, hz, from, to) {
  const d = sound.getChannelData(0).subarray(from * sound.sampleRate, to * sound.sampleRate);
  const k = 2 * Math.cos((2 * Math.PI * hz) / sound.sampleRate);
  let a = 0, b = 0;
  for (const x of d) { const y = x + k * a - b; b = a; a = y; }
  return 10 * Math.log10((a * a + b * b - k * a * b) / (d.length * d.length));
}
const loudest = sound => { let top = 0; for (const v of sound.getChannelData(0)) top = Math.max(top, Math.abs(v)); return top; };
async function withoutEncoder(work) {
  const real = globalThis.AudioEncoder;
  globalThis.AudioEncoder = undefined;
  try { return await work(); } finally { globalThis.AudioEncoder = real; }
}
const change = (now, before, hz) => strength(now, hz, 1, 4) - strength(before, hz, 1, 4);

test('bass: every step up gives more, and the most is a lot', async () => {
  const song = makeTones({ seconds: 5, tones: [[60, 0.45], [1000, 0.45]] }), before = await open(song);
  const over = [];      // how much the bass grew compared with the rest
  for (const level of [-10, -4, 1, 5, 10, 15, 20]) {
    const now = await open(blobOf(await changeBass(song, level)));
    over.push(change(now, before, 60) - change(now, before, 1000));
  }
  const words = over.map(v => v.toFixed(1)).join(', ');
  ok(over.every((v, i) => i === 0 || v > over[i - 1] + 1), `always more: ${words}`);
  ok(over[0] < -12 && over[4] > 9 && over[6] > 18, `strong enough: ${words}`);
});

test('bass: the bass itself gets louder, not only the rest quieter', async () => {
  const song = makeTones({ seconds: 5, tones: [[60, 0.3], [1000, 0.4]] }), before = await open(song);
  const half = await open(blobOf(await changeBass(song, 10))), most = await open(blobOf(await changeBass(song, 20)));
  ok(change(half, before, 60) > 7 && change(most, before, 60) > 7, `bass: ${change(half, before, 60).toFixed(1)}, ${change(most, before, 60).toFixed(1)}`);
  ok(change(half, before, 1000) > -8, `the rest at +10: ${change(half, before, 1000).toFixed(1)}`);
});

test('bass: nothing goes missing between the bass and the rest', async () => {
  const song = makeTones({ seconds: 5, tones: [[60, 0.1], [150, 0.1], [220, 0.1], [300, 0.1], [1000, 0.1]] }), before = await open(song);
  for (const level of [-5, 1, 3, 6]) {
    const now = await open(blobOf(await changeBass(song, level)));
    const [bass, a, b, c, rest] = [60, 150, 220, 300, 1000].map(hz => change(now, before, hz));
    ok([a, b, c].every(v => v > Math.min(bass, rest) - 1.5), `at ${level}: ${[bass, a, b, c, rest].map(v => v.toFixed(1))}`);
  }
});

test('bass: a slowed song sounds the same in the editor as after saving', async () => {
  // Slowed to 0.8, a 100 Hz sound comes out at 80 Hz. The editor hears that one, saving happens before the slowing.
  const through = async (hz, speed) => {
    const sound = await open(makeTones({ seconds: 5, tones: [[hz, 0.2]] })), context = new OfflineAudioContext(2, sound.length, 44100);
    const player = context.createBufferSource(), steps = bassSteps(context);
    player.buffer = sound; steps.set(8, speed);
    player.connect(steps.input); steps.output.connect(context.destination); player.start();
    return change(await context.startRendering(), sound, hz);
  };
  near(await through(160, 0.8), await through(200, 1), 0.3, 'just above the bass');
});

test('bass: the loudest song does not crackle with the most bass', async () => {
  const made = await changeBass(makeTones({ seconds: 5, tones: [[60, 0.6], [1000, 0.39]] }), 20);
  const top = loudest(await open(blobOf(made)));
  ok(top < 1, `loudest moment: ${top.toFixed(2)}`);
});

test('bass: a long song keeps its length, and the pieces fit together exactly', async () => {
  const song = makeTones({ seconds: 47, tones: [[60, 0.3], [1000, 0.3]] });
  near((await changeBass(song, 8)).duration, 47, 0.1, 'length');

  const before = await open(song), context = new OfflineAudioContext(2, before.length, 44100);
  const player = context.createBufferSource(), steps = bassSteps(context);
  player.buffer = before;
  steps.set(8);
  player.connect(steps.input); steps.output.connect(context.destination); player.start();
  const inOneGo = (await context.startRendering()).getChannelData(0);
  const inPieces = (await open(blobOf(await withoutEncoder(() => changeBass(song, 8))))).getChannelData(0);      // a .wav, so nothing else differs
  let worst = 0;
  inOneGo.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - inPieces[i])); });
  ok(worst < 0.0001, `biggest difference: ${worst}`);
});

test('bass: works on the sound of a video, and starts and stops at the same moments', async () => {
  const song = await extractSong(await makeClip({ seconds: 4, loud: [1, 2] }));
  const made = await changeBass(blobOf(song), 5);
  near(made.duration, song.duration, 0.1, 'length');
  const when = async s => { const b = await open(blobOf(s)), d = b.getChannelData(0); return [d.findIndex(v => Math.abs(v) > 0.2) / b.sampleRate, d.findLastIndex(v => Math.abs(v) > 0.2) / b.sampleRate]; };
  const [from, to] = await when(made), [from0, to0] = await when(song);
  near(from, from0, 0.06, 'start'); near(to, to0, 0.06, 'end');
});

test('bass: a phone that cannot make the small kind of file still saves it', async () => {
  const made = await withoutEncoder(() => changeBass(makeTones({ seconds: 2, tones: [[60, 0.3]] }), 5));
  equal(made.type, 'audio/wav', 'type');
  near(made.duration, 2, 0.05, 'length');
});

test('bass: a broken file gives a clear message', async () => {
  await rejects(changeBass(new Blob(['nope']), 5), 'bass', 'text file');
});

test('bass: the slider says what it does', () => {
  equal([bassName(0), bassName(4), bassName(-3)], ['Normal bass', 'More bass · +4', 'Less bass · −3'], 'words');
});
