import { button, h, link, pickFile } from './kit.js';
import { changed, desktop } from './state.js';

/** One request to the YouTube part of the app, which runs outside the page and keeps the sign-in. */
export async function youtube(action, value) {
  const r = await desktop.youtube(action, value);
  if (r.ok) return r.value;
  const { quota, unfinished, gone, known, changes, shown, url, off } = r;
  throw Object.assign(new Error(r.error), { quota, unfinished, gone, known, changes, shown, url, off });
}
export async function chooseClient() {
  const [file] = await pickFile('.json,application/json');
  if (!file) return null;
  let value;
  try { value = JSON.parse(await file.text()); } catch { throw new Error('That is not the file from Google. Its name starts with “client_secret”.'); }
  return youtube('configure', value);
}

/** The button that signs in, and `cancel` for when its window is closed while the browser is still open. */
export function youtubeSignIn() {
  let waiting = false;
  return {
    cancel: () => { if (waiting) youtube('cancel').catch(() => {}); },
    button({ off, disabled, onDone, onProblem }) {
      const go = button('Connect YouTube', async () => {
        go.disabled = waiting = true;
        go.lastChild.textContent = 'Finish in your browser';
        try { await youtube('connect'); } catch (error) { waiting = false; if (go.isConnected) onProblem(error); return; }
        waiting = false;
        changed('accounts');
        onDone();
      }, { kind: off ? 'plain' : 'primary', disabled });
      return go;
    },
  };
}

const CONSOLE = 'https://console.cloud.google.com/';
const switchPage = (project) => CONSOLE + 'apis/library/youtube.googleapis.com' + (project ? '?project=' + project : '');

/**
 * The road to a YouTube playlist, one button per step. Google's Personal mode makes the project and the key in one go, for the
 * person who makes it only: no test users, no review and no sign-in that ends after a week. See docs/DECISIONS.md.
 */
export function setupSteps({ configured = false, project = null, off = false, onLoaded, onProblem, connect = null }) {
  const load = async () => { try { if (await chooseClient()) onLoaded(); } catch (error) { onProblem(error); } };
  const page = (label, url, kind) => h('a', { class: 'button ' + kind, href: url, target: '_blank', rel: 'noopener noreferrer' },
    h('span', {}, label));
  const step = (done, now, title, text, ...actions) => h('li',
    { class: done ? 'done' : now ? 'now' : '', 'aria-current': now ? 'step' : undefined },
    h('div', {}, h('b', {}, title), h('p', { class: 'hint' }, text)), h('div', { class: 'row' }, ...actions));
  return h('div', { class: 'stack' }, h('ol', { class: 'guide' },
    step(configured, !configured, 'Get your free key from Google', 'Sign in, choose “Desktop app”, create it, and download the JSON file.',
      page('Open Google', CONSOLE + 'auth/overview/personal', configured ? 'quiet' : 'primary')),
    step(configured, !configured, 'Give the file to Playlist Studio', 'It is in your Downloads. Its name starts with “client_secret”.',
      button(configured ? 'Replace' : 'Choose the file', load, { kind: configured ? 'quiet' : 'plain', glyph: 'file' })),
    step(false, configured, 'Switch YouTube on', off ? 'This is the step that is missing. Press “Enable” on the page, then wait a minute.'
      : 'Press “Enable” on the page that opens.', page('Open the switch', switchPage(project), off ? 'primary' : 'plain')),
    connect && step(false, configured, 'Sign in', 'In your browser, with the same Google account.', connect)),
  h('details', {}, h('summary', {}, 'Google does not offer that page'), h('div', { class: 'stack' },
    h('p', { class: 'hint' }, 'Make the key the longer way. Google then ends the sign-in every seven days, and you connect again.'),
    h('ol', { class: 'steps' }, h('li', {}, 'Create a project in ', link('Google Cloud', CONSOLE + 'projectcreate'), '.'),
      h('li', {}, 'Set up its ', link('sign-in page', CONSOLE + 'auth/overview'),
        ' for External users, and add your own address as a test user.'),
      h('li', {}, 'Create a ', link('client', CONSOLE + 'auth/clients/create'), ' of type Desktop app and download the JSON file.')))));
}
