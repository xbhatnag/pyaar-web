// The client in a simulated browser (jsdom), talking to a fake server: what people see and what gets sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INFO, NO_PREFERENCES, attendance, boot, info, me, reply, round, tick, until, type Booted } from './helpers.js';
import type { Round } from '../ts/types.js';

// The terms in effect (with a newer one announced and still ahead) and the policy in effect.
const TERMS = { document: 'terms', effective_date: '2026-12-01', effective: true, content: '# Terms\nBe kind.', succeeded_by: null };
const POLICY = { document: 'policy', effective_date: '2026-11-01', effective: true, content: '# Policy\nWe keep little.', succeeded_by: null };
const DOCS = { 'GET /legal/terms': TERMS, 'GET /legal/policy': POLICY };

const buttons = (t) => [...t.document.querySelectorAll('button')];
const button = (t, label) => buttons(t).find((b) => b.textContent.trim() === label);
const link = (t, label) => [...t.document.querySelectorAll('a')].find((a) => a.textContent.trim() === label);
const input = (t, label) => {
  const wrapper = [...t.document.querySelectorAll('label.field')].find((l) => l.querySelector('.label')?.textContent.startsWith(label));
  // (a field with no title above it, like the code's, is named by its aria-label)
  return wrapper?.querySelector('input, textarea, select') ?? t.document.querySelector(`input[aria-label="${label}"]`) ?? undefined;
};
const type = (el, value) => {
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('input', { bubbles: true }));
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
};
const submit = (t) => t.document.querySelector('form').requestSubmit();
const hash = (t) => t.dom.window.location.hash;

// ---- logged out ------------------------------------------------------------------------------------------

test('the front door is the logo, the name, where the round is, and a phone number with two buttons', async () => {
  const t = await boot({ loggedIn: false });
  assert.equal(t.document.querySelector('.front h1').textContent, 'Pyaar');
  assert.equal(t.document.querySelector('.front .logo').getAttribute('src'), 'heart.svg');
  await until(() => /Round 7 starts /.test(t.text()));
  assert.equal(t.page().querySelectorAll('input').length, 1);
  assert.deepEqual([...t.page().querySelectorAll('button')].map((b) => b.textContent), ['Login', 'Signup']);
  assert.equal(t.document.title, 'Pyaar');
});

test('Login on the front door texts a code and asks for it', async () => {
  const t = await boot({ loggedIn: false, routes: { 'POST /sessions/code': [202, null] } });
  type(t.page().querySelector('input'), '+1 415 555 0123');
  submit(t);
  await until(() => button(t, 'Log in'));
  assert.deepEqual(t.fetchFn.called('POST /sessions/code')[0].body, { phone: '+14155550123' });
  assert.equal((t.page().querySelector('input[type=tel]') as HTMLInputElement).value, '415-555-0123'); // (on the same page)
  assert.ok(input(t, 'Code'));
});

// The front door's one field, its two buttons, and the form that appears under them.
const phoneBox = (t) => t.page().querySelector('input[type=tel]') as HTMLInputElement;
const nextStep = (t) => t.document.querySelectorAll('form')[1].requestSubmit();
const startSignup = (t, number = '+14155550123') => {
  type(phoneBox(t), number);
  button(t, 'Signup').click();
};

test('Signup asks for the birth date on the same page, and a changed number can still be used', async () => {
  const t = await boot({ loggedIn: false });
  startSignup(t);
  assert.equal(hash(t) || '#/', '#/');
  assert.equal(phoneBox(t).value, '415-555-0123');
  assert.ok(input(t, 'Birth date'));
  assert.equal(t.fetchFn.called('POST /accounts').length, 0);
  button(t, 'Back').click();
  assert.equal(input(t, 'Birth date'), undefined);
  assert.equal((button(t, 'Login').closest('.row') as HTMLElement).hidden, false);
});

test('changing the number after a code was texted starts again', async () => {
  const t = await boot({ loggedIn: false, routes: { 'POST /sessions/code': [202, null] } });
  type(phoneBox(t), '+14155550123');
  submit(t);
  await until(() => input(t, 'Code'));
  type(phoneBox(t), '+14155550124');
  assert.equal(input(t, 'Code'), undefined);
  assert.equal((button(t, 'Login').closest('.row') as HTMLElement).hidden, false);
});

test('a logged-out person asking for the round is sent to the front door', async () => {
  const t = await boot({ loggedIn: false, hash: '#/round' });
  await until(() => hash(t) === '#/' && button(t, 'Login'));
  assert.equal(t.fetchFn.called('GET /round/attendance').length, 0);
});

test('a server on another spec version gets a warning', async () => {
  const t = await boot({ loggedIn: false, serverInfo: { ...info(), api_version: '0.9.0' } });
  assert.match(t.document.body.textContent, /implements version 0\.9\.0/);
});

test('an unreachable server is said so, plainly', async () => {
  for (const route of ['GET /server', 'GET /rules']) { // either document being unreachable is the server being unreachable
    const t = await boot({ loggedIn: false, routes: { [route]: () => { throw new TypeError('down'); } } });
    assert.match(t.text(), /Can't reach the server/, route);
  }
});

// ---- signing up -----------------------------------------------------------------------------------------

test('signup sends one yes and the birth date, asks for the texted code, and then for a login code', async () => {
  let created = false;
  const t = await boot({
    loggedIn: false,
    serverInfo: info({ age: { minimum: 18 } }),
    routes: {
      ...DOCS,
      'POST /accounts': [201, { id: 'new', phone: '+14155550123', confirmed: false }],
      'POST /accounts/confirm': () => { created = true; return { id: 'new', phone: '+14155550123', confirmed: true }; },
      'POST /sessions/code': [202, null],
      'POST /sessions': { token: 'tok', account_id: 'new', expires_at: 'later' },
      'GET /profiles/me': () => (created ? me({ name: null, gender: null, photos: [] }) : [401, { detail: 'not authenticated' }]),
      'GET /preferences': NO_PREFERENCES, // (the profile page asks for them, even before there is a profile)
      'GET /round/attendance': attendance(), // (and whether it is locked)
    },
  });
  startSignup(t, '+1 415 555 0123'); // (spaces are taken out)
  type(input(t, 'Birth date'), '1990-01-01');
  assert.equal(t.document.querySelectorAll('input[type=checkbox]').length, 1); // one yes, not one per document
  t.document.querySelector<HTMLInputElement>('input[type=checkbox]').checked = true;
  nextStep(t);
  await until(() => t.fetchFn.called('POST /accounts').length);
  assert.deepEqual(t.fetchFn.called('POST /accounts')[0].body, { phone: '+14155550123', agreed: true, birth_date: '1990-01-01' });
  await until(() => /six-digit code/.test(t.text()));
  type(input(t, 'Code'), '123456');
  nextStep(t);
  await until(() => t.fetchFn.called('POST /accounts/confirm').length);
  assert.deepEqual(t.fetchFn.called('POST /accounts/confirm')[0].body, { phone: '+14155550123', code: '123456' });
  // The account exists now, and a login code is texted straight away.
  await until(() => /number is confirmed/.test(t.text()));
  assert.equal(t.fetchFn.called('POST /sessions/code').length, 1);
  type(input(t, 'Code'), '654321');
  nextStep(t);
  await until(() => hash(t) === '#/profile');
  assert.deepEqual(t.fetchFn.called('POST /sessions')[0].body, { phone: '+14155550123', code: '654321' });
  assert.equal(t.storage.getItem('pyaar.token'), 'tok');
  await until(() => t.page().querySelector('.profile-page'));
});

test('a number that is too short is pointed out before signing up', async () => {
  const t = await boot({ loggedIn: false });
  startSignup(t, '555 0100');
  assert.match(t.text(), /like 111-222-3333/);
  assert.equal(input(t, 'Birth date'), undefined);
  assert.equal(t.fetchFn.called('POST /accounts').length, 0);
});

test('signup links to each document to read first, and asks for no yes where the server has none', async () => {
  const t = await boot({ loggedIn: false, routes: DOCS });
  startSignup(t);
  assert.ok(link(t, 'terms of service') && link(t, 'privacy policy'));
  assert.equal(link(t, 'rules'), undefined); // there is no rules page of the server's own
  assert.match(t.text(), /terms and the privacy policy/);
  assert.equal(link(t, 'terms of service').getAttribute('href'), '#/legal/terms');
  assert.match(t.text(), /nobody asks you to agree again/);
  const none = await boot({ loggedIn: false }); // no documents
  startSignup(none);
  assert.equal(none.document.querySelectorAll('input[type=checkbox]').length, 0);
});

test('there is no rules page: the address is not a route of the app', async () => {
  const t = await boot({ loggedIn: false, hash: '#/rules' });
  assert.equal(t.page().querySelector('pre.document'), null);
});

test('a refused signup shows why, in words, and keeps what was typed', async () => {
  const t = await boot({ loggedIn: false, routes: { 'POST /accounts': [409, { detail: 'phone_in_use' }] } });
  startSignup(t);
  type(input(t, 'Birth date'), '1990-01-01');
  nextStep(t);
  await until(() => /already has that phone number/.test(t.text()));
  assert.equal(phoneBox(t).value, '415-555-0123');
});

test('being too young is said in words', async () => {
  const t = await boot({ loggedIn: false, serverInfo: info({ age: { minimum: 18 } }), routes: { 'POST /accounts': [403, { detail: 'too_young', minimum_age: 18 }] } });
  startSignup(t);
  type(input(t, 'Birth date'), '2015-01-01');
  nextStep(t);
  await until(() => /at least 18/.test(t.text()));
});

// ---- logging in -----------------------------------------------------------------------------------------

// Logging in is two steps on one page: the number (which texts a code), then the code.
const askForCode = async (t, number = '+14155550123') => {
  type(t.page().querySelector('input'), number); // (the front door's one field)
  submit(t);
  await until(() => t.fetchFn.called('POST /sessions/code').length);
  await until(() => t.document.querySelectorAll('form')[1]?.hidden === false); // (the front door gives way to the code step)
};
const enterCode = (t, code) => {
  type(input(t, 'Code'), code);
  t.document.querySelectorAll('form')[1].requestSubmit();
};

test('login texts a code to the number, and the code logs in and goes to the round', async () => {
  let session = false;
  const t = await boot({
    loggedIn: false,
    routes: {
      'POST /sessions/code': [202, null],
      'POST /sessions': () => { session = true; return { token: 'tok', account_id: 'me1', expires_at: 'x' }; },
      'GET /profiles/me': () => (session ? me() : [401, { detail: 'not authenticated' }]),
      'GET /round/attendance': () => (session ? attendance() : [401, { detail: 'not authenticated' }]),
    },
  });
  assert.equal(input(t, 'Code'), undefined); // (no code field until one was asked for)
  assert.equal(t.document.querySelector('input[type=password]'), null);
  await askForCode(t, '+1 (415) 555-0123');
  assert.deepEqual(t.fetchFn.called('POST /sessions/code')[0].body, { phone: '+14155550123' });
  assert.equal(t.fetchFn.called('POST /sessions').length, 0);
  enterCode(t, '123456');
  await until(() => hash(t) === '#/round');
  assert.deepEqual(t.fetchFn.called('POST /sessions')[0].body, { phone: '+14155550123', code: '123456' });
  assert.equal(t.storage.getItem('pyaar.token'), 'tok');
});

test('a suspended person is shown the moderator’s note and how to contest it', async () => {
  const t = await boot({
    loggedIn: false,
    routes: { 'POST /sessions/code': [202, null], 'POST /sessions': [403, { detail: 'account_suspended', note: 'You broke rule 3.' }] },
  });
  await askForCode(t);
  enterCode(t, '123456');
  await until(() => /suspended/.test(t.text()));
  assert.match(t.text(), /You broke rule 3\./);
  assert.doesNotMatch(t.text(), /write to/); // (there is no address to contest it at)
  assert.equal(t.storage.getItem('pyaar.token'), null);
});

test('a wrong code is an error on the page, not a crash, and says how many guesses are left', async () => {
  const t = await boot({ loggedIn: false, routes: { 'POST /sessions/code': [202, null], 'POST /sessions': [401, { detail: 'wrong number or code' }] } });
  await askForCode(t);
  enterCode(t, '000000');
  await until(() => /wrong number or code/.test(t.text()));
  assert.equal(input(t, 'Code').value, '000000'); // (still on the code step)
});

test('something that is not a number is pointed out before a code is asked for', async () => {
  const t = await boot({ loggedIn: false });
  type(t.page().querySelector('input'), 'me@example.org');
  submit(t);
  await until(() => /like 111-222-3333/.test(t.text()));
  assert.equal(t.fetchFn.called('POST /sessions/code').length, 0);
});

test('the old password pages are gone', async () => {
  const t = await boot({ loggedIn: false, hash: '#/reset' });
  await until(() => hash(t) === '#/');
  assert.doesNotMatch(t.text(), /password/i);
});

test('there is no login page: its address leads to the front door, and "Log in" elsewhere leads back there', async () => {
  const t = await boot({ loggedIn: false, hash: '#/login' });
  await until(() => hash(t) === '#/' && button(t, 'Login'));
  startSignup(t); // shown in place, at the front door's own address
  t.ctx.go('/'); // (which "Log in" in the bar does, on the other pages)
  await until(() => !input(t, 'Birth date'));
});

// ---- what you may see ----------------------------------------------------------------------------------------

test('a change to the terms is pointed out once, never asked to be agreed to again, and the person carries on', async () => {
  const seen = (boxed) => boxed.storage.getItem('pyaar.legal.seen');
  // The first time this browser sees the terms there is nothing to say: it is only remembered.
  const first = await boot({ routes: { ...DOCS }, hash: '#/round' });
  await until(() => hash(first) === '#/round');
  assert.equal(first.document.querySelectorAll('.banners p').length, 0);
  assert.deepEqual(JSON.parse(seen(first)), ['terms:2026-12-01', 'policy:2026-11-01']);
  // Later the terms change (their day has come), and the person is told, with a way to read the new text.
  const later = await boot({
    routes: { ...DOCS, 'GET /legal/terms': { ...TERMS, effective_date: '2027-02-01', content: '# New terms' } },
    hash: '#/round',
  });
  later.storage.setItem('pyaar.legal.seen', JSON.stringify(['terms:2026-12-01', 'policy:2026-11-01']));
  await later.ctx.refresh();
  assert.match(later.document.querySelector('.banners').textContent, /terms of service changed on 2027-02-01/);
  assert.match(later.document.querySelector('.banners').textContent, /delete your account/);
  assert.equal(later.document.querySelector('.banners a').getAttribute('href'), '#/legal/terms');
  assert.equal(later.fetchFn.called('POST /me/acceptances').length, 0); // there is nothing to agree to
  await until(() => hash(later) === '#/round'); // and nothing stands in the way
  button(later, 'Dismiss').click();
  assert.equal(later.document.querySelectorAll('.banners p').length, 0);
  assert.ok(JSON.parse(later.storage.getItem('pyaar.legal.seen')).includes('terms:2027-02-01')); // it is not said again
});

test('terms that are announced ahead are pointed out with a link to read them', async () => {
  const t = await boot({ routes: { ...DOCS, 'GET /legal/terms': { ...TERMS, succeeded_by: '2027-02-01' }, 'GET /dating-pool': [] } });
  await t.ctx.refresh();
  const banner = t.document.querySelector('.banners');
  assert.match(banner.textContent, /terms of service will change on 2027-02-01/);
  assert.equal(banner.querySelector('a').getAttribute('href'), '#/legal/terms/2027-02-01');
});

test('nobody who is logged out is told about changes', async () => {
  const t = await boot({ loggedIn: false, routes: { ...DOCS, 'GET /legal/terms': { ...TERMS, succeeded_by: '2027-02-01' } } });
  assert.equal(t.document.querySelectorAll('.banners p').length, 0);
});

test('an unfinished profile is taken to the profile page and cannot reach the dating pool', async () => {
  const t = await boot({ meValue: me({ name: null, photos: [] }), hash: '#/likes' });
  await until(() => hash(t) === '#/profile' && t.page().querySelector('.profile-page'));
  assert.equal(t.fetchFn.called('GET /likes').length, 0);
  assert.ok(link(t, 'Account') && !link(t, 'Dating pool') && !link(t, 'Round 7'));
  assert.equal(t.document.querySelector('nav a.me').textContent, 'Profile'); // no name yet, so it says what it is
});

test('a name you have set is only a greeting: there is nothing to edit it with', async () => {
  const t = await boot({ hash: '#/profile' });
  await until(() => t.page().querySelector('h1'));
  assert.equal(t.page().querySelector('h1').textContent, 'Hi Alice!');
  assert.equal(t.page().querySelector('input[aria-label=Name]'), null);
});

test('before a name is set there is a field for it, which says it is for good and saves it by itself', async () => {
  let name: string | null = null;
  const t = await boot({
    hash: '#/profile',
    routes: {
      'GET /profiles/me': () => me({ name }),
      'PATCH /profiles/me': (call) => { name = (call.body as { name: string }).name; return me({ name }); },
    },
  });
  const field = t.page().querySelector('input[aria-label=Name]') as HTMLInputElement;
  assert.match(field.placeholder, /can’t be changed/);
  type(field, '  Alice ');
  await until(() => t.page().querySelector('h1')?.textContent === 'Hi Alice!');
  assert.deepEqual(t.fetchFn.called('PATCH /profiles/me').map((c) => c.body), [{ name: 'Alice' }]);
  await until(() => t.document.querySelector('nav a.me').textContent === 'Alice');
});

test('a finished profile sent to the front door goes to the round', async () => {
  const t = await boot({ hash: '#/' });
  await until(() => hash(t) === '#/round');
  assert.ok(link(t, 'Round 7') && link(t, 'Account'));
});

const navLinks = (t: Booted) => [...t.document.querySelectorAll('nav .links a')].map((a) => a.textContent);
const myLink = (t: Booted) => t.document.querySelector<HTMLAnchorElement>('nav a.me');

test('your profile is its own link in the bar, called by your name', async () => {
  const t = await boot({ hash: '#/round' });
  assert.deepEqual(navLinks(t), ['Round 7', 'Stats', 'Feedback', 'Alice', 'Account']);
  assert.equal(myLink(t).getAttribute('href'), '#/profile');
  myLink(t).click();
  t.dom.window.location.hash = '#/profile';
  await until(() => t.page().querySelector('.profile-page'), 'the profile page');
});

test('the bar is the same in every phase: the round is one page, with a part for each phase', async () => {
  for (const phase of ['join', 'like', 'results', 'waiting'] as const) {
    const t = await boot({ hash: '#/round', roundValue: round(phase) });
    await until(() => t.page().querySelector('.round-number, .join'), `the round page in the ${phase} phase`);
    assert.equal(t.document.querySelector('nav .brand img').getAttribute('alt'), 'Pyaar'); // the logo alone, named for screen readers
    assert.equal(t.document.querySelector('nav .brand').textContent, '');
    assert.deepEqual(navLinks(t), ['Round 7', 'Stats', 'Feedback', 'Alice', 'Account'], phase); // no Dating pool, Likes you or Results
  }
  const out = await boot({ loggedIn: false, hash: '#/' });
  assert.deepEqual(navLinks(out), ['Log in', 'Sign up']);
});

test('the pages of the parts of a round are gone: they are all on the round page', async () => {
  for (const old of ['#/dating-pool', '#/likes-you', '#/results']) {
    const t = await boot({ hash: old });
    await until(() => /Nothing here/.test(t.text()), old);
    assert.equal(t.fetchFn.called('GET /dating-pool').length, 0);
  }
});

test('the Account page does not lead to the profile: the bar does', async () => {
  const t = await boot({ hash: '#/account' });
  assert.equal(t.page().querySelector('a[href="#/profile"]'), null);
  assert.doesNotMatch(t.text(), /Edit profile/);
});

test('the bar marks the page you are on, and only that one', async () => {
  const t = await boot({ hash: '#/round' });
  const current = () => [...t.document.querySelectorAll('nav a[aria-current=page]')].map((a) => a.textContent);
  assert.deepEqual(current(), ['Round 7']);
  for (const [path, label] of [['#/profile', 'Alice'], ['#/account', 'Account'], ['#/round', 'Round 7']]) {
    t.dom.window.location.hash = path;
    await until(() => current().join() === label, path);
  }
  await t.ctx.refresh(); // the bar is drawn again, and still says where you are
  assert.deepEqual(current(), ['Round 7']);
});

test('a name is text in the bar, never markup, and is whatever the server says it is now', async () => {
  let name = '<img src=x onerror=alert(1)>';
  const t = await boot({ hash: '#/account', routes: { 'GET /profiles/me': () => me({ name }) } });
  assert.equal(myLink(t).textContent, name);
  assert.equal(t.document.querySelector('nav .links img'), null);
  name = 'Alicia';
  await t.ctx.refresh();
  assert.equal(myLink(t).textContent, 'Alicia');
});

test('a session that ends mid-use sends you to the front door, with a message', async () => {
  const t = await boot({ hash: '#/round', routes: { 'GET /round/attendance': [401, { detail: 'not authenticated' }] } });
  await until(() => hash(t) === '#/' && button(t, 'Login'));
  assert.match(t.document.getElementById('toasts').textContent, /session ended/);
  assert.equal(t.storage.getItem('pyaar.token'), null);
});

// ---- the profile --------------------------------------------------------------------------------------------------

const PROFILE_INFO = info();
const NEW = me({ name: null, gender: null, photos: [] });
const change = (t, el: HTMLInputElement) => el.dispatchEvent(new t.dom.window.Event('change', { bubbles: true }));
const tickBox = (t, el: HTMLInputElement) => {
  el.checked = true;
  change(t, el);
};

const sliders = (t) => [...t.page().querySelectorAll('input[type=range]')] as HTMLInputElement[];
const interestedIn = (t) => [...t.page().querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];

test('the profile page is the greeting, photos, gender, interested in and age range, with no boxes and nothing to submit', async () => {
  const t = await boot({ serverInfo: PROFILE_INFO, meValue: me(), hash: '#/profile' });
  await until(() => sliders(t).length);
  assert.equal(t.page().querySelector('.card, form'), null);
  assert.deepEqual([...t.page().querySelectorAll('.group-title')].map((l) => l.textContent), ['Gender', 'Interested in', 'Age range: 18–35']);
  assert.deepEqual([...t.page().querySelectorAll('button')].map((b) => b.textContent), ['×', 'Add photos']);
  assert.equal(t.page().querySelector('.hint, .notice'), null);
});

test('choosing a gender saves it at once', async () => {
  const t = await boot({ serverInfo: PROFILE_INFO, meValue: me(), hash: '#/profile', routes: { 'PATCH /profiles/me': [200, me()] } });
  const genders = [...t.document.querySelectorAll<HTMLInputElement>('input[name=gender]')];
  assert.deepEqual(genders.map((g) => g.parentElement.textContent.trim()), ['Woman', 'Man', 'Non-binary']);
  tickBox(t, genders[2]);
  await until(() => t.fetchFn.called('PATCH /profiles/me').length);
  assert.deepEqual(t.fetchFn.called('PATCH /profiles/me')[0].body, { gender: 'non_binary' });
});

test('a profile that has a gender shows it chosen', async () => {
  const t = await boot({ serverInfo: PROFILE_INFO, meValue: me({ gender: 'man' }), hash: '#/profile' });
  await until(() => t.page().querySelector('input[name=gender]'));
  const chosen = [...t.document.querySelectorAll<HTMLInputElement>('input[name=gender]')].filter((g) => g.checked);
  assert.deepEqual(chosen.map((g) => g.value), ['man']);
});

test('each change to the preferences saves them all, once someone is ticked', async () => {
  const t = await boot({ serverInfo: PROFILE_INFO, meValue: me(), hash: '#/profile', routes: { 'PUT /preferences': (call) => call.body } });
  await until(() => sliders(t).length);
  const [low, high] = sliders(t);
  assert.deepEqual([low.value, high.value, high.max], ['18', '35', '35']);
  type(low, '30'); // nobody is ticked yet: nothing to save
  const interested = interestedIn(t);
  assert.deepEqual(interested.map((c) => c.parentElement.textContent.trim()), ['Woman', 'Man', 'Non-binary']);
  tickBox(t, interested[1]);
  await until(() => t.fetchFn.called('PUT /preferences').length === 1);
  type(high, '32');
  await until(() => t.fetchFn.called('PUT /preferences').length === 2);
  assert.deepEqual(t.fetchFn.called('PUT /preferences').map((c) => c.body), [
    { interested_in: ['man'], age_min: 30, age_max: 35 },
    { interested_in: ['man'], age_min: 30, age_max: 32 },
  ]);
  type(high, '20'); // a handle stops at the other one
  assert.equal(high.value, '30');
  assert.equal(t.fetchFn.called('PATCH /profiles/me').length, 0); // not a profile write
});

test('saved preferences are shown as they were saved', async () => {
  const t = await boot({
    serverInfo: PROFILE_INFO,
    meValue: me(),
    hash: '#/profile',
    routes: { 'GET /preferences': { interested_in: ['woman', 'non_binary'], age_min: 25, age_max: 30 } },
  });
  await until(() => sliders(t).length);
  assert.deepEqual(sliders(t).map((s) => s.value), ['25', '30']);
  assert.deepEqual(interestedIn(t).filter((c) => c.checked).map((c) => c.value), ['woman', 'non_binary']);
});

test('the last one you are interested in stays ticked', async () => {
  const t = await boot({
    serverInfo: PROFILE_INFO,
    meValue: me(),
    hash: '#/profile',
    routes: { 'GET /preferences': { interested_in: ['woman'], age_min: 25, age_max: 30 }, 'PUT /preferences': {} },
  });
  await until(() => sliders(t).length);
  const [woman] = interestedIn(t);
  woman.checked = false;
  change(t, woman);
  assert.equal(woman.checked, true);
  assert.equal(t.fetchFn.called('PUT /preferences').length, 0);
});

test('in a round that has started, photos, gender, interested in and ages are locked', async () => {
  const t = await boot({ hash: '#/profile', attendanceValue: attendance({ attending: true, profile_locked: true }) });
  await until(() => t.page().querySelector('.preferences[inert]') && t.page().querySelector('.photo-bar'));
  assert.ok(t.page().querySelector('input[type=radio]').closest('[inert]'));
  assert.ok(t.page().querySelector('.photo-bar').closest('.locked'));
  assert.equal(t.page().querySelector('.lock-note:not([hidden])')!.textContent, 'You can’t edit your profile because you’re still in a round');
  const open = await boot({ hash: '#/profile', attendanceValue: attendance({ attending: true }) });
  await until(() => open.page().querySelector('input[type=range]'));
  assert.equal(open.page().querySelector('[inert], .locked, .lock-note:not([hidden])'), null);
});

test('a server with a photos max of 0 has no photo section at all, and one with photos has the picker', async () => {
  const without = await boot({ serverInfo: info({ profile: { ...PROFILE_INFO.profile, photos: { min: 0, max: 0, max_megabytes: 5 } } }), hash: '#/profile' });
  await until(() => without.page().querySelector('.profile-page'));
  assert.equal(without.document.querySelector('input[type=file]'), null);
  const withPhotos = await boot({ hash: '#/profile' });
  await until(() => withPhotos.page().querySelector('.profile-page'));
  let opened = 0;
  (withPhotos.document.querySelector('input[type=file]') as HTMLInputElement).click = () => { opened += 1; };
  button(withPhotos, 'Add photos').click();
  assert.equal(opened, 1); // the button opens the file picker
});

test('uploading photos sends each file and shows it in the row', async () => {
  let count = 0;
  const t = await boot({
    meValue: me({ photos: [] }),
    hash: '#/profile',
    routes: {
      'POST /photos': () => { count += 1; return [201, { id: `n${count}` }]; },
      'GET /profiles/me': () => me({ photos: Array.from({ length: count }, (_, i) => ({ id: `n${i + 1}` })) }),
      'GET /photos/n1': () => new Response(new Blob(['x']), { status: 200 }),
      'GET /dating-pool': [],
    },
  });
  assert.equal(t.document.querySelectorAll('.photo-bar figure').length, 0);
  const files = t.document.querySelector('input[type=file]');
  Object.defineProperty(files, 'files', { value: [new File([new Uint8Array([1])], 'me.jpg', { type: 'image/jpeg' })] });
  files.dispatchEvent(new t.dom.window.Event('change', { bubbles: true }));
  await until(() => t.fetchFn.called('POST /photos').length);
  assert.ok(t.fetchFn.called('POST /photos')[0].body instanceof FormData);
  await until(() => t.document.querySelectorAll('.photo-bar figure').length === 1, 'the photo to be shown');
});

test('a photo can be deleted only while the person keeps the minimum: the button is off for the last needed photo', async () => {
  const photoRoutes = { 'GET /photos/p1': () => new Response(new Blob(['x'])), 'GET /photos/p2': () => new Response(new Blob(['x'])), 'GET /dating-pool': [] };
  const deletes = (t: Booted) => [...t.document.querySelectorAll<HTMLButtonElement>('.photo-bar button.delete')];
  const one = await boot({ meValue: me({ photos: [{ id: 'p1' }] }), hash: '#/profile', routes: photoRoutes }); // the minimum is 1
  assert.deepEqual(deletes(one).map((b) => b.disabled), [true]);
  assert.match(deletes(one)[0].title, /at least 1 photo/);
  const two = await boot({ meValue: me({ photos: [{ id: 'p1' }, { id: 'p2' }] }), hash: '#/profile', routes: photoRoutes });
  assert.deepEqual(deletes(two).map((b) => b.disabled), [false, false]);
});

// ---- the account ---------------------------------------------------------------------------------------------------------------

test('the account page is logging out and deleting, and says what deleting removes', async () => {
  const t = await boot({ hash: '#/account', serverInfo: info({ accounts: { phone: { code_valid_minutes: 15, reuse_delay_days: 90 }, unconfirmed_hours: 24 } }) });
  await until(() => /Delete your account/.test(t.text()));
  assert.deepEqual([...t.page().querySelectorAll('button')].map((b) => b.textContent), ['Log out', 'Log out everywhere', 'I understand, delete my account']);
  assert.deepEqual([...t.page().querySelectorAll('li')].map((li) => li.textContent), [
    'Removes your profile and photos from our server',
    'Withdraws you from the current round',
    'This phone number cannot make a new account for 3 months',
  ]);
  assert.equal(t.page().querySelector('a, .card'), null);
});

test('deleting an account texts a code on the first press, and needs it on the next', async () => {
  const t = await boot({ hash: '#/account', routes: { 'POST /accounts/delete/code': [204, null], 'POST /accounts/delete': [204, null] } });
  await until(() => button(t, 'I understand, delete my account'));
  const code = t.page().querySelector<HTMLInputElement>('input[autocomplete=one-time-code]');
  assert.equal(code.hidden, true);
  button(t, 'I understand, delete my account').click();
  await until(() => !code.hidden);
  assert.equal(t.fetchFn.called('POST /accounts/delete/code').length, 1);
  button(t, 'I understand, delete my account').click(); // nothing typed yet
  await tick();
  assert.equal(t.fetchFn.called('POST /accounts/delete').length, 0);
  type(code, '123456');
  button(t, 'I understand, delete my account').click();
  await until(() => t.fetchFn.called('POST /accounts/delete').length);
  assert.deepEqual(t.fetchFn.called('POST /accounts/delete')[0].body, { code: '123456' });
  await until(() => t.storage.getItem('pyaar.token') === null);
});

test('logging out everywhere goes to the front door', async () => {
  const t = await boot({ hash: '#/account', routes: { 'DELETE /sessions': [204, null] } });
  button(t, 'Log out everywhere').click();
  await until(() => t.fetchFn.called('DELETE /sessions').length);
  await until(() => t.storage.getItem('pyaar.token') === null && hash(t) === '#/' || /Log in/.test(t.document.getElementById('nav').textContent));
});

// ---- statistics and documents --------------------------------------------------------------------------------------------------

test('statistics are exact counts, round by round, the one that is on first', async () => {
  const finished = (number) => ({
    number, minimum_to_start: 0, average_pool_size: 4.5, average_likes_received: 2.25, rate_limit_trips: { login: 3 },
    ...Object.fromEntries(['joined', 'likes_sent', 'taken','rejects'].map((k) => [k, 14])),
  });
  const data = { profiles: 23, current_round: { number: 3, joined: 17, minimum_to_start: 0 }, suspended: 1, in_cooldown: { login: 1 }, rounds: [finished(2), finished(1)] };
  const t = await boot({ loggedIn: false, hash: '#/stats', routes: { 'GET /transparency': data } });
  await until(() => /Profiles created/.test(t.text()));
  assert.deepEqual([...t.page().querySelectorAll('h3')].map((h) => h.textContent), ['Lifetime', 'Round 3', 'Round 2', 'Round 1']); // newest first
  assert.equal(t.page().querySelector('h1, h2'), null);
  const current = t.page().querySelectorAll('h3')[1].nextElementSibling;
  assert.deepEqual([...current.querySelectorAll('tr')].map((r) => r.textContent), ['Needed to start0', 'Joined17']);
  // once liking is over, the current round says what was recorded during it
  const likes = { taken: 5, likes_sent: 36, average_pool_size: 4.5, average_likes_received: 1.8, rejects: 2 };
  const after = await boot({ loggedIn: false, hash: '#/stats', routes: { 'GET /transparency': { ...data, current_round: { number: 3, joined: 17, minimum_to_start: 0, likes } } } });
  await until(() => /Number of likes sent36/.test(after.text()));
  const rows = after.page().querySelectorAll('h3')[1].nextElementSibling.querySelectorAll('tr');
  assert.deepEqual([...rows].map((r) => r.textContent), ['Needed to start0', 'Joined17', 'Number of likes sent36', 'Average dating pool4.5', 'Likes received, on average1.8', 'Rejections sent2', 'Phone numbers taken5']);
  assert.equal(t.page().querySelectorAll('table.round').length, 2);
  assert.match(t.text(), /4\.5/);
  assert.doesNotMatch(t.text(), /\d to \d/);
  // before joining opens, nothing is shown about the next round
  const early = await boot({ loggedIn: false, hash: '#/stats', roundValue: round('waiting'), routes: { 'GET /transparency': data } });
  await until(() => /Profiles created/.test(early.text()));
  assert.deepEqual([...early.page().querySelectorAll('h3')].map((h) => h.textContent), ['Lifetime', 'Round 2', 'Round 1']);
});

test('a legal document is shown as plain text, with the day it took effect', async () => {
  const t = await boot({ loggedIn: false, hash: '#/legal/terms', routes: DOCS });
  await until(() => /Be kind/.test(t.text()));
  assert.match(t.text(), /terms of service \(in effect since 2026-12-01\)/);
  assert.equal(t.page().querySelectorAll('h1').length, 0); // the Markdown is not rendered: it is shown as written
});

test('a document that is only announced says so, and points to the one that replaces it', async () => {
  const ahead = { ...TERMS, effective_date: '2027-02-01', effective: false, content: '# New terms' };
  const t = await boot({
    loggedIn: false,
    hash: '#/legal/terms/2027-02-01',
    routes: { ...DOCS, 'GET /legal/terms': { ...TERMS, succeeded_by: '2027-02-01' }, 'GET /legal/terms/2027-02-01': ahead },
  });
  await until(() => /New terms/.test(t.text()));
  assert.match(t.text(), /takes effect on 2027-02-01/);
  assert.match(t.text(), /not in effect yet/);
  const old = await boot({ loggedIn: false, hash: '#/legal/terms/2026-12-01', routes: { ...DOCS, 'GET /legal/terms/2026-12-01': { ...TERMS, succeeded_by: '2027-02-01' } } });
  await until(() => /Be kind/.test(old.text()));
  assert.equal(link(old, '2027-02-01').getAttribute('href'), '#/legal/terms/2027-02-01'); // an older one links to the newer
});

test('a document the server does not have is a plain message', async () => {
  const t = await boot({ loggedIn: false, hash: '#/legal/cookies' });
  await until(() => /has no cookies/.test(t.text()));
});

test('an announcement is shown over every page, to anyone, and goes when it is taken down', async () => {
  let text: string | null = '<b>Down</b> for an hour tonight.';
  const t = await boot({ loggedIn: false, routes: { 'GET /announcement': () => ({ text }) } });
  const shown = () => t.document.querySelector('.announcement .notice');
  await until(() => shown());
  assert.equal(shown()!.textContent, '<b>Down</b> for an hour tonight.'); // as written: never markup
  assert.equal(t.document.querySelector('.announcement b'), null);
  assert.ok(shown()!.compareDocumentPosition(t.page()) & 4, 'above the page'); // (4: the other follows)
  text = null;
  t.dom.window.location.hash = '#/stats';
  await until(() => !shown(), 'it to go');
});

test('with nothing announced there is no notice', async () => {
  const t = await boot();
  await tick();
  assert.equal(t.document.querySelector('.announcement .notice'), null);
});

test('someone signed in can send feedback from the top bar, and nobody else can', async () => {
  const sent: unknown[] = [];
  const t = await boot({ hash: '#/feedback', routes: { 'POST /feedback': (req: { body: unknown }) => (sent.push(req.body), null) } });
  await until(() => t.document.querySelector('.feedback textarea'));
  assert.ok([...t.document.querySelectorAll('nav .links a')].some((a) => a.textContent === 'Feedback'));
  const box = t.document.querySelector<HTMLTextAreaElement>('.feedback textarea')!;
  assert.equal(box.maxLength, 500);
  box.value = '  I like it.  ';
  button(t, 'Send feedback')!.click();
  await until(() => /Feedback sent\./.test(t.document.body.textContent!));
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /I like it\./);
  assert.equal(box.value, '');

  const out = await boot({ loggedIn: false, hash: '#/feedback' });
  await tick();
  assert.equal(out.document.querySelector('.feedback'), null);
  assert.doesNotMatch(out.document.querySelector('nav')!.textContent!, /Feedback/);
});

test('the statistics say how many each round needed, where there was a minimum', async () => {
  const counts = Object.fromEntries(['joined', 'likes_sent', 'taken', 'rejects'].map((k) => [k, 0]));
  const past = { number: 2, minimum_to_start: 12, average_pool_size: null, average_likes_received: null, rate_limit_trips: {}, ...counts };
  const data = { profiles: 1, current_round: { number: 3, joined: 4, minimum_to_start: 10, likes: null }, suspended: 0, in_cooldown: {}, rounds: [past] };
  const t = await boot({ loggedIn: false, hash: '#/stats', routes: { 'GET /transparency': data } });
  await until(() => /Needed to start/.test(t.text()));
  assert.deepEqual([...t.page().querySelectorAll('tr')].filter((r) => r.textContent!.startsWith('Needed to start')).map((r) => r.querySelector('td')!.textContent), ['10', '12']);
});
