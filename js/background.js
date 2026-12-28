// The background you pick in Settings: a colour, or one of your own photos.
const KEY = 'benis-tunebox-background';
const LONGEST_SIDE = 1600;

export const COLOURS = [
  ['Charcoal', '#121418'], ['Black', '#000000'], ['Navy', '#101c33'], ['Plum', '#261730'],
  ['Forest', '#10261c'], ['Wine', '#30141c'], ['Sand', '#ebe4d6'], ['White', '#ffffff'],
];
export const DEFAULT = { kind: 'colour', colour: '#121418', darken: 55 };

export class PhotoError extends Error {
  code = 'bad-photo';
  constructor(cause) { super('This picture could not be opened. Try another one.', { cause }); }
}

export function readChoice() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    const good = ['colour', 'photo'].includes(saved?.kind) && /^#[0-9a-f]{6}$/i.test(saved.colour) && Number.isFinite(saved.darken);
    return good ? saved : { ...DEFAULT };
  } catch {
    return { ...DEFAULT };
  }
}
export function saveChoice(choice) {
  localStorage.setItem(KEY, JSON.stringify(choice));
}

// How bright a colour looks, from 0 (black) to 1 (white).
function brightness(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Which text is easier to read on this colour? Also says if it is an in-between colour that needs stronger text. */
export function textFor(hex) {
  const light = brightness(hex);
  return { tone: light > 0.179 ? 'light' : 'dark', between: light > 0.06 && light < 0.5 };
}

export function applyBackground(choice, photoUrl) {
  const root = document.documentElement;
  const backdrop = document.getElementById('backdrop');
  const photo = choice.kind === 'photo' && photoUrl;
  const colour = photo ? '#14161a' : choice.colour;
  const { tone, between } = textFor(colour);
  root.dataset.tone = tone;
  root.toggleAttribute('data-between', between);
  root.toggleAttribute('data-photo', !!photo);
  root.style.setProperty('--bg', colour);
  backdrop.style.backgroundImage = photo
    ? `linear-gradient(rgb(0 0 0 / ${choice.darken}%) 0 0), url("${photoUrl}")` : '';
  document.querySelector('meta[name="theme-color"]').content = colour;
}

/** Makes a copy that is small enough to keep the app quick. The photo in your library is not touched. */
export async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, LONGEST_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
    return { buffer: await blob.arrayBuffer(), type: 'image/jpeg' };
  } catch (e) {
    throw new PhotoError(e);
  } finally {
    URL.revokeObjectURL(url);
  }
}
