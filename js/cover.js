// Square covers, from a frame of the video or from a photo you pick.
import { PhotoError } from './background.js';

const SIZE = 512;
const pause = ms => new Promise(r => setTimeout(r, ms));

/** No cover is never an error here: it returns null. */
export async function coverFrom(file) {
  if (file.type.startsWith('audio/')) return null;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    return await Promise.race([grabFrame(video, url), pause(5000).then(() => null)]);
  } catch {
    return null;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function grabFrame(video, url) {
  const loaded = once(video, 'loadeddata');
  video.src = url;
  video.play().catch(() => {});       // iPhone only loads picture data once a video starts; it is muted
  await loaded;
  video.pause();
  if (!video.videoWidth) return null;

  // Skip the first moment, which is often black.
  const seeked = once(video, 'seeked');
  video.currentTime = Math.min(1, (video.duration || 0) / 3);
  await seeked;
  await pause(60);

  return squareOf(video, video.videoWidth, video.videoHeight);
}

export async function coverFromPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const cover = await squareOf(img, img.naturalWidth, img.naturalHeight);
    if (!cover) throw new Error('could not be saved');
    return cover;
  } catch (e) {
    throw new PhotoError(e);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The middle of the picture. */
async function squareOf(picture, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const side = Math.min(width, height), pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';       // behind see-through pictures, which would turn black
  pen.fillRect(0, 0, SIZE, SIZE);
  pen.drawImage(picture, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
  return blob && { buffer: await blob.arrayBuffer(), type: 'image/jpeg' };
}

function once(target, event) {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, resolve, { once: true });
    target.addEventListener('error', () => reject(new Error('The video would not load')), { once: true });
  });
}
