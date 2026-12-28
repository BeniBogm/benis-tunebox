// Test clips are made in the browser, so no real videos are needed or stored.
import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output,
  canEncodeAudio, getFirstEncodableVideoCodec,
} from '../vendor/mediabunny/mediabunny.min.mjs';

const RATE = 44100;

export async function clipAudioCodec() {
  return (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: RATE, bitrate: 128000 })) ? 'aac' : 'opus';
}

function beep(seconds, hz, [from, to] = [0, Infinity]) {
  const buffer = new AudioBuffer({ length: RATE * seconds, numberOfChannels: 2, sampleRate: RATE });
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) if (i / RATE >= from && i / RATE < to) data[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return buffer;
}

export async function makeClip({ seconds = 3, soundTracks = 1, name = 'clip.mp4', hz = 440, loud } = {}) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 360, height: 640 });
  const ctx = canvas.getContext('2d');
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });

  const video = new CanvasSource(canvas, {
    codec: await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width: 360, height: 640 }),
    bitrate: 1_000_000,
  });
  output.addVideoTrack(video, { frameRate: 10 });
  const codec = await clipAudioCodec();
  const sounds = Array.from({ length: soundTracks }, () => new AudioBufferSource({ codec, bitrate: 128000 }));
  sounds.forEach(s => output.addAudioTrack(s));

  await output.start();
  for (let i = 0; i < seconds * 10; i++) {
    const g = ctx.createLinearGradient(0, 0, 360, 640);
    g.addColorStop(0, `hsl(${(hz + i * 4) % 360} 80% 55%)`);
    g.addColorStop(1, `hsl(${(hz + 140) % 360} 80% 25%)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, 360, 640);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 90px sans-serif'; ctx.fillText(String(i), 120, 340);
    await video.add(i / 10, 0.1);
  }
  for (const [i, s] of sounds.entries()) await s.add(beep(seconds, hz * (i + 1), loud));
  await output.finalize();
  return new File([output.target.buffer], name, { type: 'video/mp4' });
}

export function makeWav({ seconds = 1, name = 'sound.wav', hz = 330 } = {}) {
  return wav(name, 22050, seconds, t => 0.18 * Math.sin(2 * Math.PI * hz * t));
}

/** `tones` is [[pitch, loudness], ...]. */
export const makeTones = ({ seconds, tones }) =>
  wav('tones.wav', 44100, seconds, t => tones.reduce((sum, [hz, loud]) => sum + loud * Math.sin(2 * Math.PI * hz * t), 0));

function wav(name, rate, seconds, at) {
  const n = rate * seconds, v = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, 32767 * at(i / rate), true);
  return new File([v.buffer], name, { type: 'audio/wav' });
}

export const makeFakeVideo = () =>
  new File(['this is just text, not a video at all. '.repeat(50)], 'notes.mp4', { type: 'video/mp4' });
