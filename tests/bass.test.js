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
/** How much stronger the bass got compared with the rest. */
const gained = (now, before) => (strength(now, 60, 1, 4) - strength(now, 1000, 1, 4)) - (strength(before, 60, 1, 4) - strength(before, 1000, 1, 4));

test('bass: more gives more bass and less gives less, and the rest stays', async () => {
  const song = makeTones({ seconds: 5, tones: [[60, 0.45], [1000, 0.45]] });
  const before = await open(song), more = await changeBass(song, 10), less = await changeBass(song, -10), bit = await changeBass(song, 3);
  const up = gained(await open(blobOf(more)), before), down = gained(await open(blobOf(less)), before), little = gained(await open(blobOf(bit)), before);
  ok(up > 7, `most bass: ${up.toFixed(1)} dB`);
  ok(down < -9, `least bass: ${down.toFixed(1)} dB`);
  ok(little > 1.5 && little < up, `a bit: ${little.toFixed(1)} dB`);
  near(strength(await open(blobOf(less)), 1000, 1, 4), strength(before, 1000, 1, 4), 1, 'the rest with less bass');
});

test('bass: the loudest song does not crackle with the most bass', async () => {
  const made = await changeBass(makeTones({ seconds: 5, tones: [[60, 0.6], [1000, 0.39]] }), 10);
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
