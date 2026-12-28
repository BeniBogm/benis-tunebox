// More or less bass. The change is put into the song itself, because an iPhone only keeps a plain sound file
// playing while it is locked. The editor plays through the same steps, so what you hear there is what you get.
import {
  AudioBufferSource, BlobSource, ALL_FORMATS, BufferTarget, Input, Mp4OutputFormat, Output, WavOutputFormat, canEncodeAudio,
} from '../vendor/mediabunny/mediabunny.min.mjs';
import { tryPlaying } from './extract.js';

export const MOST_BASS = 10;                // the slider goes from -10 to 10
const LONGEST = 15 * 60;                    // seconds; longer songs would take too much memory on a phone
// About 20 seconds and 1 second. The browser works in blocks of 128 samples, and only whole blocks fit together exactly.
const PIECE = 128 * 7000, RUN_UP = 128 * 350;

const MESSAGES = {
  bass: 'The bass of this song could not be changed. The song is still the same.',
  'bass-long': 'Bass works on songs up to 15 minutes. Make it shorter first.',
};
export class BassError extends Error {
  constructor(code, cause) { super(MESSAGES[code], { cause }); this.code = code; }
}

export const bassName = level => (level === 0 ? 'Normal bass' : level > 0 ? `More bass · +${level}` : `Less bass · −${-level}`);

/** Turns the low sounds up or down, and holds the loudest moments back so more bass does not crackle. */
export function bassSteps(context) {
  const room = context.createGain(), low = context.createBiquadFilter(), limit = context.createDynamicsCompressor();
  low.type = 'lowshelf';
  limit.knee.value = 0;
  limit.attack.value = 0.003;
  limit.release.value = 0.15;
  room.connect(low).connect(limit);
  return {
    input: room, output: limit,
    /** `speed` is how fast the sound is already playing: slowed songs have their bass lower down. */
    set(level, speed = 1) {
      const db = level * 1.5, up = Math.max(0, db);
      room.gain.value = 10 ** (-up / 2 / 20);
      low.gain.value = db;
      low.frequency.value = 150 * speed;
      limit.threshold.value = -Math.min(6, up);
      limit.ratio.value = up ? 20 : 1;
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
