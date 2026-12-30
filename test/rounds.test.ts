// A round, as the page shows it: where it is, joining, the phone number, the dating pool, the likes you were sent, and taking the
// results. The client in a simulated browser (jsdom), talking to a fake server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD, attendance, boot, directory, likesYouEntry, round, sentLike, tick, until, type Booted } from './helpers.js';

const buttons = (t: Booted) => [...t.document.querySelectorAll('button')];
const button = (t: Booted, label: string) => buttons(t).find((b) => b.textContent!.trim() === label) as HTMLButtonElement;
const link = (t: Booted, label: string) => [...t.document.querySelectorAll('a')].find((a) => a.textContent!.trim() === label);
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView!.Event('input', { bubbles: true }));
  el.dispatchEvent(new el.ownerDocument.defaultView!.Event('change', { bubbles: true }));
};
const hash = (t: Booted) => t.dom.window.location.hash;

// ---- the round ------------------------------------------------------------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = 3600 * 1000;

test('the round is numbered, and is one page for every phase: no timeline, caption or other page', async () => {
  const now = Date.now();
  const times = { join_opens_at: iso(now - 30 * HOUR), like_opens_at: iso(now + 5 * HOUR), results_opens_at: iso(now + 29 * HOUR), closes_at: iso(now + 53 * HOUR) };
  const part = { join: 'Join this round', like: 'You can ask out', results: 'Round 12 ends' };
  const routes = { join: {}, like: poolRoutes([]), results: youRoutes([]) };
  for (const phase of ['join', 'like', 'results'] as const) {
    const t = await boot({ hash: '#/round', roundValue: round(phase, { ...times, number: 12 }), attendanceValue: attendance({ attending: phase !== 'join', sends_left: 3 }), routes: routes[phase] });
    await until(() => t.text().includes(part[phase]));
    if (phase === 'join') assert.match(t.document.querySelector('.join .round-status')!.textContent!, /^Round 12 starts /);
    else if (phase === 'like') assert.match(t.document.querySelector('.pool-line')!.textContent!, /^You can ask people out until .+\(.+\)$/);
    else assert.match(t.document.querySelector('.pool-line')!.textContent!, /^Round 12 ends .+\(.+\)$/, phase);
    assert.equal(t.document.querySelector('.timeline, .timeline-stages, .stage'), null, phase);
    assert.deepEqual(t.document.querySelectorAll('nav a').length, 6, phase); // the bar: the brand, Round, Stats, Feedback, the name and Account
    assert.doesNotMatch(t.text(), /A round comes every|Joining is open|Sending likes|Results are in|You are in this one/, phase);
  }
});

test('while waiting, the page says when the next round opens and the last one ended, and has no box', async () => {
  const now = Date.now();
  const t = await boot({
    hash: '#/round',
    roundValue: round('waiting', { number: 8, join_opens_at: iso(now + 2 * 24 * HOUR), like_opens_at: iso(now + 3 * 24 * HOUR), results_opens_at: iso(now + 4 * 24 * HOUR), closes_at: iso(now + 5 * 24 * HOUR) }),
    routes: { 'GET /contacts': [], 'GET /likes': [] },
  });
  await until(() => /Round 8 opens/.test(t.text())); // (the number and the times are then the next round's)
  await tick();
  const said = [...t.page().querySelectorAll('.round-status')].map((p) => p.textContent!);
  assert.match(said[0]!, /^Round 8 opens in 2 days \(.+\)$/);
  assert.match(said[1]!, /^Round 7 ended .+\(.+\)$/); // a period (7 days) before round 8 closes
  assert.equal(said.length, 2);
  assert.equal(t.page().querySelector('h2, section, .card, .contact-list'), null);
  assert.equal(button(t, 'Forgot a phone number?'), undefined); // none was taken
});

test('the other sentences about time are relative too', async () => {
  const now = Date.now();
  const t = await boot({
    hash: '#/round',
    roundValue: round('like', { join_opens_at: iso(now - 26 * HOUR), like_opens_at: iso(now - 19 * HOUR), results_opens_at: iso(now + 5 * HOUR), closes_at: iso(now + 29 * HOUR) }),
    attendanceValue: attendance({ attending: true, sends_left: 3 }),
    routes: poolRoutes([]),
  });
  await until(() => /You can ask out/.test(t.text()));
  assert.match(t.page().querySelector('.pool-line')!.textContent!, /until (tomorrow|today) \(/); // when asking ends, not the round
});

test('during the join phase you can join, and the page then says you’ve joined and lets you change your mind', async () => {
  let joined = false;
  const t = await boot({
    hash: '#/round',
    roundValue: round('join'),
    routes: {
      'GET /round/attendance': () => attendance({ attending: joined }),
      'PUT /round/attendance': () => { joined = true; return [204, null]; },
      'DELETE /round/attendance': () => { joined = false; return [204, null]; },
    },
  });
  await until(() => button(t, 'Join this round'));
  const numbersAbove = (label: string) => {
    const numbers = t.page().querySelector('a[href="#/stats"]')!;
    assert.equal(numbers.textContent, 'Check the stats');
    assert.ok(numbers.compareDocumentPosition(button(t, label)!) & 4, `it is above ${label}`); // (4: the other follows)
    assert.equal(t.page().querySelector('a.button[href="#/profile"]')!.textContent, 'Update your profile');
  };
  numbersAbove('Join this round');
  button(t, 'Join this round').click();
  await until(() => /You’ve joined Round \d+!/.test(t.text()));
  numbersAbove('I changed my mind'); // and it stays after joining
  assert.equal(button(t, 'Join this round'), undefined); // the button gave way
  assert.equal(t.page().querySelector('.card'), null); // no boxes
  assert.equal(t.fetchFn.called('PUT /round/attendance').length, 1);
  button(t, 'I changed my mind').click();
  await until(() => button(t, 'Join this round'));
  assert.equal(t.fetchFn.called('DELETE /round/attendance').length, 1);
});

test('a profile that is not ready cannot join, and the page says what is missing', async () => {
  const t = await boot({
    hash: '#/round',
    roundValue: round('join'),
    routes: { 'PUT /round/attendance': [409, { detail: 'incomplete', missing: ['name', 'photos'] }] },
  });
  await until(() => button(t, 'Join this round'));
  button(t, 'Join this round').click();
  await until(() => /Choose your name/.test(t.text()));
  assert.match(t.text(), /photos/);
});

test('while liking, someone who joined has their dating pool on the round page, and someone who is not is told so', async () => {
  const mine = await boot({ hash: '#/round', roundValue: round('like'), attendanceValue: attendance({ attending: true, pool_size: 2, sends_left: 2 }), routes: poolRoutes([CARD('b'), CARD('c')]) });
  await until(() => mine.page().querySelectorAll('.tile').length === 2);
  assert.match(mine.page().querySelector('.pool-line')!.textContent!, /^You can ask people out until .+\(.+\)$/);
  assert.match(mine.text(), /You can ask out 2 people/);
  assert.equal(mine.page().querySelector('section.card, .round-number'), null);
  const out = await boot({ hash: '#/round', roundValue: round('like') });
  await until(() => /You are not in this round/.test(out.text()));
  assert.equal(out.fetchFn.called('GET /dating-pool').length, 0); // nothing is asked for that they don't have
  assert.equal(out.page().querySelector('.tile'), null);
});

test('someone left out of a round that took place is told so, with nothing to look at', async () => {
  for (const phase of ['like', 'results'] as const) {
    const t = await boot({ hash: '#/round', roundValue: round(phase), attendanceValue: attendance({ attending: true, left_out: true, pool_size: null, sends_left: 2 }) });
    await until(() => /You are left out of this round/.test(t.text()), phase);
    assert.match(t.text(), /No dating pool could be made for you/);
    assert.match(t.text(), /Joining the next round opens/);
    assert.equal(t.fetchFn.called('GET /dating-pool').length + t.fetchFn.called('GET /likes-you').length, 0, phase); // nothing is asked for that they don't have
    assert.equal(t.page().querySelector('.tile'), null, phase);
  }
});

const lines = (t: Awaited<ReturnType<typeof boot>>) => [...t.page().querySelectorAll('.pool-line')].map((p) => p.textContent);

test('while the results are in, the page says when the round ends, and how many numbers you can take', async () => {
  const t = await boot({ hash: '#/round', roundValue: round('results'), attendanceValue: attendance({ attending: true, pool_size: 4 }), routes: youRoutes([likesYouEntry({ id: 'b' }, 'Hi.')]) });
  await until(() => t.page().querySelector('.tile'));
  assert.match(lines(t)[0]!, /^Take 1 phone number before .+\(.+\)$/);
  assert.equal(lines(t).length, 1); // how many want to give you theirs is plain from the photos
  assert.equal(t.page().querySelector('section.card, .round-number'), null);
});

test('someone who took your number is in the grid, ticked and named, and their photos can be opened', async () => {
  // Cy liked you and did not take yours; Dee, whom you liked, took yours; Eli, whom you liked, did not
  const t = await boot({
    hash: '#/round',
    ...RESULTS,
    routes: youRoutes([likesYouEntry({ id: 'c' })], { 'GET /likes': [sentLike({ id: 'd' }, 'Hi.', 'Dee'), sentLike({ id: 'e' })], 'GET /profiles/:id': directory(() => [CARD('c'), CARD('d')]) }),
  });
  await until(() => tiles(t).length === 2);
  assert.deepEqual(tiles(t).map((tile) => tile.textContent), ['', '✓Dee took your number!']);
  await openTile(t, 1);
  assert.ok(t.page().querySelector('.viewer-stage img, .viewer-stage .placeholder'));
  assert.equal(button(t, 'Take their number'), undefined); // they did not ask you
});

test('the deadline counts the numbers you may take of those offered, and is not there when none are', async () => {
  for (const [offered, said] of [[0, null], [2, '2 phone numbers'], [3, '3 phone numbers'], [4, '3 phone numbers']] as const) {
    const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes(['b', 'c', 'd', 'e'].slice(0, offered).map((id) => likesYouEntry({ id }))) });
    await until(() => tiles(t).length === offered && lines(t).length > 0 && !/Loading/.test(t.text()));
    assert.match(lines(t)[0]!, said ? new RegExp(`^Take ${said} before `) : /^Round 7 ends /, `${offered} offered`);
  }
});

test('after taking one, the deadline says how many more, and goes when there is none left to take', async () => {
  const seven = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => likesYouEntry({ id }, 'Hi.', id === 'b'));
  const t = await boot({
    hash: '#/round',
    ...RESULTS,
    routes: youRoutes(seven, {
      'GET /contacts': [{ profile_id: 'b', name: 'Bee', phone: '+14155550123' }],
      'POST /likes-you/c/take': { profile_id: 'c', name: 'Cy', phone: '+14155550199' },
      'POST /likes-you/d/take': { profile_id: 'd', name: 'Dee', phone: '+14155550188' },
    }),
  });
  await until(() => tiles(t).length === 7);
  assert.match(lines(t)[0]!, /^Take 2 more phone numbers before /);
  await openTile(t, 1);
  button(t, 'Take their number').click();
  await until(() => /^Take 1 more phone number before /.test(lines(t)[0] ?? ''));
  t.page().querySelector<HTMLElement>('.overlay .close-x')!.click();
  await openTile(t, 2);
  button(t, 'Take their number').click();
  await until(() => /^Round 7 ends /.test(lines(t)[0] ?? '')); // none left to take
});

test('someone who asked and was not asked is told people are deciding, and when they will know', async () => {
  const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([], { 'GET /likes': [sentLike({ id: 'd' })] }) });
  await until(() => lines(t).length === 2);
  assert.equal(lines(t)[0], 'People are deciding if they want to take your phone number');
  assert.match(lines(t)[1]!, /^Round 7 ends .+\(.+\)$/);
  // who did neither has nothing to wait for
  const idle = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([]) });
  await until(() => lines(idle).length === 1);
  assert.match(lines(idle)[0]!, /^Round 7 ends /);
});

test('someone who took all they could and had asked is told the same', async () => {
  const t = await boot({
    hash: '#/round',
    ...RESULTS,
    routes: youRoutes([likesYouEntry({ id: 'b' }, 'Hi.')], { 'GET /likes': [sentLike({ id: 'd' })], 'POST /likes-you/b/take': { profile_id: 'b', name: 'Bee', phone: '+14155550123' } }),
  });
  await until(() => tiles(t).length === 1);
  assert.match(lines(t)[0]!, /^Take 1 phone number before /); // something to decide
  await openTile(t);
  button(t, 'Take their number').click();
  await until(() => lines(t).length === 2);
  assert.equal(lines(t)[0], 'People are deciding if they want to take your phone number');
  assert.match(lines(t)[1]!, /^Round 7 ends .+\(.+\)$/);
});

test('while waiting, the numbers you took are behind a button', async () => {
  const t = await boot({
    hash: '#/round',
    roundValue: round('waiting', { number: 8 }),
    routes: { 'GET /contacts': [{ profile_id: 'b', name: 'Bee', phone: '+14155550123' }, { profile_id: 'c', name: 'Cy', phone: '+14155550199' }] },
  });
  await until(() => button(t, 'Forgot a phone number?'));
  const list = t.document.querySelector<HTMLElement>('.contact-list')!;
  assert.equal(list.hidden, true);
  button(t, 'Forgot a phone number?').click();
  assert.equal(list.hidden, false);
  assert.deepEqual([...list.querySelectorAll('li')].map((li) => li.textContent), ['Bee: 415-555-0123', 'Cy: 415-555-0199']);
  assert.equal(list.querySelector('a')!.getAttribute('href'), "sms:+14155550123?body=Hey%20Bee%2C%20it's%20Alice!");
  button(t, 'Forgot a phone number?').click();
  assert.equal(list.hidden, true);
  assert.equal(buttons(t).filter((b) => /take/i.test(b.textContent!)).length, 0);
});

test('with nothing taken, nothing is said about it, while numbers can be taken or in the days after', async () => {
  const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([likesYouEntry({ id: 'b' })], { 'GET /likes': [sentLike({ id: 'd' })] }) });
  await until(() => tiles(t).length === 1);
  await tick();
  assert.doesNotMatch(t.text(), /Nobody has taken|You have not taken/);
  const waiting = await boot({ hash: '#/round', roundValue: round('waiting'), routes: { 'GET /contacts': [] } });
  await until(() => /opens/.test(waiting.text()));
  await tick();
  assert.equal(button(waiting, 'Forgot a phone number?'), undefined);
});

test('before the results, nothing about them is asked for', async () => {
  const t = await boot({ hash: '#/round', roundValue: round('like'), attendanceValue: attendance({ attending: true, sends_left: 3 }), routes: poolRoutes([]) });
  await until(() => /You can ask out/.test(t.text()));
  assert.equal(t.fetchFn.called('GET /contacts').length, 0);
  assert.equal(t.fetchFn.called('GET /likes-you').length, 0);
});

// ---- the dating pool ------------------------------------------------------------------------------------------------------

const SENDING = { roundValue: round('like'), attendanceValue: attendance({ attending: true, pool_size: 2, sends_left: 2 }) };
const poolRoutes = (cards: Array<{ id: string }>, more: Record<string, unknown> = {}) => ({
  'GET /dating-pool': () => cards.map((c) => c.id),
  'GET /profiles/:id': directory(() => cards),
  'GET /likes': [],
  'GET /reject': [],
  ...more,
});
const tiles = (t: Booted) => [...t.page().querySelectorAll<HTMLElement>('.tile')];
const openTile = async (t: Booted, n = 0) => {
  t.page().querySelectorAll<HTMLButtonElement>('.tile .photo-button')[n]!.click();
  await until(() => t.page().querySelector('.overlay .close-x'), 'a profile to open');
};

test('the dating pool is a grid of photos with no names, one tile each, and nothing in the grid likes', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b'), CARD('c')]) });
  await until(() => tiles(t).length === 2);
  assert.deepEqual(tiles(t).map((tile) => tile.textContent), ['', '']); // nobody's name is known, and nothing stands in for it
  assert.equal(t.page().querySelector('.tile button.primary, .tile textarea'), null);
  assert.match(t.text(), /You can ask out 2 people/);
});

test('outside the like phase there is no dating pool: the pool is only asked for while liking', async () => {
  const early = await boot({ hash: '#/round', roundValue: round('join'), attendanceValue: attendance({ attending: true }) });
  await until(() => /You’ve joined Round \d+!/.test(early.text()));
  assert.equal(early.fetchFn.called('GET /dating-pool').length, 0);
  const late = await boot({ hash: '#/round', roundValue: round('results'), attendanceValue: attendance({ attending: true }), routes: youRoutes([]) });
  await until(() => /Round \d+ ends/.test(late.text()) &&!/Loading/.test(late.text()));
  assert.equal(late.fetchFn.called('GET /dating-pool').length, 0);
});

test('someone who did not join has no dating pool', async () => {
  const t = await boot({ hash: '#/round', roundValue: round('like') });
  await until(() => /You are not in this round/.test(t.text()));
  assert.equal(t.fetchFn.called('GET /dating-pool').length, 0);
});

test('opening a photo shows the profile with what they said, and no name or gender', async () => {
  const bob = CARD('b', { said: 'I miss the sea.' });
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([bob]) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  const card = t.page().querySelector('.viewer-actions .profile')!;
  assert.match(card.textContent!, /I miss the sea\./);
  assert.ok(card.compareDocumentPosition(t.page().querySelector('.like-form')!) & 4, 'it is above the input'); // (4: the other follows)
  assert.doesNotMatch(card.textContent!, /Gender|woman|man\b/); // nobody else's gender is shown
  assert.equal(card.querySelector('h3'), null); // there is no name to show
});

test('a like is a few words, limited to what the server allows, sent with the profile id, and the tile is then marked', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'POST /like': [204, null] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  const text = t.page().querySelector<HTMLTextAreaElement>('.like-form textarea')!;
  assert.equal(text.maxLength, 140); // rounds.message_max_length
  const suggestions = ['Compliment them!', 'Plan a first date!', 'Introduce yourself!', 'Ask them a question!', 'Be respectful', 'Be yourself ❤️'];
  const first = text.placeholder;
  assert.ok(suggestions.includes(first), first);
  await until(() => text.placeholder !== first, 'the next suggestion'); // two seconds on, in whatever order
  assert.ok(suggestions.includes(text.placeholder), text.placeholder);
  button(t, 'Send message').click();
  await until(() => /Write something first/.test(t.text())); // it can't be empty
  assert.equal(t.fetchFn.called('POST /like').length, 0);
  type(text, '  Hello there.  ');
  button(t, 'Send message').click();
  await until(() => t.fetchFn.called('POST /like').length);
  assert.deepEqual(t.fetchFn.called('POST /like')[0]!.body, { profile_id: 'b', text: 'Hello there.' });
  await until(() => t.page().querySelector('.answer'));
  assert.doesNotMatch(t.text(), /You liked them and said/); // your own words need no introduction
  assert.match(t.page().querySelector('.answer')!.textContent!, /Hello there\./);
  assert.match(t.page().querySelector('.like-note')!.textContent!, /^This message will be sent .+\(.+\)$/);
  assert.equal(t.page().querySelector('.like-form'), null); // a like is made once, until it is taken back
});

test('a like can be taken back while liking, and then a different one can be sent', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'GET /likes': [sentLike({ id: 'b' }, 'Earlier words.')], 'DELETE /like/b': [204, null] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  assert.equal(t.page().querySelector('.like-form'), null);
  button(t, "Don't send").click();
  await until(() => t.fetchFn.called('DELETE /like/b').length);
  await until(() => t.page().querySelector('.like-form') !== null); // the form is back
  assert.equal(t.page().querySelector('.tile .likes-you-badge'), null); // and the tile is no longer marked
  assert.equal(t.page().querySelector('.answer'), null);
});

test('a like that cannot be taken back says why, and stays', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'GET /likes': [sentLike({ id: 'b' }, 'Earlier words.')], 'DELETE /like/b': [409, { detail: 'wrong_phase' }] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  button(t, "Don't send").click();
  await until(() => /can’t be done in this part of the round/.test(t.text()));
  assert.equal(t.page().querySelector('.like-form'), null);
  assert.match(t.page().querySelector('.answer')!.textContent!, /Earlier words\./);
});

test('a like that is refused shows its error in that person’s card', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'POST /like': [409, { detail: 'no_sends_left' }] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  type(t.page().querySelector<HTMLTextAreaElement>('.like-form textarea')!, 'Hello.');
  button(t, 'Send message').click();
  await until(() => /sent all the likes you can/.test(t.text()));
  assert.equal(tiles(t).length, 1);
});

test('without likes left, there is no form: only a reject', async () => {
  const sent = ['x', 'y', 'z'].map((id) => sentLike({ id }));
  const t = await boot({ hash: '#/round', roundValue: round('like'), attendanceValue: attendance({ attending: true, pool_size: 1, sends_left: 0 }), routes: poolRoutes([CARD('b')], { 'GET /likes': sent }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  assert.equal(t.page().querySelector('.like-form'), null);
  assert.ok(button(t, 'Reject'));
  assert.match(t.text(), /You've already asked out 3 people\. Change your mind about them before asking this person out\./);
  // and the lines over the grid are about what you did, not what you can do
  const top = [...t.page().querySelectorAll('.pool-line')].map((p) => p.textContent!);
  assert.equal(top[0], "You've asked out 3 people.");
  assert.match(top[1]!, /^You can change your mind until .+\(.+\)$/);
  assert.equal(top.length, 2);
  assert.doesNotMatch(t.text(), /You can ask/);
});

test('a person you liked already is marked, with what you said', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'GET /likes': [sentLike({ id: 'b' }, 'Earlier words.')] }) });
  await until(() => tiles(t).length === 1);
  assert.ok(t.page().querySelector('.tile .likes-you-badge'));
  await openTile(t);
  assert.match(t.page().querySelector('.answer')!.textContent!, /Earlier words\./);
});

test('a reject is sent at once, marks the tile, and can be taken back until the like phase ends', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'POST /reject': [204, null], 'DELETE /reject/b': [204, null] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  button(t, 'Reject').click();
  await until(() => t.fetchFn.called('POST /reject').length);
  assert.deepEqual(t.fetchFn.called('POST /reject')[0]!.body, { profile_id: 'b' });
  await until(() => !t.page().querySelector('.overlay')); // the card closes
  assert.equal(tiles(t).length, 1); // and the person stays in the grid, marked, and can still be undone
  assert.ok(t.page().querySelector('.tile .likes-you-badge'));
  await openTile(t);
  assert.match(t.text(), /Until the like phase ends you can take it back/);
  button(t, 'Take back my reject').click();
  await until(() => t.fetchFn.called('DELETE /reject/b').length);
  await until(() => t.page().querySelector('.like-form'), 'the like form to come back');
});

test('a person who is already rejected is shown as such, with a way to take it back', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'GET /reject': ['b'] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  assert.ok(button(t, 'Take back my reject'));
  assert.equal(t.page().querySelector('.like-form'), null);
});

test('an empty dating pool says so', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([]) });
  await until(() => /pool is empty/.test(t.text()));
});

test('someone who has left since the pool was dealt is left out of the grid, with no error', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')], { 'GET /dating-pool': ['b', 'gone'] }) });
  await until(() => tiles(t).length === 1);
  assert.equal(t.page().querySelector('.notice.error'), null);
});

test('hostile profile text is shown as text and never becomes markup', async () => {
  const bad = CARD('b', { said: '<img src=x onerror=alert(1)> <b>bold</b> <script>x</script>' });
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([bad]) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  assert.equal(t.page().querySelector('.profile img, .profile script, .profile b'), null);
  assert.match(t.page().querySelector('.profile')!.textContent!, /<img src=x onerror=alert\(1\)>/);
});

// ---- the profile, split in two --------------------------------------------------------------------------------------------

const TWO = CARD('b', { said: 'I miss the sea.', photos: [{ id: 'b-1' }, { id: 'b-2' }] });
const twoRoutes = poolRoutes([TWO], { 'GET /photos/b-1': () => new Response(new Blob(['x'])), 'GET /photos/b-2': () => new Response(new Blob(['x'])) });

test('a profile is split: the photos at one side, and the card with everything else at the other, with an X in its corner', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: twoRoutes });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  const sheets = t.page().querySelector('.overlay .sheets.split')!;
  assert.ok(sheets.querySelector(':scope > .viewer'));
  assert.ok(sheets.querySelector(':scope > .close-x'));
  assert.equal(t.document.body.classList.contains('modal-open'), true);
});

test('with nothing said last round there is no quote, and the X still closes', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')]) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  assert.equal(t.page().querySelector('.said'), null);
  t.page().querySelector<HTMLElement>('.overlay .close-x')!.click();
  assert.equal(t.page().querySelector('.overlay'), null);
});

test('one photo at a time, moved through with the arrows or the arrow keys, round and round', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: twoRoutes });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  const shown = () => [...t.page().querySelectorAll<HTMLElement>('.viewer-stage > *')].map((i) => !i.hidden);
  assert.deepEqual(shown(), [true, false]);
  assert.equal(t.page().querySelector('.viewer-count')!.textContent, '1 / 2');
  t.page().querySelector<HTMLButtonElement>('.viewer button[aria-label="Next"]')!.click();
  assert.deepEqual(shown(), [false, true]);
  t.page().querySelector<HTMLButtonElement>('.viewer button[aria-label="Next"]')!.click();
  assert.deepEqual(shown(), [true, false]); // round and round
  t.page().querySelector('.overlay')!.dispatchEvent(new t.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.deepEqual(shown(), [false, true]);
});

test('with one photo there are no arrows, and with none there is a blank', async () => {
  const one = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b')]) });
  await until(() => tiles(one).length === 1);
  await openTile(one);
  assert.equal(one.page().querySelector('.viewer-nav'), null);
  const none = await boot({ hash: '#/round', ...SENDING, routes: poolRoutes([CARD('b', { photos: [] })]) });
  await until(() => tiles(none).length === 1);
  await openTile(none);
  assert.ok(none.page().querySelector('.viewer-stage .placeholder'));
});

test('the card closes with its X, with Escape, and by clicking the dimmed page, but not by clicking inside it', async () => {
  const t = await boot({ hash: '#/round', ...SENDING, routes: twoRoutes });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  t.page().querySelector<HTMLElement>('.viewer-actions')!.click();
  assert.ok(t.page().querySelector('.overlay'));
  t.page().querySelector<HTMLElement>('.overlay .close-x')!.click();
  assert.equal(t.page().querySelector('.overlay'), null);
  assert.equal(t.document.body.classList.contains('modal-open'), false);
  await openTile(t);
  t.page().querySelector('.overlay')!.dispatchEvent(new t.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(t.page().querySelector('.overlay'), null);
  await openTile(t);
  t.page().querySelector<HTMLElement>('.overlay')!.click(); // the dimmed page itself
  assert.equal(t.page().querySelector('.overlay'), null);
});

// ---- the likes you were sent ----------------------------------------------------------------------------------------------

const RESULTS = { roundValue: round('results'), attendanceValue: attendance({ attending: true, pool_size: 3, takes_left: 3 }) };
const youRoutes = (entries: Array<ReturnType<typeof likesYouEntry>>, more: Record<string, unknown> = {}) => ({
  'GET /likes-you': () => entries,
  'GET /contacts': [],
  'GET /likes': [],
  'GET /reject': [],
  'GET /profiles/:id': directory(() => entries.map((e) => CARD(e.profile_id))),
  ...more,
});

test('the people who liked you are a grid, and opening one shows what they said under the photo', async () => {
  const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([likesYouEntry({ id: 'b' }, 'I like your walk.'), likesYouEntry({ id: 'c' }, 'Hello!')]) });
  await until(() => tiles(t).length === 2);
  await openTile(t, 0);
  assert.match(t.page().querySelector('.viewer .likes-you-note')!.textContent!, /I like your walk\./);
  assert.doesNotMatch(t.text(), /be given their name and phone number/);
  assert.ok(button(t, 'Take their number'));
  assert.equal(button(t, 'Accept'), undefined); // there is nothing to accept: a number to take, or a reject
  assert.ok(button(t, 'Reject'));
});

test('with nobody liking you there is no grid, and nothing said about it', async () => {
  const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([]) });
  await until(() => t.fetchFn.called('GET /likes-you').length && !/Loading/.test(t.text()));
  assert.equal(t.page().querySelector('section.card, .tile'), null);
});

test('someone who wants to give you their number can be rejected, which marks them, and can be taken back', async () => {
  const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([likesYouEntry({ id: 'b' })], { 'POST /reject': [204, null], 'DELETE /reject/b': [204, null] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  button(t, 'Reject').click();
  await until(() => !t.page().querySelector('.overlay'));
  assert.deepEqual(t.fetchFn.called('POST /reject')[0]!.body, { profile_id: 'b' });
  assert.equal(t.page().querySelector('.tile .likes-you-badge')!.textContent, '✕');
  await openTile(t);
  button(t, 'Take back my reject').click();
  await until(() => button(t, 'Reject'));
  assert.equal(t.page().querySelector('.tile .likes-you-badge'), null);
});

test('likes are not shown before the results', async () => {
  const t = await boot({ hash: '#/round', roundValue: round('like'), attendanceValue: attendance({ attending: true, pool_size: 3, sends_left: 3 }), routes: poolRoutes([]) });
  await until(() => /You can ask out/.test(t.text()));
  assert.equal(t.fetchFn.called('GET /likes-you').length, 0);
});

test('taking a number posts it, shows the name and number at once, marks the tile, and counts one down', async () => {
  const t = await boot({
    hash: '#/round',
    ...RESULTS,
    routes: youRoutes([likesYouEntry({ id: 'b' })], { 'POST /likes-you/b/take': { profile_id: 'b', name: 'Bee', phone: '+14155550123' } }),
  });
  await until(() => tiles(t).length === 1);
  assert.equal(t.page().querySelector('.tile .likes-you-badge'), null);
  await openTile(t);
  button(t, 'Take their number').click();
  await until(() => t.page().querySelector('.took-number'));
  assert.equal(t.fetchFn.called('POST /likes-you/b/take')[0]!.body, undefined);
  assert.match(t.page().querySelector('.took-number')!.textContent!, /Bee/);
  assert.match(t.page().querySelector('.took-number')!.textContent!, /415-555-0123/);
  assert.equal(button(t, 'Take their number'), undefined); // final: nothing to press again
  assert.match(t.page().querySelector('.tile .likes-you-badge')!.getAttribute('aria-label')!, /took their number/);
  // the name and number are under that person's own photo, not in a list of their own
  assert.equal(t.page().querySelector('.tile .caption')!.textContent, 'Bee: 415-555-0123');
  assert.equal(t.page().querySelector('.tile .caption a')!.getAttribute('href'), "sms:+14155550123?body=Hey%20Bee%2C%20it's%20Alice!");
  assert.equal(t.page().querySelector('.contact-list'), null);
});

test('a number that was taken before is shown with its name when the page is opened again', async () => {
  const t = await boot({
    hash: '#/round',
    ...RESULTS,
    routes: youRoutes([likesYouEntry({ id: 'b' }, 'Hi.', true)], { 'GET /contacts': [{ profile_id: 'b', name: 'Bee', phone: '+14155550123' }] }),
  });
  await until(() => tiles(t).length === 1);
  assert.ok(t.page().querySelector('.tile .likes-you-badge'));
  await openTile(t);
  assert.match(t.page().querySelector('.took-number')!.textContent!, /Bee/);
  assert.equal(button(t, 'Take their number'), undefined);
});

test('with no takes left there is no button, and it says so', async () => {
  const t = await boot({ hash: '#/round', roundValue: round('results'), attendanceValue: attendance({ attending: true, takes_left: 0 }), routes: youRoutes([likesYouEntry({ id: 'b' })]) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  assert.equal(button(t, 'Take their number'), undefined);
  assert.match(t.text(), /taken all the numbers you can/);
});

test('a take that is refused is shown in the card, and nothing is marked', async () => {
  const t = await boot({ hash: '#/round', ...RESULTS, routes: youRoutes([likesYouEntry({ id: 'b' })], { 'POST /likes-you/b/take': [409, { detail: 'no_takes_left' }] }) });
  await until(() => tiles(t).length === 1);
  await openTile(t);
  button(t, 'Take their number').click();
  await until(() => /taken all the numbers you can in this round/.test(t.page().querySelector('.overlay')!.textContent!));
  assert.equal(t.page().querySelector('.tile .likes-you-badge'), null);
  assert.equal(t.page().querySelector('.took-number'), null);
});

// ---- the likes you sent: no page of their own ------------------------------------------------------------------------------------

test('there is no page of the likes you sent: they are in the dating pool while liking, and who took yours is on the results page', async () => {
  const t = await boot({ hash: '#/likes', roundValue: round('results'), attendanceValue: attendance({ attending: true, pool_size: 2 }) });
  await until(() => /Nothing here/.test(t.text()));
  assert.equal(t.fetchFn.called('GET /likes').length, 0);
  assert.ok(![...t.document.querySelectorAll('nav .links a')].some((a) => /your likes/i.test(a.textContent ?? '')));
});

test('a round with its page left open moves on: asking again after the phase changes shows the new one', async () => {
  let phase: 'join' | 'like' = 'join';
  const t = await boot({ hash: '#/round', routes: { ...poolRoutes([CARD('b'), CARD('c')]), 'GET /round': () => round(phase), 'GET /round/attendance': () => attendance({ attending: true, pool_size: 2, sends_left: 3 }) } });
  await until(() => /You’ve joined Round \d+!/.test(t.text()));
  phase = 'like';
  t.dom.window.location.hash = '#/account';
  await until(() => /Delete your account/.test(t.text()));
  t.dom.window.location.hash = '#/round';
  await until(() => /You can ask out/.test(t.text()));
  await tick();
  assert.equal(hash(t), '#/round');
});

test('where there is a minimum to start, joining says how many more are needed, until there are enough', async () => {
  const counted = (joined: number) => ({ 'GET /transparency': { current_round: { number: 7, joined } } });
  for (const [attending, joined, said] of [[false, 8, '12 more people need'], [true, 19, '1 more person needs']] as const) {
    const t = await boot({ hash: '#/round', roundValue: round('join', { minimum_to_start: 20 }), attendanceValue: attendance({ attending }), routes: counted(joined) });
    await until(() => t.text().includes(`${said} to join for Round 7 to start`));
  }
  const met = await boot({ hash: '#/round', roundValue: round('join', { minimum_to_start: 20 }), routes: counted(20) });
  await until(() => button(met, 'Join this round'));
  await tick();
  assert.doesNotMatch(met.text(), /to join for Round/);
});

test('after a round, feedback can be sent from under the forgotten numbers, or on its own if none were taken', async () => {
  for (const contacts of [[{ profile_id: 'b', name: 'Bee', phone: '+14155550123' }], []]) {
    const t = await boot({ hash: '#/round', roundValue: round('waiting', { number: 8 }), routes: { 'GET /contacts': contacts } });
    const link = () => t.page().querySelector<HTMLAnchorElement>('a.tell');
    await until(() => link());
    assert.equal(link()!.textContent, 'Send Feedback');
    assert.equal(link()!.getAttribute('href'), '#/feedback');
    const forgot = button(t, 'Forgot a phone number?');
    assert.equal(!!forgot, contacts.length > 0);
    const stats = t.page().querySelector('a.stats')!;
    if (forgot) assert.ok(forgot.compareDocumentPosition(stats) & 4, 'the statistics under it');
    assert.ok(stats.compareDocumentPosition(link()!) & 4, 'then feedback');
  }
});

test('between rounds the statistics are a button away, before the first round too', async () => {
  for (const number of [1, 8]) {
    const t = await boot({ hash: '#/round', roundValue: round('waiting', { number }), routes: { 'GET /contacts': [] } });
    await until(() => t.page().querySelector('a.stats'));
    assert.equal(t.page().querySelector('a.stats')!.textContent, 'Check the stats');
    assert.equal(t.page().querySelector('a.stats')!.getAttribute('href'), '#/stats');
  }
});
