import { BASS_WAY, changeBass } from './bass.js';
import { COLOURS, applyBackground, preparePhoto, readChoice, saveChoice } from './background.js';
import { coverFrom, coverFromPhoto } from './cover.js';
import { openStore } from './db.js';
import { openEditor } from './editor.js';
import { extractSong } from './extract.js';
import { Player } from './player.js';
import { Shared } from './shared.js';
import { doingLine, invitedWith, joinScreen, sharedMenu } from './shared-screen.js';
import { statsScreen } from './stats-screen.js';
import { Tally, addUp, byPlays } from './stats.js';
import { trimSound } from './trim.js';
import { askText, askYes, chooseFrom, count, el, icon, makeSortable, openSheet, setIcon, time, toast } from './ui.js';
import { updateByItself } from './update.js';

const $ = id => document.getElementById(id);
const view = $('view');

const state = {
  songs: [], playlists: [],
  listens: [],        // listening history: {day, songId, seconds, plays}
  stats: { period: 'week', by: 'time' },
  tab: 'songs',
  listId: null,       // the playlist that is open, if any
  ordering: false,    // is the open playlist being put in order?
  query: '',
  source: null,       // what is playing: 'songs' or a playlist id
};
let store, player, shared, picking = false, invited = null;
// Asked once at the start: an update can arrive while the app is open, but it only runs from the next time.
const runningVersion = Promise.resolve(globalThis.caches?.keys())
  .then(names => names?.find(n => n.startsWith('benis-tunebox-'))?.slice('benis-tunebox-'.length), () => null);

const songById = id => state.songs.find(s => s.id === id);
const listById = id => autoLists().find(p => p.id === id) ?? state.playlists.find(p => p.id === id);
const playTime = song => song.duration / (song.speed ?? 1);
const songsIn = list => list.songIds.map(songById).filter(Boolean);
const ownSongs = () => state.songs.filter(s => !s.shared);      // the others live in the shared playlist
const idsOf = source => source === 'songs' ? ownSongs().map(s => s.id) : listById(source)?.songIds;
const homeOf = song => (song?.shared ? SHARED : 'songs');

// Playlists that fill themselves.
const MOST_PLAYED = 'auto:most', SHARED = 'auto:shared';
function autoLists() {
  const played = addUp(state.listens).songs.filter(s => s.plays && songById(s.id)).sort(byPlays).slice(0, 25);
  return [
    { id: 'auto:favourites', auto: 'heartFull', name: 'Favourites', songIds: state.songs.filter(s => s.favourite).map(s => s.id) },
    { id: MOST_PLAYED, auto: 'stats', name: 'Most played', songIds: played.map(s => s.id) },
    shared.exists && { id: SHARED, auto: 'people', name: 'Shared', songIds: shared.songs.map(s => `shared-${s.id}`).filter(songById) },
  ].filter(Boolean);
}

// Runs something the user asked for, and says so in plain words if it fails.
const attempt = fn => async (...args) => {
  try { return await fn(...args); } catch (e) {
    console.error(e);
    toast(e.code ? e.message : 'Something went wrong. Try again.');
  }
};

// ---------- covers ----------
const coverUrls = new Map();
function coverUrl(id) {
  if (!songById(id)?.hasCover) return Promise.resolve(null);
  if (!coverUrls.has(id)) {
    const entry = { url: null };
    entry.promise = store.getCover(id).then(
      blob => (entry.url = blob && URL.createObjectURL(blob)),
      () => { coverUrls.delete(id); return null; });
    coverUrls.set(id, entry);
  }
  return coverUrls.get(id).promise;
}
const whenSeen = new IntersectionObserver(entries => entries.forEach(e => {
  if (!e.isIntersecting) return;
  whenSeen.unobserve(e.target);
  fillTile(e.target, e.target.dataset.cover);
}), { rootMargin: '300px' });

/** Where the lock screen can find the cover. The first address is answered by sw.js. */
function coverAddresses(song) {
  if (!song?.hasCover) return [];
  const own = navigator.serviceWorker?.controller && new URL(`cover/${song.id}?v=${song.coverNumber ?? 0}`, location.href).href;
  return [own, coverUrls.get(song.id)?.url].filter(Boolean);
}
function forgetCover(id) {
  const url = coverUrls.get(id)?.url;
  coverUrls.delete(id);
  if (url) URL.revokeObjectURL(url);
}

async function fillTile(tile, id) {
  const url = await coverUrl(id);
  if (url) tile.append(el('img', { src: url, alt: '' }));
}
function tile(id, extra = '') {
  const hue = [...(id ?? 'x')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const node = el('div', { class: `tile ${extra}`, style: `--hue:${hue}`, 'data-cover': id }, icon('note'));
  if (id) whenSeen.observe(node);
  return node;
}
const addedBy = song => {
  const known = song.shared && shared.songs.find(s => s.id === song.shared);
  return known && `from ${known.by === shared.me?.id ? 'you' : known.byName}`;
};
const nameLines = song => {
  const about = [song.artist, addedBy(song)].filter(Boolean).join(' · ');
  return el('span', { class: 'row-text' }, el('span', { class: 'row-name' }, song.name), about && el('span', { class: 'small soft cut' }, about));
};
function listTile(list, extra = '') {
  if (list.auto) return el('div', { class: `tile auto ${extra}` }, icon(list.auto));
  const ids = songsIn(list).map(s => s.id);
  if (ids.length < 4) return tile(ids[0] ?? list.id, extra);
  return el('div', { class: `tile four ${extra}` }, ids.slice(0, 4).map(id => tile(id)));
}

// ---------- data ----------
async function refresh() {
  await tally.flush();
  [state.songs, state.playlists, state.listens] = await Promise.all([store.listSongs(), store.listPlaylists(), store.listListening()]);
  if (state.listId && !listById(state.listId)) { state.listId = null; state.ordering = false; }
  render();
  followSource();
}
function followSource() {
  if (state.source === MOST_PLAYED) return;      // its order changes as you listen, which would mix up what comes next
  const ids = state.source && idsOf(state.source);
  if (ids) player.listChanged(ids);
}
function play(source, startId) {
  state.source = source;
  player.playFrom(idsOf(source), startId);
}

// ---------- screens ----------
const TITLES = { songs: 'Songs', playlists: 'Playlists', stats: 'Stats', settings: 'Settings' };
const SEARCH_FROM = 9;      // fewer songs than this fit on one screen, so a search box would only be in the way

function go(tab) {
  tally.flush();
  state.tab = tab;
  state.listId = null;
  state.ordering = false;
  render();
}

function render() {
  const list = state.listId && listById(state.listId);
  const screen = list ? list.id : state.tab;
  const keepScroll = view.dataset.screen === screen ? view.scrollTop : 0;
  view.dataset.screen = screen;

  $('back').hidden = !list || state.ordering;
  $('title').textContent = list ? list.name : TITLES[state.tab];
  $('actions').replaceChildren(...headerActions(list));
  for (const tab of Object.keys(TITLES)) {
    if (state.tab === tab) $('tab-' + tab).setAttribute('aria-current', 'page');
    else $('tab-' + tab).removeAttribute('aria-current');
  }
  const content = list ? playlistScreen(list) : { songs: songsScreen, playlists: playlistsScreen, stats: showStats, settings: settingsScreen }[state.tab]();
  view.replaceChildren(...content.filter(Boolean));
  view.scrollTop = keepScroll;
  showPlaying();
}

function headerActions(list) {
  const button = (name, label, onclick) => el('button', { class: 'icon strong', 'aria-label': label, onclick }, icon(name));
  if (list && state.ordering) return [el('button', { class: 'text-button', onclick: () => { state.ordering = false; render(); } }, 'Done')];
  if (list?.id === SHARED && shared.joined) return [button('dots', 'More for the shared playlist', openSharedMenu)];
  if (list?.auto) return [];
  if (list) return [button('dots', `More for ${list.name}`, () => listMenu(list))];
  if (state.tab === 'songs' && ownSongs().length) return [button('plus', 'Import videos', () => $('picker').click())];
  if (state.tab === 'playlists' && (state.playlists.length || state.songs.length)) return [button('plus', 'New playlist', newPlaylist)];
  return [];
}

function songsScreen() {
  const songs = ownSongs();
  if (!songs.length) {
    return [installCard(), empty('No songs yet', 'Save a video to your phone, then import it here.', 'Import videos', () => $('picker').click())];
  }
  const rows = el('ul', { class: 'rows' });
  const none = el('p', { class: 'soft center' });
  const fill = () => {
    const words = state.query.trim().toLowerCase();
    const found = songs.filter(s => `${s.name}\n${s.artist ?? ''}`.toLowerCase().includes(words));
    rows.replaceChildren(...found.map(s => songRow(s, 'songs')));
    none.textContent = found.length ? '' : `Nothing found for “${state.query.trim()}”.`;
    showPlaying();
  };
  if (songs.length < SEARCH_FROM) state.query = '';
  fill();
  if (songs.length < SEARCH_FROM) return [installCard(), rows];
  const input = el('input', { class: 'field', type: 'search', placeholder: 'Search', 'aria-label': 'Search songs', autocomplete: 'off', enterkeyhint: 'search' });
  input.value = state.query;
  input.addEventListener('input', () => { state.query = input.value; fill(); });
  return [installCard(), el('label', { class: 'search' }, icon('search'), input), rows, none];
}

function playlistsScreen() {
  if (!state.playlists.length && !state.songs.length && !shared.exists) return [empty('No playlists yet', 'Group your songs any way you like.', 'New playlist', newPlaylist)];
  return [el('ul', { class: 'grid' }, [...autoLists(), ...state.playlists].map(list => el('li', {},
    el('button', { class: 'album', onclick: () => { state.listId = list.id; render(); if (list.id === SHARED) shared.sync(); } },
      listTile(list, 'fill'),
      el('span', { class: 'row-name' }, list.name),
      el('span', { class: 'small soft' }, list.id === SHARED && !shared.joined ? 'With your friends' : count(songsIn(list).length, 'song'))))))];
}

function playlistScreen(list) {
  const isShared = list.id === SHARED;
  if (isShared && !shared.joined) return joinScreen({ shared, code: invited, onStep: () => { if (shared.joined) invited = null; render(); } });
  const songs = songsIn(list);
  const doing = isShared && el('p', { class: 'small soft center doing', id: 'doing', role: 'status' }, doingLine(shared));
  if (isShared && !songs.length) {
    if (shared.songs.length) return [doing, el('div', { class: 'empty' }, icon('people'), el('h2', {}, 'Your friends’ songs are on their way'))];
    return [doing, empty('Nothing in here yet', 'Add a song, and everyone in the group gets it.', 'Add songs', pickSongsToShare)];
  }
  if (!songs.length && list.auto) {
    return [el('div', { class: 'empty' }, icon(list.auto === 'stats' ? 'stats' : 'heart'), el('h2', {}, 'Nothing in here yet'),
      el('p', { class: 'soft' }, list.id === MOST_PLAYED ? 'The songs you play the most show up here by themselves.' : 'Tap the heart on a song you like and it shows up here.'))];
  }
  if (!songs.length) return [empty('Nothing in here yet', 'Pick some of your songs.', 'Add songs', () => pickSongs(list))];
  const rows = el('ul', { class: 'rows' }, songs.map(s => (state.ordering ? orderRow(s) : songRow(s, list.id))));
  if (state.ordering) {
    makeSortable(rows, view, attempt(async ids => {
      list.songIds = ids;
      followSource();
      await store.setPlaylistSongs(list.id, ids);
    }));
    return [el('p', { class: 'soft hint' }, 'Drag the songs into the order you want.'), rows];
  }
  const total = songs.reduce((t, s) => t + playTime(s), 0);
  const start = shuffle => {
    player.setShuffle(shuffle);
    play(list.id, list.songIds[shuffle ? Math.floor(Math.random() * list.songIds.length) : 0]);
  };
  return [
    doing,
    el('div', { class: 'list-head' },
      listTile(list, 'huge'),
      el('p', { class: 'small soft' }, `${count(songs.length, 'song')} · ${time(total)}`),
      el('div', { class: 'pair' },
        el('button', { class: 'button accent', onclick: () => start(false) }, icon('play'), 'Play'),
        el('button', { class: 'button', onclick: () => start(true) }, icon('shuffle'), 'Shuffle'))),
    rows,
    (!list.auto || isShared) && el('button', { class: 'text-button wide', onclick: () => (isShared ? pickSongsToShare() : pickSongs(list)) }, icon('plus'), 'Add songs'),
  ];
}

function songRow(song, source) {
  return el('li', { class: 'row', 'data-id': song.id },
    el('button', { class: 'row-main', onclick: () => play(source, song.id) },
      tile(song.id), nameLines(song),
      el('span', { class: 'playing-mark' }, icon('bars')), el('span', { class: 'small soft' }, time(playTime(song)))),
    el('button', { class: 'icon', 'aria-label': `More for ${song.name}`, onclick: () => songMenu(song, source) }, icon('dots')));
}

function orderRow(song) {
  return el('li', { class: 'row', 'data-id': song.id },
    el('div', { class: 'row-main' }, tile(song.id), nameLines(song)),
    el('button', { class: 'icon grip', 'aria-label': `Move ${song.name}. Use the up and down arrow keys.` }, icon('grip')));
}

function empty(title, text, action, onclick) {
  return el('div', { class: 'empty' }, el('h2', {}, title), el('p', { class: 'soft' }, text),
    el('button', { class: 'button accent', onclick }, action));
}

// Songs saved in a Safari tab do not show up in the Home Screen app, so say this before anything is imported.
function installCard() {
  if (!('standalone' in navigator) || navigator.standalone) return null;
  return el('div', { class: 'card' }, el('h2', {}, 'Put this on your Home Screen first'),
    el('p', {}, 'Tap Share, then “Add to Home Screen”, and open it from there. Songs you import in Safari will not be in the Home Screen app.'));
}

// ---------- stats ----------
const showStats = () => statsScreen({
  listens: state.listens, songById, tile, choice: state.stats,
  onChoice: changes => { Object.assign(state.stats, changes); render(); },
  onPlay: id => play(homeOf(songById(id)), id),
});

// ---------- settings ----------
const background = { choice: readChoice(), photoUrl: null };
applyBackground(background.choice, null);      // before anything else shows, so the colour does not flash

function setBackground(changes, { redraw = true } = {}) {
  Object.assign(background.choice, changes);
  applyBackground(background.choice, background.photoUrl);
  saveChoice(background.choice);
  if (redraw) render();
}

function settingsScreen() {
  const { choice, photoUrl } = background;
  const isPhoto = choice.kind === 'photo' && !!photoUrl;
  const isListed = COLOURS.some(([, value]) => value === choice.colour);
  const swatch = (label, on, style, onclick) => el('button', { class: 'swatch', role: 'radio', 'aria-checked': String(on), 'aria-label': label, style, onclick });

  const own = el('input', { type: 'color', value: choice.colour, 'aria-label': 'Pick your own colour' });
  own.addEventListener('input', () => setBackground({ kind: 'colour', colour: own.value }, { redraw: false }));
  own.addEventListener('change', () => render());

  const darken = el('input', { class: 'bar', type: 'range', min: 30, max: 90, step: 1, 'aria-label': 'How dark the photo is' });
  const showDarken = () => darken.style.setProperty('--part', `${(darken.value - 30) / 0.6}%`);
  darken.value = choice.darken;
  showDarken();
  darken.addEventListener('input', () => { showDarken(); setBackground({ darken: Number(darken.value) }, { redraw: false }); });

  const version = el('span', { class: 'soft' }, '…');
  runningVersion.then(name => { version.textContent = name ?? 'Not known'; });

  const space = el('span', { class: 'soft' }, '…');
  navigator.storage?.estimate?.().then(({ usage }) => { space.textContent = size(usage); }, () => { space.textContent = 'Not known'; });

  return [
    el('section', { class: 'group' },
      el('h2', {}, 'Background'),
      el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Background' },
        COLOURS.map(([name, value]) => swatch(name, !isPhoto && choice.colour === value, `background:${value}`, () => setBackground({ kind: 'colour', colour: value }))),
        el('label', { class: 'swatch rainbow', 'data-on': !isPhoto && !isListed }, own),
        photoUrl && swatch('Your photo', isPhoto, `background-image:url("${photoUrl}")`, () => setBackground({ kind: 'photo' }))),
      el('button', { class: 'line', onclick: () => $('photo-picker').click() }, icon('image'), el('span', {}, photoUrl ? 'Choose another photo' : 'Use a photo')),
      isPhoto && el('label', { class: 'line' }, el('span', {}, 'Darken'), darken)),
    el('section', { class: 'group' },
      el('h2', {}, 'On this phone'),
      el('div', { class: 'line' }, el('span', {}, 'Songs'), el('span', { class: 'soft' }, String(ownSongs().length))),
      el('div', { class: 'line' }, el('span', {}, 'Playlists'), el('span', { class: 'soft' }, String(state.playlists.length))),
      el('div', { class: 'line' }, el('span', {}, 'Space used'), space),
      el('div', { class: 'line' }, el('span', {}, 'App version'), version)),
  ];
}

const size = bytes => {
  if (!Number.isFinite(bytes)) return 'Not known';
  const mb = bytes / 1e6;
  return mb < 1 ? 'Under 1 MB' : mb < 1000 ? `${Math.round(mb)} MB` : `${(mb / 1000).toFixed(1)} GB`;
};

const usePhoto = attempt(async file => {
  const photo = await preparePhoto(file);
  await store.savePhoto(photo);
  if (background.photoUrl) URL.revokeObjectURL(background.photoUrl);
  background.photoUrl = URL.createObjectURL(new Blob([photo.buffer], { type: photo.type }));
  setBackground({ kind: 'photo' });
});

// ---------- menus ----------
const songMenu = attempt(async (song, source) => {
  const theirs = !!song.shared, sharedAs = shared.has(song.sharedAs) && song.sharedAs;
  const inList = source !== 'songs' && !listById(source)?.auto && listById(source);
  const isNext = player.state.chosen.includes(song.id);
  const choice = await chooseFrom(song.name, [
    { icon: isNext ? 'minus' : 'playNext', label: isNext ? 'Don’t play next' : 'Play next', value: 'next' },
    !theirs && { icon: 'scissors', label: 'Edit: trim, speed and bass', value: 'edit' },
    { icon: song.favourite ? 'heartFull' : 'heart', label: song.favourite ? 'Remove from favourites' : 'Add to favourites', value: 'favourite' },
    theirs && { icon: 'copy', label: 'Copy to my songs', value: 'copy' },
    !theirs && { icon: 'list', label: 'Add to playlist', value: 'add' },
    !theirs && shared.joined && { icon: 'people', label: sharedAs ? 'Remove from Shared' : 'Add to Shared', value: sharedAs ? 'unshare' : 'share' },
    !theirs && { icon: 'pencil', label: 'Name, artist and cover', value: 'details' },
    inList && { icon: 'minus', label: `Remove from ${inList.name}`, value: 'remove' },
    !theirs && { icon: 'trash', label: 'Delete song', value: 'delete', danger: true },
    theirs && shared.mayRemove(song.shared) && { icon: 'trash', label: 'Remove for everyone', value: 'unshare', danger: true },
  ]);
  if (choice === 'next') playNext(song, isNext);
  if (choice === 'edit') await editSong(song);
  if (choice === 'favourite') await toggleFavourite(song);
  if (choice === 'add') await addToPlaylist(song);
  if (choice === 'copy') await copyToMine(song);
  if (choice === 'share') shareSongs([song]);
  if (choice === 'unshare' && await askYes({ title: `Remove “${song.name}” from Shared?`, text: 'It goes away for everyone in the group.', action: 'Remove' })) {
    await shared.remove(song.shared ?? sharedAs);
    toast('Removed from Shared');
  }
  if (choice === 'details') await editDetails(song);
  if (choice === 'remove') {
    await store.setPlaylistSongs(inList.id, inList.songIds.filter(id => id !== song.id));
    await refresh();
  }
  if (choice === 'delete' && await askYes({ title: `Delete “${song.name}”?`, text: 'It goes from your songs and every playlist. You cannot undo this.', action: 'Delete' })) {
    await store.deleteSong(song.id);
    player.songDeleted(song.id);
    await refresh();
    forgetCover(song.id);
  }
});

function playNext(song, isNext) {
  if (isNext) return player.dontPlayNext(song.id);
  if (!player.state.id) return play(homeOf(song), song.id);
  const before = player.state.chosen.at(-1);
  player.playNext(song.id);
  if (!player.state.chosen.includes(song.id)) return;      // nothing was playing, so it started right away
  toast(before ? `Plays after ${songById(before).name}` : 'Plays next');
}

/** A cover you can tap to pick another picture. */
function coverPicker(picture) {
  let own = null;
  const input = el('input', { type: 'file', accept: 'image/*', class: 'unseen', tabindex: -1, 'aria-hidden': 'true' });
  const show = cover => {
    const url = URL.createObjectURL(new Blob([cover.buffer], { type: cover.type }));
    picture.querySelector('img')?.remove();
    picture.append(el('img', { src: url, alt: '', onload: () => URL.revokeObjectURL(url) }));
  };
  input.addEventListener('change', attempt(async () => {
    const [file] = input.files;
    input.value = '';
    if (!file) return;
    own = await coverFromPhoto(file);
    show(own);
  }));
  const button = el('button', { type: 'button', class: 'cover-pick', 'aria-label': 'Choose a cover', onclick: () => input.click() },
    picture, el('span', { class: 'cover-mark' }, icon('image')));
  return { node: el('div', { class: 'cover-area' }, button, input), get own() { return own; }, suggest: cover => { if (!own) show(cover); } };
}
const textField = (label, value = '') => {
  const input = el('input', { class: 'field', type: 'text', maxlength: 120, placeholder: label, 'aria-label': label, autocomplete: 'off', enterkeyhint: 'done' });
  input.value = value;
  return input;
};

const editDetails = attempt(async song => {
  const cover = coverPicker(tile(song.id, 'huge'));
  const name = textField('Song name', song.name), artist = textField('Artist', song.artist);
  const problem = el('p', { role: 'alert', class: 'danger-text', hidden: true });
  const save = el('button', { class: 'button accent', type: 'submit' }, 'Save');
  name.addEventListener('input', () => { save.disabled = !name.value.trim(); });
  const form = el('form', {
    class: 'stack', onsubmit: async e => {
      e.preventDefault();
      if (save.disabled || !name.value.trim()) return;
      save.disabled = true;
      try {
        await store.setDetails(song.id, { name: name.value, artist: artist.value, cover: cover.own });
        sheet.close(true);
      } catch (error) {
        problem.textContent = error.message;
        problem.hidden = false;
        save.disabled = false;
      }
    },
  }, el('h2', {}, 'Name, artist and cover'), cover.node, name, artist, problem,
  el('div', { class: 'pair' }, el('button', { class: 'button', type: 'button', onclick: () => sheet.close(false) }, 'Cancel'), save));
  const sheet = openSheet('Name, artist and cover', form, { dismissable: false });
  if (!await sheet.closed) return;
  if (cover.own) forgetCover(song.id);
  await refresh();
  await coverUrl(song.id);
  player.songEdited(song.id, { newSound: false });      // so the lock screen shows it too
  toast('Saved');
});

const toggleFavourite = attempt(async song => {
  await store.setFavourite(song.id, !song.favourite);
  await refresh();
});

const editSong = attempt(async song => {
  const sound = await store.getFullAudio(song.id);
  const total = song.fullDuration ?? song.duration;
  const old = { start: song.trim?.start ?? 0, end: song.trim?.end ?? total, speed: song.speed ?? 1, bass: song.bass ?? 0 };
  const saved = await openEditor({
    name: song.name, sound, total, ...old,
    onPreview: () => player.pause(),
    onSave: async now => {
      const whole = now.start < 0.05 && now.end > total - 0.05;
      const newSound = Math.abs(now.start - old.start) > 0.01 || Math.abs(now.end - old.end) > 0.01 || now.bass !== old.bass
        || (now.bass !== 0 && song.bassWay !== BASS_WAY);
      if (newSound) {
        let made = whole ? null : await trimSound(sound, now.start, now.end);
        if (now.bass) made = await changeBass(made ? new Blob([made.buffer], { type: made.type }) : sound, now.bass);
        await store.saveSound(song.id, made, { trim: !whole && { start: now.start, end: now.end }, bass: now.bass, bassWay: BASS_WAY });
      }
      if (now.speed !== old.speed) await store.setSpeed(song.id, now.speed);
      await refresh();
      player.songEdited(song.id, { newSound });
    },
  });
  if (saved) toast('Saved');
});

// ---------- the shared playlist ----------
const openSharedMenu = attempt(() => sharedMenu({ shared, onAdd: pickSongsToShare }));

const pickSongsToShare = attempt(async () => {
  const mine = ownSongs().filter(s => !shared.has(s.sharedAs));
  if (!mine.length) return toast(ownSongs().length ? 'All your songs are in here already.' : 'Import a song first.');
  const picked = await pickFrom(mine, new Set(), 'Share');
  if (picked?.size) shareSongs(mine.filter(s => picked.has(s.id)));
});

let sending = Promise.resolve();      // one after another, also if you share more while the first ones are on their way
function shareSongs(songs) {
  sending = sending.then(attempt(async () => {
    for (const [i, song] of songs.entries()) await shared.share(song, songs.length - i);
    toast(songs.length === 1 ? `“${songs[0].name}” is in Shared now` : `${songs.length} songs are in Shared now`);
  }));
}

async function copyToMine(song) {
  const [sound, cover] = await Promise.all([store.getAudio(song.id), store.getCover(song.id)]);
  const parts = async blob => blob && { buffer: await blob.arrayBuffer(), type: blob.type };
  await store.addSong({ name: song.name, artist: song.artist, duration: song.duration, speed: song.speed, audio: await parts(sound), cover: await parts(cover) });
  await refresh();
  toast('Copied to your songs');
}

/** Shows what came in or went out, without disturbing what you are doing on another screen. */
async function sharedChanged() {
  [state.songs, state.playlists] = await Promise.all([store.listSongs(), store.listPlaylists()]);
  if (state.tab === 'playlists' && !state.ordering) render(); else showPlaying();
  followSource();
}

/** Opened with an invite link. */
function useInvite() {
  const code = invitedWith();
  if (!code || !shared.exists) return;
  if (!('standalone' in navigator)) history.replaceState(null, '', location.pathname);      // on an iPhone it may still be needed for the Home Screen
  if (shared.joined) return toast('You are in the group already.');
  invited = code;
  state.tab = 'playlists';
  state.listId = SHARED;
}

const listMenu = attempt(async list => {
  const choice = await chooseFrom(list.name, [
    { icon: 'plus', label: 'Add songs', value: 'add' },
    list.songIds.length > 1 && { icon: 'grip', label: 'Change order', value: 'order' },
    { icon: 'pencil', label: 'Rename', value: 'rename' },
    { icon: 'trash', label: 'Delete playlist', value: 'delete', danger: true },
  ]);
  if (choice === 'add') await pickSongs(list);
  if (choice === 'order') { state.ordering = true; render(); }
  if (choice === 'rename') {
    const name = await askText({ title: 'Rename playlist', value: list.name, placeholder: 'Playlist name', action: 'Save' });
    if (name) { await store.renamePlaylist(list.id, name); await refresh(); }
  }
  if (choice === 'delete' && await askYes({ title: `Delete “${list.name}”?`, text: 'Your songs stay in Songs.', action: 'Delete' })) {
    await store.deletePlaylist(list.id);
    await refresh();
  }
});

const addToPlaylist = attempt(async song => {
  const choice = await chooseFrom('Add to playlist', [
    { icon: 'plus', label: 'New playlist', value: 'new' },
    ...state.playlists.map(p => ({ icon: p.songIds.includes(song.id) ? 'check' : 'list', label: p.name, value: p.id })),
  ]);
  if (!choice) return;
  let list = listById(choice);
  if (choice === 'new') {
    const name = await askText({ title: 'New playlist', placeholder: 'Playlist name', action: 'Create' });
    if (!name) return;
    list = await store.createPlaylist(name);
  }
  await store.addToPlaylist(list.id, song.id);
  await refresh();
  toast(`Added to ${list.name}`);
});

const newPlaylist = attempt(async () => {
  const name = await askText({ title: 'New playlist', placeholder: 'Playlist name', action: 'Create' });
  if (!name) return;
  const list = await store.createPlaylist(name);
  state.listId = list.id;
  await refresh();
});

const pickSongs = attempt(async list => {
  if (!ownSongs().length) return toast('Import a song first.');
  const picked = await pickFrom(ownSongs(), new Set(list.songIds), 'Done');
  if (!picked) return;
  const kept = list.songIds.filter(id => picked.has(id));
  await store.setPlaylistSongs(list.id, [...kept, ...[...picked].filter(id => !kept.includes(id))]);
  await refresh();
});

/** Lets you tick songs. Gives back the ticked ones, or null if you closed it. */
async function pickFrom(songs, picked, action) {
  const sheet = openSheet('Add songs', el('div', { class: 'stack tall' },
    el('h2', {}, 'Add songs'),
    el('ul', { class: 'rows scroll' }, songs.map(s => {
      const row = el('button', {
        class: 'row-main', role: 'checkbox', 'aria-checked': String(picked.has(s.id)),
        onclick: () => {
          if (picked.has(s.id)) picked.delete(s.id); else picked.add(s.id);
          row.setAttribute('aria-checked', String(picked.has(s.id)));
        },
      }, tile(s.id), nameLines(s), el('span', { class: 'tick' }, icon('check')));
      return el('li', { class: 'row' }, row);
    })),
    el('button', { class: 'button accent', onclick: () => sheet.close(true) }, action)));
  return await sheet.closed ? picked : null;
}

// ---------- importing ----------
const importFiles = attempt(async files => {
  let saved = 0;
  for (const [i, file] of files.entries()) if (await nameSheet(file, i + 1, files.length)) saved++;
  if (!saved) return;
  navigator.storage?.persist?.();
  state.query = '';
  go('songs');
  await refresh();
  toast(`${count(saved, 'song')} added`);
});

function nameSheet(file, number, total) {
  const songReady = extractSong(file);
  const coverReady = coverFrom(file);
  const cover = coverPicker(tile(null, 'huge'));
  const title = el('h2', {}, total > 1 ? `Name this song (${number} of ${total})` : 'Name this song');
  const input = textField('Song name'), artist = textField('Artist, if you want');
  const status = el('p', { class: 'soft', role: 'status' }, 'Taking out the sound…');
  const skip = el('button', { class: 'button', type: 'button', onclick: () => sheet.close(false) }, 'Skip');
  const save = el('button', { class: 'button accent', type: 'submit', disabled: true }, 'Save');
  input.addEventListener('input', () => { save.disabled = !input.value.trim(); });

  coverReady.then(found => { if (found) cover.suggest(found); });
  songReady.then(
    song => { status.textContent = `Sound ready · ${time(song.duration)}`; },
    error => {
      title.textContent = total > 1 ? `Could not import this one (${number} of ${total})` : 'Could not import this';
      status.textContent = `${file.name}: ${error.message}`;
      input.remove(); artist.remove(); save.remove(); cover.node.remove();
      skip.textContent = 'OK';
      skip.classList.add('accent');
    });

  const form = el('form', {
    class: 'stack', onsubmit: async e => {
      e.preventDefault();
      if (!input.value.trim() || save.disabled) return;
      save.disabled = skip.disabled = true;
      save.textContent = 'Saving…';
      try {
        const song = await songReady;
        await store.addSong({ name: input.value, artist: artist.value, duration: song.duration, audio: song, cover: cover.own ?? await coverReady });
        sheet.close(true);
      } catch (error) {
        if (save.isConnected) status.textContent = error.message;
        save.disabled = skip.disabled = false;
        save.textContent = 'Save';
      }
    },
  }, cover.node, title, input, artist, status, el('div', { class: 'pair' }, skip, save));
  const sheet = openSheet('Name this song', form, { dismissable: false });
  input.focus();
  return sheet.closed;
}

// ---------- player ----------
const full = buildFullPlayer();
let scrubbing = false;

function buildFullPlayer() {
  const p = {
    close: el('button', { class: 'icon', 'aria-label': 'Close player', onclick: () => p.dialog.close() }, icon('down')),
    menu: el('button', { class: 'icon', 'aria-label': 'More for this song', onclick: () => { const s = songById(player.state.id); if (s) songMenu(s, 'songs'); } }, icon('dots')),
    cover: el('div', { class: 'full-cover' }),
    name: el('h2', { class: 'full-name' }),
    artist: el('p', { class: 'soft cut' }),
    chosen: el('p', { class: 'small soft center cut' }),
    edit: el('button', { class: 'icon', 'aria-label': 'Edit: trim, speed and bass', onclick: () => { const s = songById(player.state.id); if (s) editSong(s); } }, icon('scissors')),
    heart: el('button', { class: 'icon', onclick: () => { const s = songById(player.state.id); if (s) toggleFavourite(s); } }),
    speed: el('span', {}),
    bar: el('input', { class: 'bar', type: 'range', min: 0, max: 1, step: 'any', value: 0, 'aria-label': 'Position in song' }),
    now: el('span', {}, '0:00'), left: el('span', {}, '0:00'),
    shuffle: el('button', { class: 'icon', onclick: () => player.setShuffle(!player.state.shuffle) }),
    previous: el('button', { class: 'icon', onclick: () => player.previous() }),
    play: el('button', { class: 'big-play', onclick: () => player.toggle() }),
    next: el('button', { class: 'icon', onclick: () => player.next() }),
    repeat: el('button', { class: 'icon', onclick: () => player.setRepeat({ off: 'all', all: 'one', one: 'off' }[player.state.repeat]) }),
  };
  p.bar.addEventListener('input', () => { scrubbing = true; showTime(); });
  p.bar.addEventListener('change', () => { player.seek(Number(p.bar.value)); scrubbing = false; });
  p.dialog = el('dialog', { class: 'full', 'aria-label': 'Player', tabindex: -1 },
    el('div', { class: 'full-top' }, p.close, p.menu), p.cover, el('div', { class: 'name-row' }, el('div', { class: 'row-text' }, p.name, p.artist), p.edit, p.heart),
    el('div', { class: 'bar-area' }, p.bar, el('div', { class: 'times' }, p.now, p.speed, p.left)),
    el('div', { class: 'controls' }, p.shuffle, p.previous, p.play, p.next, p.repeat), p.chosen);
  document.body.append(p.dialog);
  return p;
}

let shownId = null, shownDetails = null;
function showPlaying() {
  const { id, playing, shuffle, repeat, speed, chosen } = player.state;
  const song = id && songById(id);
  $('mini').hidden = !song;
  if (!song && full.dialog.open) full.dialog.close();
  const details = song ? JSON.stringify([id, song.name, song.artist, song.coverNumber]) : null;
  shownId = song ? id : null;
  if (song && shownDetails !== details) {
    $('mini-open').replaceChildren(tile(id), nameLines(song));
    full.name.textContent = song.name;
    full.artist.textContent = song.artist ?? '';
    full.artist.hidden = !song.artist;
    full.cover.replaceChildren(tile(id, 'giant'));
    tintFrom(id);
  }
  shownDetails = details;
  const following = songById(chosen[0]);
  full.chosen.hidden = !following;
  full.chosen.textContent = following ? `Next: ${following.name}${chosen.length > 1 ? ` and ${chosen.length - 1} more` : ''}` : '';

  setIcon($('mini-play'), playing ? 'pause' : 'play', playing ? 'Pause' : 'Play');
  setIcon(full.play, playing ? 'pause' : 'play', playing ? 'Pause' : 'Play');
  setIcon(full.heart, song?.favourite ? 'heartFull' : 'heart', song?.favourite ? 'Remove from favourites' : 'Add to favourites');
  full.heart.classList.toggle('on', !!song?.favourite);
  full.edit.hidden = !!song?.shared;
  full.speed.textContent = speed === 1 ? '' : `${speed}×`;
  setIcon(full.shuffle, 'shuffle', 'Shuffle');
  full.shuffle.setAttribute('aria-pressed', String(shuffle));
  setIcon(full.repeat, repeat === 'one' ? 'repeat1' : 'repeat', { off: 'Repeat is off', all: 'Repeating all', one: 'Repeating this song' }[repeat]);
  full.repeat.classList.toggle('on', repeat !== 'off');
  for (const row of view.querySelectorAll('.row[data-id]')) {
    const here = row.dataset.id === id;
    row.classList.toggle('now', here);
  }
  showTime();
}

function showTime() {
  const { position, duration, speed } = player.state;
  if (!scrubbing) {
    full.bar.max = duration || 1;
    full.bar.value = position;
  }
  const at = Number(full.bar.value), part = duration ? at / duration : 0;
  full.bar.style.setProperty('--part', `${part * 100}%`);
  full.bar.setAttribute('aria-valuetext', `${time(at / speed)} of ${time(duration / speed)}`);
  full.now.textContent = time(at / speed);
  full.left.textContent = time(duration / speed);
  $('mini-bar').style.transform = `scaleX(${part})`;
}

// The player background takes on the colour of the cover.
async function tintFrom(id) {
  full.dialog.style.removeProperty('--tint');
  const url = await coverUrl(id);
  if (!url || shownId !== id) return;
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { return; }
  const size = 24;
  const ctx = el('canvas', { width: size, height: size }).getContext('2d');
  ctx.drawImage(img, 0, 0, size, size);
  const colour = mainColour(ctx.getImageData(0, 0, size, size).data);
  if (shownId === id) full.dialog.style.setProperty('--tint', `rgb(${colour.join(' ')})`);
}

// Average colour, where vivid pixels count for more than grey ones. Kept dark enough for white text on top.
function mainColour(px) {
  const sum = [0, 0, 0];
  let weights = 0;
  for (let i = 0; i < px.length; i += 4) {
    const rgb = [px[i], px[i + 1], px[i + 2]];
    const weight = 4 + Math.max(...rgb) - Math.min(...rgb);
    rgb.forEach((v, c) => { sum[c] += v * weight; });
    weights += weight;
  }
  const mean = sum.map(v => v / weights);
  const dim = Math.min(1, 150 / Math.max(...mean, 1));
  return mean.map(v => Math.round(v * dim));
}

// ---------- start ----------
const tally = new Tally(async heard => {
  state.listens.push(heard);
  try { await store.addListening(heard); } catch (e) { console.warn('Listening time was not saved', e); }
});

async function start() {
  $('back').append(icon('left'));
  $('mini-next').append(icon('next'));
  setIcon(full.previous, 'previous', 'Previous song');
  setIcon(full.next, 'next', 'Next song');
  $('tab-songs').append(icon('note'), 'Songs');
  $('tab-playlists').append(icon('list'), 'Playlists');
  $('tab-stats').append(icon('stats'), 'Stats');
  $('tab-settings').append(icon('settings'), 'Settings');

  store = await openStore();
  shared = new Shared({ store, forget: async id => { await store.deleteSong(id); player.songDeleted(id); forgetCover(id); } });
  await shared.open();
  const photo = await store.getPhoto();
  if (photo) {
    background.photoUrl = URL.createObjectURL(photo);
    applyBackground(background.choice, background.photoUrl);
  }
  player = new Player($('audio'), {
    // The cover is fetched together with the sound, so the lock screen has it straight away.
    loadAudio: async id => (await Promise.all([store.getAudio(id), coverUrl(id)]))[0],
    describe: id => { const song = songById(id); return { name: song?.name ?? '', artist: song?.artist, covers: coverAddresses(song), speed: song?.speed }; },
  });
  player.addEventListener('start', e => { const song = songById(e.detail.id); if (song) tally.start(song.id, playTime(song)); });
  player.addEventListener('change', () => { showPlaying(); if (!player.state.playing) tally.flush(); });
  player.addEventListener('time', () => { tally.tick(player.state.position, player.state.speed); showTime(); });
  document.addEventListener('visibilitychange', () => tally.flush());
  window.addEventListener('pagehide', () => tally.flush());
  player.addEventListener('problem', e => toast(`“${songById(e.detail.id)?.name ?? 'A song'}” would not play, so it was skipped.`));

  $('back').onclick = () => { state.listId = null; render(); };
  for (const tab of Object.keys(TITLES)) $('tab-' + tab).onclick = () => go(tab);
  $('mini-open').onclick = () => { full.dialog.showModal(); full.dialog.focus(); };   // not the close button, which would look selected
  $('mini-play').onclick = () => player.toggle();
  $('mini-next').onclick = () => player.next();
  $('picker').onchange = e => {
    const files = [...e.target.files];
    e.target.value = '';        // so the same video can be picked again
    if (files.length) importFiles(files);
  };

  // While you pick a file, the app must not start again by itself.
  document.addEventListener('click', e => { if (e.target.type === 'file') picking = true; }, true);
  for (const done of ['change', 'cancel']) document.addEventListener(done, e => { if (e.target.type === 'file') picking = false; }, true);

  $('photo-picker').onchange = e => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file) usePhoto(file);
  };

  navigator.storage?.persist?.();
  if (navigator.serviceWorker) {
    updateByItself({
      now: () => ({
        busy: picking || !!shared.doing || state.ordering || !!document.querySelector('dialog[open]') || [...view.querySelectorAll('input.field')].some(i => i.value),
        playing: player.state.playing, loaded: !!player.state.id,
      }),
      reload: () => { sessionStorage.setItem('updated', state.tab); location.reload(); },
    });
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline mode is not available', e));
  }
  const cameFrom = sessionStorage.getItem('updated');
  if (cameFrom) {
    sessionStorage.removeItem('updated');
    if (TITLES[cameFrom]) state.tab = cameFrom;
    toast('Updated to the newest version');
  }

  shared.addEventListener('change', attempt(sharedChanged));
  shared.addEventListener('progress', () => { const line = $('doing'); if (line) line.textContent = doingLine(shared); });
  shared.addEventListener('out', () => toast('You are not in the group any more.'));
  shared.addEventListener('problem', e => toast(e.detail));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) shared.sync(); });
  setInterval(() => { if (!document.hidden && state.listId === SHARED) shared.sync(); }, 60_000);
  window.addEventListener('hashchange', () => { useInvite(); render(); });
  useInvite();

  await refresh();
  shared.sync();
}

start().catch(e => {
  console.error(e);
  view.replaceChildren(el('div', { class: 'empty' }, el('h2', {}, 'Could not open your songs'),
    el('p', { class: 'soft' }, 'Close the app fully and open it again. If you are in a private tab, use a normal one.')));
});
