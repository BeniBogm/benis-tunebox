// More or less bass. The change is put into the song itself, because an iPhone only keeps a plain sound file
// playing while it is locked. The editor plays through the same steps, so what you hear there is what you get.
import {
  AudioBufferSource, BlobSource, ALL_FORMATS, BufferTarget, Input, Mp4OutputFormat, Output, WavOutputFormat, canEncodeAudio,
} from '../vendor/mediabunny/mediabunny.min.mjs';
import { tryPlaying } from './extract.js';

export const LEAST_BASS = -10, MOST_BASS = 20;      // the two ends of the slider
/** Goes up when the same number starts to sound different, so songs saved the old way can be made again. */
export const BASS_WAY = 2;
const LONGEST = 15 * 60;                    // seconds; longer songs would take too much memory on a phone
const PIECE = 128 * 7000, RUN_UP = 128 * 350;       // samples: about 20 seconds and 1 second

const MESSAGES = {
  bass: 'The bass of this song could not be changed. The song is still the same.',
  'bass-long': 'Bass works on songs up to 15 minutes. Make it shorter first.',
};
export class BassError extends Error {
  constructor(code, cause) { super(MESSAGES[code], { cause }); this.code = code; }
}

export const bassName = level => (level === 0 ? 'Normal bass' : level > 0 ? `More bass · +${level}` : `Less bass · −${-level}`);

// A loud song has no room for more: turned up, it would crackle. So sound above `from` is bent softly and never gets past `top`.
const ROOM = 64;      // these curves only take sounds from -1 to 1, so everything is made this much smaller first
const softTop = (from, top) => Float32Array.from({ length: 16385 }, (_, i) => {
  const x = (i / 8192 - 1) * ROOM, size = Math.abs(x);
  return Math.sign(x) * (size < from ? size : from + (top - from) * Math.tanh((size - from) / (top - from)));
});
let bassTop = null, songTop = null;

/**
 * Splits the song in two. The bass is pushed hard against a soft top of its own, which makes it big and full, while the
 * rest is turned down a little to give it space. Then they are put together again.
 */
export function bassSteps(context) {
  bassTop ??= softTop(0.48, 0.8);
  songTop ??= softTop(0.78, 0.94);
  const gain = value => { const node = context.createGain(); node.gain.value = value; return node; };
  const bend = curve => { const node = context.createWaveShaper(); node.curve = curve; return node; };
  const filters = [];
  const filter = (type, pitch, q) => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.Q.value = q;
    filters.push([node, pitch]);
    return node;
  };
  // Two of the same after each other make halves that fit together again without a dip where they meet.
  const steep = (from, type, pitch) => from.connect(filter(type, pitch, -3.01)).connect(filter(type, pitch, -3.01));

  const input = gain(1), push = gain(1 / ROOM), rest = gain(1), together = gain(1 / ROOM), output = bend(songTop);
  const bass = steep(input, 'lowpass', 150).connect(push).connect(bend(bassTop));
  steep(bass, 'lowpass', 260).connect(together);                                    // takes the buzz off
  steep(input, 'highpass', 150).connect(filter('allpass', 260, Math.SQRT1_2))       // and this keeps the rest in step with it
    .connect(rest).connect(together);
  together.connect(output);
  return {
    input, output,
    /** `speed` is how fast the sound is already playing: slowed songs have their bass lower down. */
    set(level, speed = 1) {
      const up = Math.max(0, level) / MOST_BASS;
      push.gain.value = 10 ** ((level > 0 ? 34 * up : 1.5 * level) / 20) / ROOM;
      rest.gain.value = 10 ** ((-16 * up ** 1.4) / 20);
      for (const [node, pitch] of filters) node.frequency.value = pitch * speed;
    },
  };
}

/** Gives back a new sound {buffer, type, duration}. The one that goes in is not touched. */
export async function changeBass(blob, level) {
  try {
    const rate = await soundRate(blob);
    const known = (await tryPlaying(blob)).duration;
    if (known > LONGEST) throw new BassError('bass-long');
    const sound = await new OfflineAudioContext(2, 1, rate).decodeAudioData(await blob.arrayBuffer());
    if (sound.duration > LONGEST) throw new BassError('bass-long');
    for (const kind of await waysToSave(rate)) {
      try {
        return await inTime(save(sound, level, kind), 20 + sound.duration / 2);
      } catch (e) { console.warn(`Could not save as ${kind.type}`, e); }
    }
    throw new Error('no way to save it worked');
  } catch (e) {
    throw e instanceof BassError ? e : new BassError('bass', e);
  }
}

// A phone that gets stuck must not leave you waiting forever.
function inTime(work, seconds) {
  let timer;
  const limit = new Promise((_, no) => { timer = setTimeout(() => no(new Error('took too long')), seconds * 1000); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function soundRate(blob) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    return (await input.getPrimaryAudioTrack())?.sampleRate >= 48000 ? 48000 : 44100;
  } catch {
    return 44100;
  } finally {
    input.dispose();
  }
}

// Older iPhones cannot make the small kind of file. A .wav always works, but is about seven times as big.
async function waysToSave(rate) {
  const small = { codec: 'aac', bitrate: 192000 };
  const canSmall = await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: rate, bitrate: small.bitrate }).catch(() => false);
  return [
    canSmall && { Format: Mp4OutputFormat, type: 'audio/mp4', encoding: small },
    { Format: WavOutputFormat, type: 'audio/wav', encoding: { codec: 'pcm-s16' } },
  ].filter(Boolean);
}

async function save(sound, level, { Format, type, encoding }) {
  const output = new Output({ format: new Format(), target: new BufferTarget() });
  const source = new AudioBufferSource(encoding);
  output.addAudioTrack(source);
  await output.start();
  // Piece by piece, so the phone never has to hold the whole song twice.
  for (let at = 0; at < sound.length; at += PIECE) await source.add(await withBass(sound, level, at, Math.min(PIECE, sound.length - at)));
  await output.finalize();

  const buffer = output.target.buffer;
  const check = await tryPlaying(new Blob([buffer], { type }));
  if (!check.plays) throw new Error('it would not play');
  if (check.duration !== null && Math.abs(check.duration - sound.duration) > 1) throw new Error('it came out with the wrong length');
  return { buffer, type, duration: check.duration ?? sound.duration };
}

// Each piece starts a second early and that second is thrown away, so you cannot hear where the pieces meet.
async function withBass(sound, level, at, length) {
  const early = Math.min(at, RUN_UP);
  const context = new OfflineAudioContext(2, early + length, sound.sampleRate);
  const part = new AudioBuffer({ length: early + length, numberOfChannels: sound.numberOfChannels, sampleRate: sound.sampleRate });
  for (let c = 0; c < sound.numberOfChannels; c++) part.copyToChannel(sound.getChannelData(c).subarray(at - early, at + length), c);
  const player = context.createBufferSource(), steps = bassSteps(context);
  player.buffer = part;
  steps.set(level);
  player.connect(steps.input);
  steps.output.connect(context.destination);
  player.start();
  const done = await context.startRendering();
  if (!early) return done;
  const kept = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: sound.sampleRate });
  for (let c = 0; c < 2; c++) kept.copyToChannel(done.getChannelData(c).subarray(early), c);
  return kept;
}
