import { ALL_FORMATS, BlobSource, Input } from '../vendor/mediabunny/mediabunny.min.mjs';
import { extractSong } from '../js/extract.js';
import { coverFrom, coverFromPhoto } from '../js/cover.js';
import { equal, near, ok, rejects, test } from './harness.js';
import { clipAudioCodec, makeClip, makeFakeVideo, makeWav } from './fixtures.js';

const open = song => new Input({ formats: ALL_FORMATS, source: new BlobSource(new Blob([song.buffer])) });

test('import: a video becomes a sound-only song', async () => {
  const clip = await makeClip({ seconds: 3 });
  const song = await extractSong(clip);
  equal(song.kept, 'sound', 'kept');
  equal(song.type, 'audio/mp4', 'type');
  near(song.duration, 3, 0.15, 'duration');
  ok(song.buffer.byteLength < clip.size, 'the song should be smaller than the video');
  const input = open(song);
  equal((await input.getVideoTracks()).length, 0, 'video tracks');
  const sounds = await input.getAudioTracks();
  equal(sounds.length, 1, 'sound tracks');
  equal(await sounds[0].getCodec(), await clipAudioCodec(), 'codec is unchanged');
});

test('import: a video with two sound tracks gives one song', async () => {
  const song = await extractSong(await makeClip({ seconds: 1, soundTracks: 2 }));
  equal((await open(song).getAudioTracks()).length, 1, 'sound tracks');
});

test('import: a video with no sound says so', async () => {
  await rejects(extractSong(await makeClip({ seconds: 1, soundTracks: 0 })), 'no-sound', 'silent video');
});

test('import: a file that is not a video says so', async () => {
  await rejects(extractSong(makeFakeVideo()), 'unreadable', 'text file');
});

test('import: a sound file is kept as it is', async () => {
  const wav = makeWav({ seconds: 1 });
  const song = await extractSong(wav);
  equal([song.kept, song.type, song.buffer.byteLength], ['original', 'audio/wav', wav.size], 'song');
  near(song.duration, 1, 0.05, 'duration');
});

test('cover: a video frame becomes a square picture', async () => {
  const cover = await coverFrom(await makeClip({ seconds: 2 }));
  equal(cover.type, 'image/jpeg', 'type');
  const picture = await createImageBitmap(new Blob([cover.buffer], { type: cover.type }));
  equal([picture.width, picture.height], [512, 512], 'size');
  const ctx = new OffscreenCanvas(512, 512).getContext('2d');
  ctx.drawImage(picture, 0, 0);
  const px = ctx.getImageData(0, 0, 512, 512).data;
  const colours = new Set();
  for (let i = 0; i < px.length; i += 4 * 997) colours.add(`${px[i] >> 4},${px[i + 1] >> 4},${px[i + 2] >> 4}`);
  ok(colours.size > 5, `the picture should not be blank (found ${colours.size} colours)`);
});

test('cover: a sound file has no cover', async () => {
  equal(await coverFrom(makeWav()), null, 'cover');
});

test('cover: the middle of a photo becomes a square cover, and other files say no', async () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 900, height: 300 }), pen = canvas.getContext('2d');
  pen.fillStyle = '#f00'; pen.fillRect(0, 0, 900, 300);
  pen.fillStyle = '#00f'; pen.fillRect(300, 0, 300, 300);
  const cover = await coverFromPhoto(await new Promise(r => canvas.toBlob(r, 'image/png')));
  const img = await createImageBitmap(new Blob([cover.buffer], { type: cover.type }));
  equal([cover.type, img.width, img.height], ['image/jpeg', 512, 512], 'kind and size');
  pen.drawImage(img, 0, 0);
  const [red, , blue] = pen.getImageData(4, 4, 1, 1).data;
  ok(blue > 200 && red < 60, `corner is red ${red}, blue ${blue}`);
  await rejects(coverFromPhoto(new Blob(['nope'])), 'bad-photo', 'text file');
});
