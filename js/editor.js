// The "Edit song" sheet: keep only the part you like, make it slower or faster, and change the bass.
import { LEAST_BASS, MOST_BASS, bassName, bassSteps } from './bass.js';
import { setSpeed } from './player.js';
import { soundWave } from './trim.js';
import { el, icon, openSheet, setIcon } from './ui.js';

const BARS = 110;

const exact = t => {
  const tenths = Math.round(t * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
};
export const speedName = speed =>
  speed === 1 ? 'Normal speed' : `${speed < 1 ? 'Slowed' : 'Sped up'} · ${speed.toFixed(2).replace(/0$/, '')}×`;

/** `onSave({start, end, speed, bass})` does the saving. If it fails, its message is shown and the sheet stays open. */
export function openEditor({ name, sound, total, start, end, speed, bass, onPreview, onSave }) {
  const shortest = Math.min(1, total / 2);
  const now = { start, end, speed, bass };
  const url = URL.createObjectURL(sound);
  const audio = new Audio(url);
  audio.preload = 'auto';
  setSpeed(audio, speed);

  // ---------- the sound wave with its two handles ----------
  const canvas = el('canvas');
  const before = el('div', { class: 'shade' }), after = el('div', { class: 'shade' });
  const playhead = el('div', { class: 'playhead' });
  const wave = el('div', { class: 'wave' }, canvas, before, after, playhead);
  const handles = {};
  const times = {};

  function set(which, value) {
    now[which] = which === 'start'
      ? Math.min(Math.max(0, value), now.end - shortest)
      : Math.max(Math.min(total, value), now.start + shortest);
    show();
  }
  // After moving an edge you want to hear that edge.
  function hear(which) {
    if (!audio.paused) playFrom(which === 'start' ? now.start : Math.max(now.start, now.end - 2));
  }

  for (const [which, label] of [['start', 'Start'], ['end', 'End']]) {
    const handle = handles[which] = el('button', {
      type: 'button', class: 'handle', role: 'slider', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': total.toFixed(1),
    });
    handle.addEventListener('pointerdown', e => {
      e.preventDefault();
      try { handle.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
      const box = wave.getBoundingClientRect();
      const offset = e.clientX - (box.left + (now[which] / total) * box.width);     // no jump when you grab it off-centre
      const move = ev => set(which, ((ev.clientX - offset - box.left) / box.width) * total);
      const done = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', done);
        handle.removeEventListener('pointercancel', done);
        hear(which);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', done);
      handle.addEventListener('pointercancel', done);
    });
    const step = by => { set(which, now[which] + by); hear(which); };
    handle.addEventListener('keydown', e => {
      const by = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1 }[e.key];
      if (by) { e.preventDefault(); step(by); }
    });
    wave.append(handle);
    times[which] = el('span', { class: 'edge-time' });
    times[which + 'Row'] = el('div', { class: 'edge' }, el('span', { class: 'small soft' }, label),
      el('div', { class: 'edge-set' },
        el('button', { type: 'button', class: 'step', 'aria-label': `${label} a little earlier`, onclick: () => step(-0.1) }, '−'),
        times[which],
        el('button', { type: 'button', class: 'step', 'aria-label': `${label} a little later`, onclick: () => step(0.1) }, '+')));
  }

  function draw(levels) {
    const { width, height } = wave.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    canvas.width = width * scale;
    canvas.height = height * scale;
    const pen = canvas.getContext('2d');
    pen.fillStyle = getComputedStyle(wave).color;
    const gap = canvas.width / BARS;
    for (let i = 0; i < BARS; i++) {
      const tall = Math.max(0.04, levels ? levels[i] : 0.12) * canvas.height * 0.9;
      pen.fillRect(i * gap, (canvas.height - tall) / 2, gap * 0.6, tall);
    }
  }

  // ---------- listening ----------
  const playButton = el('button', { type: 'button', class: 'round-play', onclick: () => {
    if (!audio.paused) return audio.pause();
    const inside = audio.currentTime >= now.start && audio.currentTime < now.end - 0.05;
    playFrom(inside ? audio.currentTime : now.start);
  } });
  function playFrom(seconds) {
    onPreview();
    audio.currentTime = seconds;
    setSpeed(audio, now.speed);
    audio.play().catch(() => {});
    hearBass();
  }
  const watch = setInterval(() => {
    if (!audio.paused && audio.currentTime >= now.end) {
      audio.pause();
      audio.currentTime = now.start;
    }
    playhead.style.left = `${(audio.currentTime / total) * 100}%`;
    playhead.hidden = audio.paused;
    setIcon(playButton, audio.paused ? 'play' : 'pause', audio.paused ? 'Listen' : 'Pause');
  }, 40);

  // ---------- bass while listening ----------
  let context = null, live = null, joining = false;
  async function hearBass() {
    if (live) live.set(now.bass, now.speed);
    if (!now.bass && !live) return;
    context ??= new AudioContext();
    context.resume().catch(() => {});
    if (live || joining || audio.paused) return;
    // iPhone may only allow this right after a tap. Until it does, leave the sound alone, or it would go silent.
    joining = true;
    for (let i = 0; i < 20 && context.state !== 'running'; i++) await new Promise(r => setTimeout(r, 50));
    joining = false;
    if (context.state !== 'running') return;
    live = bassSteps(context);
    live.set(now.bass, now.speed);
    context.createMediaElementSource(audio).connect(live.input);
    live.output.connect(context.destination);
  }

  // ---------- speed and bass ----------
  function slider({ key, label, min, max, step, normal, low, high, words, onChange }) {
    const bar = el('input', { class: 'bar', type: 'range', min, max, step, value: now[key], 'aria-label': label });
    const text = el('span', { class: 'slider-label' });
    const change = value => {
      now[key] = Math.round(value * 100) / 100;
      bar.value = now[key];
      onChange();
      show();
    };
    bar.addEventListener('input', () => change(Number(bar.value)));
    bar.addEventListener('change', onChange);
    const reset = el('button', { type: 'button', class: 'text-button small', 'aria-label': `Reset ${label.toLowerCase()}`, onclick: () => change(normal) }, 'Reset');
    return {
      node: el('div', {}, el('div', { class: 'between' }, text, reset), bar,
        el('div', { class: 'between small soft', 'aria-hidden': 'true' }, el('span', {}, low), el('span', {}, high))),
      show() {
        text.textContent = words(now[key]);
        reset.hidden = now[key] === normal;
        bar.style.setProperty('--part', `${((now[key] - min) / (max - min)) * 100}%`);
        bar.setAttribute('aria-valuetext', words(now[key]));
      },
    };
  }
  const sliders = [
    slider({
      key: 'speed', label: 'Speed', min: 0.5, max: 1.5, step: 0.05, normal: 1, low: 'Slower', high: 'Faster', words: speedName,
      onChange: () => { setSpeed(audio, now.speed); hearBass(); },
    }),
    slider({
      key: 'bass', label: 'Bass', min: LEAST_BASS, max: MOST_BASS, step: 1, normal: 0, low: 'Less', high: 'More', words: bassName,
      onChange: hearBass,
    }),
  ];

  // ---------- the rest ----------
  const length = el('span', { class: 'soft' });
  const whole = el('button', { type: 'button', class: 'text-button small', onclick: () => { now.start = 0; now.end = total; show(); } }, 'Whole song');
  const problem = el('p', { role: 'alert', class: 'danger-text', hidden: true });
  const cancel = el('button', { type: 'button', class: 'button', onclick: () => sheet.close(false) }, 'Cancel');
  const save = el('button', { type: 'button', class: 'button accent', onclick: async () => {
    audio.pause();
    save.disabled = cancel.disabled = true;
    save.textContent = 'Saving…';
    try {
      await onSave({ ...now });
      sheet.close(true);
    } catch (e) {
      console.error(e);
      problem.textContent = e.code ? e.message : 'Something went wrong. Try again.';
      problem.hidden = false;
      save.disabled = cancel.disabled = false;
      save.textContent = 'Save';
    }
  } }, 'Save');

  function show() {
    const left = (now.start / total) * 100, right = (now.end / total) * 100;
    before.style.width = `${left}%`;
    after.style.left = `${right}%`;
    after.style.width = `${100 - right}%`;
    for (const which of ['start', 'end']) {
      handles[which].style.left = `${(now[which] / total) * 100}%`;
      handles[which].setAttribute('aria-valuenow', now[which].toFixed(1));
      handles[which].setAttribute('aria-valuetext', exact(now[which]));
      times[which].textContent = exact(now[which]);
    }
    length.textContent = `${exact((now.end - now.start) / now.speed)} long`;
    whole.hidden = now.start < 0.05 && now.end > total - 0.05;
    sliders.forEach(s => s.show());
  }

  const sheet = openSheet(`Edit ${name}`, el('div', { class: 'stack editor' },
    el('h2', { class: 'cut' }, name),
    wave,
    el('div', { class: 'edges' }, times.startRow, playButton, times.endRow),
    el('div', { class: 'between' }, length, whole),
    sliders.map(s => s.node),
    problem,
    el('div', { class: 'pair' }, cancel, save)), { dismissable: false });

  setIcon(playButton, 'play', 'Listen');
  show();
  draw(null);
  soundWave(sound, total, BARS).then(levels => { if (levels && wave.isConnected) draw(levels); });
  sheet.closed.then(() => {
    clearInterval(watch);
    audio.pause();
    context?.close();
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  });
  return sheet.closed;
}
