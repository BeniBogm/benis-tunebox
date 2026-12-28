// The Stats tab.
import { addUp, byPlays, byTime, dayKey, lastDays, longTime } from './stats.js';
import { count, el, segmented } from './ui.js';

const PERIODS = { week: ['7 days', 7], month: ['30 days', 30], all: ['All time', null] };
const TOP = 10;

/** `choice` is {period, by}. `onChoice` gets the changes, `onPlay` a song id. */
export function statsScreen({ listens, songById, tile, choice, onChoice, onPlay }) {
  const [, length] = PERIODS[choice.period];
  const days = length && lastDays(length);
  const sum = addUp(listens, days);
  const period = segmented('Period', Object.entries(PERIODS).map(([value, [label]]) => [value, label]), choice.period, value => onChoice({ period: value }));

  if (!sum.seconds) {
    return [period, el('div', { class: 'empty' }, el('h2', {}, 'Nothing here yet'),
      el('p', { class: 'soft' }, listens.length ? 'You did not listen to anything in this period.' : 'Play some songs and your listening shows up here.'))];
  }

  const ranked = sum.songs.filter(s => songById(s.id)).sort(choice.by === 'time' ? byTime : byPlays);
  const amount = s => (choice.by === 'time' ? s.seconds : s.plays);
  const amountText = s => (choice.by === 'time' ? longTime(s.seconds) : count(s.plays, 'play'));
  const best = ranked[0];

  return [
    period,
    el('section', { class: 'group' },
      el('p', { class: 'big-number' }, longTime(sum.seconds)),
      el('p', { class: 'soft' }, `listened · ${count(sum.plays, 'play')}`),
      days && dayChart(days, sum.perDay)),
    best && el('section', { class: 'group' },
      el('div', { class: 'between' }, el('h2', {}, 'Favourite song'),
        segmented('Favourite by', [['time', 'Time'], ['plays', 'Plays']], choice.by, value => onChoice({ by: value }), 'narrow')),
      el('button', { class: 'best', onclick: () => onPlay(best.id) }, tile(best.id, 'medium'),
        el('span', { class: 'best-text' }, el('span', { class: 'best-name' }, songById(best.id).name),
          el('span', { class: 'soft' }, `${longTime(best.seconds)} · ${count(best.plays, 'play')}`)))),
    ranked.length > 1 && el('section', { class: 'group' },
      el('h2', {}, 'Top songs'),
      el('ol', { class: 'top-songs' }, ranked.slice(0, TOP).map((s, i) => el('li', {},
        el('button', { class: 'top-song', onclick: () => onPlay(s.id) },
          el('span', { class: 'rank soft' }, String(i + 1)), tile(s.id),
          el('span', { class: 'top-text' }, el('span', { class: 'row-name' }, songById(s.id).name),
            el('span', { class: 'track', 'aria-hidden': 'true' }, el('i', { style: `width:${amount(best) ? Math.max(1, (amount(s) / amount(best)) * 100) : 0}%` }))),
          el('span', { class: 'small soft' }, amountText(s))))))),
  ].filter(Boolean);
}

// One bar per day. Tap a day to see it; today is shown to begin with.
function dayChart(days, perDay) {
  const most = Math.max(...days.map(d => perDay.get(d) ?? 0));
  const label = el('p', { class: 'day-label', role: 'status' });
  const dateOf = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
  const say = (key, options) => (key === dayKey() ? 'Today' : dateOf(key).toLocaleDateString('en-GB', options));
  const bars = days.map(key => {
    const seconds = perDay.get(key) ?? 0;
    const text = `${say(key, { weekday: 'long', day: 'numeric', month: 'long' })} · ${seconds ? longTime(seconds) : 'nothing'}`;
    const pick = () => {
      bars.forEach(b => b.setAttribute('aria-pressed', String(b === bar)));
      label.textContent = text;
    };
    const bar = el('button', { class: 'day', 'aria-label': text, 'aria-pressed': 'false', onclick: pick },
      el('i', { style: `height:${seconds ? Math.max(3, (seconds / most) * 100) : 0}%` }));
    bar.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') pick(); });
    return bar;
  });
  bars.at(-1).click();
  const under = days.length <= 7 ? days.map(d => dateOf(d).toLocaleDateString('en-GB', { weekday: 'short' }))
    : [say(days[0], { day: 'numeric', month: 'short' }), 'Today'];
  return el('div', { class: 'day-chart' }, label, el('div', { class: 'days' }, bars),
    el('div', { class: days.length <= 7 ? 'day-names' : 'between', 'aria-hidden': 'true' }, under.map(t => el('span', { class: 'small soft' }, t))));
}
