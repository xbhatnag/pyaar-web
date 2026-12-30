// Your account, the legal documents, and the server's public statistics.

import type { Ctx } from '../ctx.js';
import { h } from '../dom.js';
import { DOCUMENT_NAMES, LABELS } from '../legal.js';
import type { Round, Transparency } from '../types.js';
import { legalLinks } from './account.js';
import { button, errorSlot, run, section } from '../ui.js';
import { periodText } from '../wording.js';

export function account(ctx: Ctx): HTMLElement {
  const { api, info } = ctx;
  const errors = errorSlot();
  const leave = async (everywhere: boolean) => {
    await (everywhere ? api.logoutEverywhere() : api.logout()).catch(() => {});
    await ctx.refresh();
    ctx.go('/');
  };

  // Deleting is confirmed with a code texted to your number: the first press sends it and shows where to type it, and the
  // next one deletes.
  const code = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', placeholder: 'Code', 'aria-label': 'Code', hidden: true });
  const remove = h('button', { type: 'submit', class: 'danger' }, 'I understand, delete my account');
  const deleteForm = h('form', { novalidate: true }, code, remove);
  deleteForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (code.hidden) {
      const sent = await run(remove, errors, info, () => api.askDeleteCode());
      if (sent === undefined) return;
      code.hidden = false;
      return code.focus();
    }
    if (!code.value.trim()) return code.focus();
    const done = await run(remove, errors, info, () => api.deleteAccount(code.value.trim()));
    if (done === undefined) return;
    await ctx.refresh();
    ctx.go('/');
    ctx.toast('Your account is deleted.');
  });

  const delay = info.accounts.phone.reuse_delay_days;
  return h(
    'div',
    { class: 'account-page' },
    button('Log out', { class: 'primary', onclick: () => void leave(false) }),
    button('Log out everywhere', { onclick: () => void leave(true) }),
    h('h2', {}, 'Delete your account'),
    h(
      'ul',
      {},
      h('li', {}, 'Removes your profile and photos from our server'),
      h('li', {}, 'Withdraws you from the current round'),
      delay ? h('li', {}, h('strong', {}, `This phone number cannot make a new account for ${periodText(delay)}`)) : null,
    ),
    deleteForm,
    errors,
  );
}

// The terms or the policy: the one in effect (`terms`), or the one that takes effect on a date (`terms/2027-02-01`), which
// may still be ahead. The Markdown is shown as written, not rendered.
export async function legalDocument(ctx: Ctx, path: string): Promise<HTMLElement> {
  const [name, date] = path.split('/');
  const known = DOCUMENT_NAMES.find((n) => n === name);
  const doc = known ? await ctx.api.legal(known, date).catch(() => null) : null;
  if (!known || !doc) return section('Not found', h('p', {}, `This server has no ${name}${date ? ` taking effect on ${date}` : ''}.`), legalLinks(ctx));
  const when = doc.effective ? `in effect since ${doc.effective_date}` : `takes effect on ${doc.effective_date}`;
  return section(
    `${LABELS[known]} (${when})`,
    doc.succeeded_by
      ? h('p', { class: 'hint' }, 'A newer one takes effect on ', h('a', { href: `#/legal/${known}/${doc.succeeded_by}` }, doc.succeeded_by), '.')
      : null,
    !doc.effective ? h('p', { class: 'hint' }, 'This is not in effect yet. Nobody is asked to agree to it again; if you would rather not continue under it, you can delete your account.') : null,
    h('pre', { class: 'document' }, doc.content),
    legalLinks(ctx),
  );
}

const STAT_LABELS: Record<string, string> = {
  profiles: 'Profiles created',
  suspended: 'Accounts suspended now',
};

export async function stats(ctx: Ctx): Promise<HTMLElement> {
  const { api } = ctx;
  const [data, now]: [Transparency, Round] = await Promise.all([api.transparency(), api.round()]); // (every server publishes them)
  const row = (label: string, value: number | string) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, String(value)));
  const table = (rows: (Node | null)[], props: Record<string, string> = {}) => h('table', props, h('tbody', {}, rows));
  const current = data.current_round;
  return h(
    'div',
    { class: 'stats-page' },
    h('h3', {}, 'Lifetime'),
    table([
      ...Object.entries(STAT_LABELS).map(([key, label]) => row(label, (data as unknown as Record<string, number>)[key] as number)),
      ...Object.entries(data.in_cooldown).map(([action, count]) => row(`${action}: in a cooldown now`, count)),
    ]),
    // The round that is on: who has joined, and once liking is over, what was recorded during it. Nothing before joining opens.
    ...(now.phase === 'waiting'
      ? []
      : [
          h('h3', {}, `Round ${current.number}`),
          table([
            row('Needed to start', current.minimum_to_start),
            row('Joined', current.joined),
            ...(current.likes
              ? [
                  row('Number of likes sent', current.likes.likes_sent),
                  row('Average dating pool', current.likes.average_pool_size),
                  row('Likes received, on average', current.likes.average_likes_received),
                  row('Rejections sent', current.likes.rejects),
                  row('Phone numbers taken', current.likes.taken),
                ]
              : []),
          ]),
        ]),
    // (The rate limits themselves are not published: only how often each was reached.)
    ...data.rounds.flatMap((round) => [
      h('h3', {}, `Round ${round.number}`),
      table(
        [
          row('Needed to start', round.minimum_to_start),
          row('Joined', round.joined),
          row('Number of likes sent', round.likes_sent),
          round.average_pool_size === null ? null : row('Average dating pool', round.average_pool_size),
          round.average_likes_received === null ? null : row('Likes received, on average', round.average_likes_received),
          row('Phone numbers taken', round.taken),
          row('Rejections sent', round.rejects),
          ...Object.entries(round.rate_limit_trips).map(([action, count]) => row(`${action}: limit reached`, count)),
        ],
        { class: 'round' },
      ),
    ]),
  );
}
