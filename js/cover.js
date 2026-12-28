// Turns a frame of the video into a square cover. No cover is never an error: it returns null.
const SIZE = 512;
const pause = ms => new Promise(r => setTimeout(r, ms));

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

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const side = Math.min(video.videoWidth, video.videoHeight);
  canvas.getContext('2d').drawImage(
    video,
    (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side,
    0, 0, SIZE, SIZE,
  );
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
  return blob && { buffer: await blob.arrayBuffer(), type: 'image/jpeg' };
}

function once(target, event) {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, resolve, { once: true });
    target.addEventListener('error', () => reject(new Error('The video would not load')), { once: true });
  });
}
