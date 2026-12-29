// What you see of the shared playlist: joining, adding songs, inviting friends and who is in the group.
import { askYes, chooseFrom, count, el, icon, openSheet, toast } from './ui.js';

const CODE = /^([a-z0-9]{4})[^a-z0-9]*([a-z0-9]{4})[^a-z0-9]*([a-z0-9]{4})$/i;
const inTabOnIphone = () => 'standalone' in navigator && !navigator.standalone;

/** The code from an invite link, if the app was opened with one. */
export function invitedWith(hash = location.hash) {
  return hash.match(/^#join=([\w-]{12,20})$/)?.[1].match(CODE)?.slice(1).join('-').toUpperCase() ?? null;
}

export async function copy(text, said) {
  try {
    await navigator.clipboard.writeText(text);
    toast(said);
  } catch { toast('Could not copy. Hold your finger on it and choose Copy.'); }
}

/** What you see until you are in the group. `code` comes from an invite link. `onStep` is called when you got one step further. */
export function joinScreen({ shared, code, onStep }) {
  if (inTabOnIphone()) return installFirst(code);
  return shared.unlocked ? codeScreen(shared, code, onStep) : passwordScreen(shared, onStep);
}

const secretField = { class: 'field code', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done' };

function passwordScreen(shared, onStep) {
  const password = field('Password', '', secretField);
  return [top('lock', 'Shared is locked', 'Type the password to get in. You only need it the first time.'),
    askForm({ fields: [password], action: 'Open', busy: 'Checking…', work: () => shared.unlock(password.value), onStep })];
}

function codeScreen(shared, code, onStep) {
  const name = field('Your name', '', { enterkeyhint: 'next' }), secret = field('Code', code ?? '', secretField);
  return [top('people', 'A playlist with your friends', 'Everyone in the group can add songs, and everyone gets them. The code comes from the one who started the group.'),
    askForm({ fields: [name, secret], action: 'Join', busy: 'Joining…', work: () => shared.join(secret.value, name.value), onStep })];
}

const top = (picture, title, text) => el('div', { class: 'empty join-top' }, icon(picture), el('h2', {}, title), el('p', { class: 'soft' }, text));

function field(label, value, more) {
  const input = el('input', { class: 'field', type: 'text', placeholder: label, 'aria-label': label, autocomplete: 'off', maxlength: 40, ...more });
  input.value = value;
  return input;
}

/** Some fields and a button. Says what went wrong under the fields, so you can try again. */
function askForm({ fields, action, busy, work, onStep }) {
  const problem = el('p', { role: 'alert', class: 'danger-text', hidden: true });
  const button = el('button', { class: 'button accent', type: 'submit' }, action);
  const check = () => { button.disabled = fields.some(f => !f.value.trim()); };
  for (const input of fields) input.addEventListener('input', check);
  check();
  return el('form', {
    class: 'stack join', onsubmit: async e => {
      e.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = busy;
      problem.hidden = true;
      try {
        await work();
        onStep();
      } catch (error) {
        console.error(error);
        problem.textContent = error.code ? error.message : 'Something went wrong. Try again.';
        problem.hidden = false;
        button.textContent = action;
        check();
      }
    },
  }, ...fields, problem, button);
}

// On an iPhone, Safari and the Home Screen app do not share anything, so joining in Safari would be of no use.
function installFirst(code) {
  const step = (n, ...text) => el('li', {}, el('span', { class: 'step-number', 'aria-hidden': 'true' }, String(n)), el('span', {}, ...text));
  return [el('div', { class: 'empty join-top' }, icon('people'), el('h2', {}, 'You are almost in')),
    el('ol', { class: 'steps' },
      step(1, 'Tap Share in Safari, then “Add to Home Screen”.'),
      step(2, 'Open Benis Tunebox from your Home Screen.'),
      step(3, 'Go to Playlists, then Shared. Type the password, then this code:')),
    code ? el('div', { class: 'stack join' }, el('p', { class: 'big-code' }, code), el('button', { class: 'button accent', onclick: () => copy(code, 'Code copied') }, 'Copy the code'))
      : el('p', { class: 'soft center' }, 'Ask the one who invited you for the code.')];
}

/** The line that says which songs are on their way. */
export function doingLine(shared) {
  const { what, name, part, left } = shared.doing ?? {};
  if (what === 'share') return `Sharing “${name}”… ${Math.round(part * 100)}%${left > 1 ? ` · ${count(left - 1, 'more song')} after this` : ''}`;
  if (what === 'get') return `Getting ${count(left, 'song')}…`;
  return '';
}

export async function sharedMenu({ shared, onAdd }) {
  const choice = await chooseFrom('Shared', [
    { icon: 'plus', label: 'Add songs', value: 'add' },
    shared.me?.owner && { icon: 'share', label: 'Invite friends', value: 'invite' },
    { icon: 'people', label: 'People', value: 'people' },
    { icon: 'leave', label: 'Leave the group', value: 'leave', danger: true },
  ]);
  if (choice === 'add') onAdd();
  if (choice === 'invite') await inviteSheet(shared);
  if (choice === 'people') await peopleSheet(shared);
  if (choice === 'leave' && await askYes({
    title: 'Leave the group?', action: 'Leave',
    text: `The shared songs go away from this phone. Songs you added stay for the others.${shared.me.owner ? ' To come back as the owner, you need your own code.' : ''}`,
  })) await shared.leave();
}

export async function inviteSheet(shared) {
  const code = el('p', { class: 'big-code' });
  const show = () => { code.textContent = shared.invite; };
  show();
  const send = async () => {
    const url = `${location.origin}${location.pathname}#join=${shared.invite}`;
    const text = `Join our shared playlist in Benis Tunebox! Open this link${/iPhone|iPad/.test(navigator.userAgent) ? ' in Safari' : ''} and follow the steps. The code is ${shared.invite}. You also need the password, so ask me for it.`;
    if (!navigator.share) return copy(`${text}\n${url}`, 'Invite copied');
    try { await navigator.share({ text, url }); } catch (e) { if (e.name !== 'AbortError') copy(`${text}\n${url}`, 'Invite copied'); }
  };
  const fresh = async () => {
    if (!await askYes({ title: 'Make a new code?', text: 'The old code stops working. Friends who already joined stay in the group.', action: 'New code' })) return;
    try { await shared.newInvite(); show(); toast('New code made'); } catch (e) { toast(e.message); }
  };
  const sheet = openSheet('Invite friends', el('div', { class: 'stack' },
    el('h2', {}, 'Invite friends'), code,
    el('p', { class: 'soft' }, 'Friends need this code and the password ', el('b', {}, shared.password), '. The password is not in the invite, so tell them yourself.'),
    el('button', { class: 'button accent', onclick: send }, icon('share'), 'Send the invite'),
    el('button', { class: 'text-button', onclick: fresh }, 'Make a new code')));
  await sheet.closed;
}

async function peopleSheet(shared) {
  const rows = el('ul', { class: 'rows scroll' });
  const fill = () => rows.replaceChildren(...shared.people.map(p => {
    const isMe = p.id === shared.me.id;
    const about = [isMe && 'You', p.owner && 'Owner'].filter(Boolean).join(' · ');
    return el('li', { class: 'row person' }, el('span', { class: 'row-text' }, el('span', { class: 'row-name' }, p.name), about && el('span', { class: 'small soft' }, about)),
      shared.me.owner && !isMe && el('button', { class: 'icon', 'aria-label': `Remove ${p.name}`, onclick: () => remove(p) }, icon('minus')));
  }));
  const remove = async person => {
    if (!await askYes({ title: `Remove ${person.name}?`, text: 'They lose the shared songs. Make a new code too, or they can join again with the old one. Their songs stay.', action: 'Remove' })) return;
    try { await shared.removePerson(person.id); fill(); } catch (e) { toast(e.message); }
  };
  fill();
  await openSheet('People', el('div', { class: 'stack' }, el('h2', {}, 'People'), rows)).closed;
}
