// A video or sound file goes in, a song comes out. The sound is copied, never re-encoded.
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output,
} from '../vendor/mediabunny/mediabunny.min.mjs';

const MESSAGES = {
  'no-sound': 'This video has no sound.',
  unreadable: 'This file is not a video or sound the app can read.',
  unplayable: 'Your phone cannot play the sound in this file.',
};

export class ImportError extends Error {
  constructor(code, cause) {
    super(MESSAGES[code], { cause });
    this.name = 'ImportError';
    this.code = code;
  }
}

export async function extractSong(file) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    if (!(await input.canRead())) throw new ImportError('unreadable');
    if (!(await input.getPrimaryAudioTrack())) throw new ImportError('no-sound');

    if (await input.getPrimaryVideoTrack()) {
      const buffer = await copySound(input);
      const type = 'audio/mp4';
      const check = buffer && await tryPlaying(new Blob([buffer], { type }));
      if (check?.plays) {
        return { buffer, type, duration: check.duration ?? await input.computeDuration(), kept: 'sound' };
      }
    }

    // Already a sound file, or the sound could not be split off: keep the file and play it as it is.
    const type = file.type || await input.getMimeType();
    const check = await tryPlaying(new Blob([file], { type }));
    if (!check.plays) throw new ImportError('unplayable');
    return {
      buffer: await file.arrayBuffer(), type,
      duration: check.duration ?? await input.computeDuration(), kept: 'original',
    };
  } catch (e) {
    throw e instanceof ImportError ? e : new ImportError('unreadable', e);
  } finally {
    input.dispose();
  }
}

async function copySound(input) {
  try {
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input, output,
      tracks: 'primary',              // newer iPhones record a second, spatial sound track
      video: { discard: true },
      // 'forced' means copy or give up. Nothing to stay in step with, so any small start offset is fine.
      copy: { mode: 'forced', shiftTolerance: Infinity },
    });
    if (!conversion.isValid || conversion.utilizedTracks.length === 0) return null;
    await conversion.execute();
    return output.target.buffer;
  } catch {
    return null;
  }
}

// Asks the phone itself. If it says nothing within 4 s, assume it is fine and measure the length another way.
export function tryPlaying(blob) {
  const url = URL.createObjectURL(blob);
  const audio = new Audio();
  audio.preload = 'metadata';
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve({ plays: true, duration: null }), 4000);
    const answer = result => { clearTimeout(timer); resolve(result); };
    audio.onloadedmetadata = () =>
      answer({ plays: true, duration: Number.isFinite(audio.duration) ? audio.duration : null });
    audio.onerror = () => answer({ plays: false, duration: null });
    audio.src = url;
  }).finally(() => {
    audio.onerror = audio.onloadedmetadata = null;
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  });
}
