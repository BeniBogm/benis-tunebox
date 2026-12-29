// Small building blocks for the screens. Text always goes in as text, never as HTML.

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  dots: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></g>',
  play: '<path fill="currentColor" stroke-linejoin="round" d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<g fill="currentColor" stroke="none"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></g>',
  next: '<path fill="currentColor" d="M6 6v12l9-6z"/><path d="M18 6v12"/>',
  previous: '<path fill="currentColor" d="M18 6v12l-9-6z"/><path d="M6 6v12"/>',
  shuffle: '<path d="M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.6 0 2.8-1 3.8-2.4M13.700 9.400C14.700 8 15.900 7 17.500 7H21M18.500 4.500 21 7l-2.500 2.500M18.500 14.500 21 17l-2.500 2.500"/>',
  repeat: '<path d="M4 12V9.500A2.500 2.500 0 0 1 6.500 7H19M16.500 4.500 19 7l-2.500 2.500M20 12v2.500a2.500 2.500 0 0 1-2.500 2.500H5M7.500 19.500 5 17l2.500-2.500"/>',
  repeat1: '<path d="M4 12V9.500A2.500 2.500 0 0 1 6.500 7H19M16.500 4.500 19 7l-2.500 2.500M20 12v2.500a2.500 2.500 0 0 1-2.500 2.500H5M7.500 19.500 5 17l2.500-2.500M11 10.700l1.500-.9v4.600"/>',
  down: '<path d="m6 9.500 6 6 6-6"/>',
  left: '<path d="m14.500 6-6 6 6 6"/>',
  grip: '<path d="M5 9.500h14M5 14.500h14"/>',
  note: '<path d="M9.500 17.500V6l9-1.800v11"/><circle cx="7" cy="17.500" r="2.500"/><circle cx="16" cy="15.500" r="2.500"/>',
  list: '<path d="M4 7h11M4 12h11M4 17h7"/><path fill="currentColor" d="M17 13.500v6l4-3z"/>',
  pencil: '<path d="m5 19 .8-3.800L16 5l3 3L8.800 18.200z"/>',
  trash: '<path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.500 10.500v5.500M13.500 10.500v5.500"/>',
  minus: '<circle cx="12" cy="12" r="8"/><path d="M8.500 12h7"/>',
  settings: '<path d="M4 8h8M18 8h2M4 16h2M12 16h8"/><circle cx="15" cy="8" r="2.500"/><circle cx="9" cy="16" r="2.500"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2.500"/><circle cx="9" cy="10" r="1.500"/><path d="m5 17.500 4.500-4 3 2.500 3-3 4 3.500"/>',
  heart: '<path d="M12 19.500s-7.500-4.400-7.500-9.700A4.200 4.200 0 0 1 12 7.400a4.200 4.200 0 0 1 7.500 2.400c0 5.300-7.500 9.700-7.500 9.700z"/>',
  heartFull: '<path fill="currentColor" d="M12 19.500s-7.500-4.400-7.500-9.700A4.200 4.200 0 0 1 12 7.400a4.200 4.200 0 0 1 7.500 2.400c0 5.300-7.500 9.700-7.500 9.700z"/>',
  scissors: '<circle cx="6.500" cy="7" r="2.500"/><circle cx="6.500" cy="17" r="2.500"/><path d="M8.700 8.300 19 16.500M8.700 15.700 19 7.500"/>',
  stats: '<path d="M6 19v-6M12 19V5M18 19v-9"/>',
  bars: '<path d="M7 10v6M12 6v10M17 12v4"/>',
  playNext: '<path d="M13 6h7M13 12h7M13 18h7M4 6v3.500a2.500 2.500 0 0 0 2.500 2.500H9.500M7 9l3 3-3 3"/>',
  people: '<circle cx="9" cy="8.500" r="3"/><path d="M3.500 18.500c0-3 2.400-5 5.500-5s5.500 2 5.500 5M15.500 5.800a3 3 0 0 1 0 5.400M17 13.800c2.100.6 3.500 2.300 3.500 4.700"/>',
  share: '<path d="M12 14.500V4M8.500 7 12 3.500 15.500 7M7.500 10.500H6A1.500 1.500 0 0 0 4.500 12v7A1.500 1.500 0 0 0 6 20.500h12a1.500 1.500 0 0 0 1.500-1.500v-7a1.500 1.500 0 0 0-1.500-1.500h-1.500"/>',
  lock: '<rect x="5.500" y="10.500" width="13" height="9.500" rx="2"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"/>',
  leave: '<path d="M10 4.500H6.500A1.500 1.500 0 0 0 5 6v12a1.500 1.500 0 0 0 1.500 1.500H10M10 12h9.500M16 8.500l3.500 3.500-3.500 3.500"/>',
  copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 5.500a1.500 1.500 0 0 0-1.500-1H6a1.500 1.500 0 0 0-1.500 1.500v8a1.500 1.500 0 0 0 1 1.500"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
};

export function icon(name) {
  const box = document.createElement('span');
  box.className = 'svg';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return box;
}

export function setIcon(button, name, label) {
  if (button.dataset.icon !== name) {
    button.replaceChildren(icon(name));
    button.dataset.icon = name;
  }
  if (label) button.setAttribute('aria-label', label);
}

export function time(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, rest = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

export const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** A row of choices where one is picked. `options` is [[value, text], ...]. */
export function segmented(label, options, current, onPick, extra = '') {
  return el('div', { class: `segmented ${extra}`, role: 'radiogroup', 'aria-label': label }, options.map(([value, text]) =>
    el('button', { type: 'button', role: 'radio', 'aria-checked': String(value === current), onclick: () => { if (value !== current) onPick(value); } }, text)));
}

// ---------- sheets that slide up from the bottom ----------
export function openSheet(label, content, { dismissable = true } = {}) {
  const dialog = el('dialog', { class: 'sheet', 'aria-label': label }, content);
  document.body.append(dialog);
  let answered;
  const closed = new Promise(resolve => { answered = resolve; });
  // Answers straight away. The browser's own 'close' event can come late, and is only needed for the Escape key.
  const close = value => { answered(value ?? null); dialog.close(); dialog.remove(); };
  dialog.addEventListener('close', () => { answered(null); dialog.remove(); });
  dialog.addEventListener('cancel', e => { if (!dismissable) e.preventDefault(); });
  dialog.addEventListener('click', e => { if (dismissable && e.target === dialog) close(); });
  dialog.showModal();
  dialog.tabIndex = -1;
  dialog.focus();       // not the first button, which would look selected
  return { dialog, close, closed };
}

export function askText({ title, value = '', placeholder, action }) {
  const input = el('input', {
    class: 'field', type: 'text', maxlength: 120, placeholder, 'aria-label': placeholder,
    autocomplete: 'off', enterkeyhint: 'done',
  });
  input.value = value;
  const save = el('button', { class: 'button accent', type: 'submit' }, action);
  const check = () => { save.disabled = !input.value.trim(); };
  input.addEventListener('input', check);
  check();
  const form = el('form', { class: 'stack', onsubmit: e => { e.preventDefault(); if (input.value.trim()) sheet.close(input.value.trim()); } },
    el('h2', {}, title), input,
    el('div', { class: 'pair' }, el('button', { class: 'button', type: 'button', onclick: () => sheet.close() }, 'Cancel'), save));
  const sheet = openSheet(title, form);
  input.focus();
  input.select();
  return sheet.closed;
}

export function askYes({ title, text, action }) {
  const sheet = openSheet(title, el('div', { class: 'stack' },
    el('h2', {}, title), el('p', { class: 'soft' }, text),
    el('div', { class: 'pair' },
      el('button', { class: 'button', onclick: () => sheet.close(false) }, 'Cancel'),
      el('button', { class: 'button danger', onclick: () => sheet.close(true) }, action))));
  return sheet.closed;
}

export function chooseFrom(title, items) {
  const sheet = openSheet(title, el('div', { class: 'menu' },
    el('h2', { class: 'cut' }, title),
    items.filter(Boolean).map(i => el('button', { class: i.danger ? 'menu-item danger-text' : 'menu-item', onclick: () => sheet.close(i.value) },
      icon(i.icon), el('span', { class: 'cut' }, i.label)))));
  return sheet.closed;
}

export function toast(text) {
  document.querySelector('.toast')?.remove();
  const note = el('div', { class: 'toast', role: 'status' }, text);
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  (open ?? document.body).append(note);
  setTimeout(() => note.remove(), 4000);
}

// ---------- drag to reorder ----------
export function makeSortable(list, scroller, onMoved) {
  const ids = () => [...list.children].map(r => r.dataset.id);

  list.addEventListener('keydown', e => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    const grip = e.target.closest('.grip');
    if (!step || !grip) return;
    e.preventDefault();
    const row = grip.closest('li');
    const other = step < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (!other) return;
    if (step < 0) other.before(row); else other.after(row);
    grip.focus();
    onMoved(ids());
  });

  list.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.grip');
    if (!grip) return;
    e.preventDefault();
    const row = grip.closest('li'), rows = [...list.children], from = rows.indexOf(row);
    const height = row.offsetHeight, startY = e.clientY, startScroll = scroller.scrollTop;
    let to = from;
    try { grip.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
    row.classList.add('dragging');

    const move = ev => {
      const edge = scroller.getBoundingClientRect();
      if (ev.clientY < edge.top + 50) scroller.scrollTop -= 10;
      if (ev.clientY > edge.bottom - 50) scroller.scrollTop += 10;
      const by = ev.clientY - startY + scroller.scrollTop - startScroll;
      to = Math.min(rows.length - 1, Math.max(0, from + Math.round(by / height)));
      row.style.transform = `translateY(${by}px)`;
      rows.forEach((r, i) => {
        if (r === row) return;
        const shift = i > from && i <= to ? -height : i < from && i >= to ? height : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const end = ev => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      row.classList.remove('dragging');
      rows.forEach(r => { r.style.transform = ''; });
      if (ev.type !== 'pointerup' || to === from) return;
      if (to > from) rows[to].after(row); else rows[to].before(row);
      onMoved(ids());
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });
}
