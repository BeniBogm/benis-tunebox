// Cuts a song down to the part you like, and draws its sound wave. Copies the sound, so quality stays the same.
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, FLAC, FlacOutputFormat, Input, MP3, Mp3OutputFormat,
  Mp4OutputFormat, Output, WAVE, WavOutputFormat,
} from '../vendor/mediabunny/mediabunny.min.mjs';
import { tryPlaying } from './extract.js';

export class TrimError extends Error {
  code = 'trim';
  constructor(cause) { super('This song could not be trimmed. It has not been changed.', { cause }); }
}

// Each kind of sound file is cut into the same kind. Anything else goes in an .m4a.
const KINDS = new Map([
  [MP3, [Mp3OutputFormat, 'audio/mpeg']], [WAVE, [WavOutputFormat, 'audio/wav']], [FLAC, [FlacOutputFormat, 'audio/flac']],
]);

export async function trimSound(blob, start, end) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    const [Format, type] = KINDS.get(await input.getFormat()) ?? [Mp4OutputFormat, 'audio/mp4'];
    const output = new Output({ format: new Format(), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input, output, tracks: 'primary', video: { discard: true }, trim: { start, end },
      copy: { mode: 'forced', shiftTolerance: Infinity },
    });
    if (!conversion.isValid || conversion.utilizedTracks.length === 0) throw new Error('cannot be copied');
    await conversion.execute();
    const buffer = output.target.buffer;
    const check = await tryPlaying(new Blob([buffer], { type }));
    if (!check.plays) throw new Error('the cut would not play');
    return { buffer, type, duration: check.duration ?? end - start };
  } catch (e) {
    throw new TrimError(e);
  } finally {
    input.dispose();
  }
}

/** Loudness from 0 to 1 at `count` points, or null if the song is too long or cannot be read. */
export async function soundWave(blob, duration, count) {
  if (duration > 20 * 60) return null;      // would take too much memory on a phone
  try {
    const context = new OfflineAudioContext(1, 1, 8000);
    const data = (await context.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
    const step = data.length / count;
    const wave = Array.from({ length: count }, (_, i) => {
      let top = 0;
      for (let j = Math.floor(i * step); j < (i + 1) * step && j < data.length; j += 2) top = Math.max(top, Math.abs(data[j]));
      return top;
    });
    const loudest = Math.max(...wave);
    return loudest > 0 ? wave.map(v => v / loudest) : wave;
  } catch {
    return null;
  }
}
