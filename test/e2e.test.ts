// The real client code, in a simulated browser, against a REAL server over HTTP. It runs only when pointed at one:
//
//   PYAAR_E2E_URL=http://127.0.0.1:8000 PYAAR_E2E_ACCOUNTS=accounts.json PYAAR_E2E_MODERATOR='moderator password' npm run test:e2e
//
// The accounts are already registered and confirmed, each with a phone number and a login code that always works (made by
// `pyaar-server test-accounts`: this tests the client, not signup, which needs texts). The server has to run on a clock that is fast: a round
// takes days. pyaar-server's own tests start one, and run this for you; its phases last seconds, and the test waits for each.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Api } from '../ts/api.js';
import { createApp } from '../ts/app.js';
import { formatPhone } from '../ts/wording.js';
import { memoryStorage, newDom, until } from './helpers.js';

const URL_ = process.env.PYAAR_E2E_URL;
const accounts = process.env.PYAAR_E2E_ACCOUNTS ? JSON.parse(readFileSync(process.env.PYAAR_E2E_ACCOUNTS, 'utf8')) : [];
const skip = !URL_ || accounts.length < 5 ? 'set PYAAR_E2E_URL and PYAAR_E2E_ACCOUNTS (5 accounts) to run against a real server' : false;

const jpeg = () => {
  const jfif = Uint8Array.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const scan = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, jfif.length + 2, ...jfif, ...scan]);
};

async function open({ hash = '#/' } = {}) {
  const dom = newDom('http://localhost/app/');
  const doc = dom.window.document;
  const api = new Api({ base: URL_, storage: memoryStorage(), fetchFn: (...args) => fetch(...args) });
  const app = createApp({ api, root: doc.getElementById('app'), nav: doc.getElementById('nav'), toasts: doc.getElementById('toasts'), win: dom.window as unknown as Window });
  dom.window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 10));
  await app.start();
  const text = () => doc.getElementById('app').textContent;
  const button = (label) => [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
  const field = (label) => [...doc.querySelectorAll('label.field')].find((l) => l.querySelector('.label')?.textContent.startsWith(label))?.querySelector('input, textarea, select');
  const type = (el, value) => {
    el.value = value;
    el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  // Go to a page, or read it again if that is the one that is showing (a change of hash is how the app navigates; the same hash is not one).
  const go = (to: string) => {
    if (dom.window.location.hash === to) void app.route();
    else dom.window.location.hash = to;
  };
  return { dom, doc, api, app, text, button, field, type, go, hash: () => dom.window.location.hash };
}

// Log in through the page, as a person does: the number, then the code texted to it (the test accounts have a code that always works).
async function logInThroughThePage(ui: Awaited<ReturnType<typeof open>>, account: { phone: string; code: string }) {
  ui.type(ui.doc.querySelector('input[type=tel]'), account.phone); // (the front door's one field)
  ui.doc.querySelector('form')!.requestSubmit();
  await until(() => ui.doc.querySelectorAll('form')[1]?.hidden === false, 'the code field, once a code was asked for');
  ui.type(ui.doc.querySelector('input[aria-label=Code]'), account.code);
  ui.doc.querySelectorAll('form')[1]!.requestSubmit();
}

// A person driven through the API alone, as the other side of the conversation.
async function person(account) {
  const api = new Api({ base: URL_, storage: memoryStorage(), fetchFn: (...args) => fetch(...args) });
  await api.login(account.phone, account.code);
  await api.me(); // (nothing to agree to again: the test accounts agreed when they were made)
  return api;
}

// Wait for the round to be in a phase (it moves on by itself, on the server's clock).
async function inPhase(api: Api, phase: string, seconds = 90) {
  const until_ = Date.now() + seconds * 1000;
  for (;;) {
    const now = await api.round();
    if (now.phase === phase) return now;
    if (Date.now() > until_) throw new Error(`the round never reached ${phase}: it is ${now.phase}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

test('a whole round through the real client: profile, joining, likes, taking numbers, contacts', { skip }, async () => {
  const [a, b, c, d] = accounts;
  const people = await Promise.all([person(b), person(c), person(d)]);
  const info = await people[0].info();
  const names = ['Bee', 'Cy', 'Dee'];
  for (const [i, api] of people.entries()) {
    await api.patchProfile({ name: names[i], gender: 'woman' });
    await api.putPreferences({ interested_in: ['woman', 'man', 'non_binary'], age_min: 18, age_max: 99 }); // (everyone is open to everyone)
    for (let n = 0; n < Math.max(1, info.profile.photos.min); n++) await api.addPhoto(new File([jpeg()], 'p.jpg', { type: 'image/jpeg' }));
  }

  // A logs in through the page, and is taken to a profile that has to be finished
  const ui = await open();
  await logInThroughThePage(ui, a);
  await until(() => ui.hash() === '#/profile' && ui.doc.querySelector('input[aria-label=Name]'), 'the profile page for a new account');
  assert.ok(ui.api.token, 'the token is kept');
  assert.equal(ui.doc.querySelector('nav').textContent.includes('Dating pool'), false, 'no dating pool until the profile is finished');

  // and fills it in: a name and a gender
  ui.type(ui.doc.querySelector('input[aria-label=Name]'), 'Ay'); // (every change saves itself)
  const woman = ui.doc.querySelector<HTMLInputElement>('input[name=gender][value=woman]');
  woman.checked = true;
  woman.dispatchEvent(new ui.dom.window.Event('change', { bubbles: true }));
  await until(() => /Hi Ay!/.test(ui.text()), 'the greeting, once the name is saved');
  assert.equal((await ui.api.me()).name, 'Ay');

  // and says whom they would like to meet: everyone, at every age
  await until(() => ui.doc.querySelector('input[type=range]'), 'the preferences');
  for (const box of ui.doc.querySelectorAll<HTMLInputElement>('input[name=interested]')) {
    box.checked = true;
    box.dispatchEvent(new ui.dom.window.Event('change', { bubbles: true }));
  }
  for (let tries = 0; (await ui.api.preferences()).interested_in.length < 3 && tries < 100; tries++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual((await ui.api.preferences()).interested_in.sort(), ['man', 'non_binary', 'woman']);
  // The page's age slider ends at 35, and test accounts are older than that: widen it here, so that they can be dealt.
  await ui.api.putPreferences({ interested_in: ['woman', 'man', 'non_binary'], age_min: 18, age_max: 99 });
  ui.go('#/account');
  await until(() => ui.text().includes('Delete your account'), 'the account page');
  ui.go('#/profile');
  await until(() => ui.doc.querySelector('input[type=file]'), 'the profile page again');

  // then the photos
  const picker = ui.doc.querySelector('input[type=file]');
  const photos = Math.max(1, info.profile.photos.min);
  Object.defineProperty(picker, 'files', { value: Array.from({ length: photos }, () => new File([jpeg()], 'ay.jpg', { type: 'image/jpeg' })) });
  picker.dispatchEvent(new ui.dom.window.Event('change', { bubbles: true }));
  await until(() => ui.doc.querySelectorAll('.photo-bar figure').length === photos, 'the photos to be shown');

  // the round page: not yet open for joining, then joining through the page
  ui.go('#/round');
  await until(() => /^Round \d+/.test(ui.doc.querySelector('.round-number, .join .round-status')?.textContent ?? ''), 'the round page, numbered'); // (the server's clock is fast, so what it says in relative time means nothing here)
  await inPhase(ui.api, 'join');
  ui.go('#/round');
  await until(() => ui.button('Join this round'), 'a button to join, once joining has opened', 20000);
  ui.button('Join this round').click();
  await until(() => /You’ve joined Round \d+!/.test(ui.text()), 'the page to say so');
  assert.equal((await ui.api.attendance()).attending, true);
  for (const api of people) await api.joinRound();
  assert.equal(await ui.api.round().then((r) => r.opened), null, 'it is not known yet whether the round opens');

  // like: the pools are dealt, and Ay's is a grid of photos with no names
  await inPhase(ui.api, 'like');
  ui.go('#/round');
  const tiles = () => [...ui.doc.querySelectorAll<HTMLElement>('.tile')];
  await until(() => tiles().length >= info.rounds.pool.min, 'the dating pool', 15000);
  assert.equal(tiles()[0]!.textContent, ''); // nothing under a photo: names are not known
  const img = await until(() => ui.doc.querySelector('.tile .frame img[src^="blob:"]'), 'a photo in the grid, fetched with the token and shown from a blob');
  assert.ok(img);
  const pool = await ui.api.datingPool();
  assert.equal(tiles().length, pool.length);

  // Ay likes the first person in the pool, through the page
  ui.doc.querySelector<HTMLButtonElement>('.tile .photo-button')!.click();
  await until(() => ui.doc.querySelector('.like-form textarea'), 'the card, with a form to like');
  assert.equal(ui.doc.querySelector('.profile h3'), null, 'nobody’s name is shown');
  ui.type(ui.doc.querySelector('.like-form textarea'), 'Hello from Ay.');
  ui.button('Send message')!.click();
  await until(() => ui.doc.querySelector('.answer'), 'the like to be sent');
  const sent = await ui.api.likes();
  assert.deepEqual(sent.map((l) => [l.profile_id, l.text, l.taken]), [[pool[0], 'Hello from Ay.', false]]);

  // everyone in Ay's pool who has Ay in theirs (everyone does: a pool is symmetric) likes Ay, through the API
  const others = new Map<string, { api: Api; account: { phone: string } }>();
  for (const [i, api] of people.entries()) others.set((await api.me()).id, { api, account: [b, c, d][i] });
  const ay = (await ui.api.me()).id;
  const likers: string[] = [];
  for (const id of pool) {
    const { api } = others.get(id)!;
    assert.ok((await api.datingPool()).includes(ay), 'a dating pool is symmetric');
    await api.like(ay, `Hello from ${id.slice(0, 4)}.`);
    likers.push(id);
  }
  assert.ok(likers.length >= 1, 'somebody liked Ay');

  // results: the likes are shown, and Ay takes the number of the first liker through the page
  await inPhase(ui.api, 'results');
  ui.go('#/round');
  await until(() => /Take \d+ phone numbers? before /.test(ui.text()) && tiles().length === likers.length, 'the people who liked Ay', 15000);
  const received = await ui.api.likesYou();
  assert.deepEqual(received.map((l) => l.profile_id).sort(), [...likers].sort());
  assert.ok(received.every((l) => l.taken === false));
  ui.doc.querySelector<HTMLButtonElement>('.tile .photo-button')!.click();
  await until(() => ui.button('Take their number'), 'the card with a button to take their number');
  assert.match(ui.doc.querySelector('.likes-you-note')!.textContent, /Hello from/);
  const taken = received[0]!.profile_id;
  ui.button('Take their number')!.click();
  await until(() => ui.doc.querySelector('.took-number'), 'the number to be shown');
  const number = others.get(taken)!.account.phone;
  assert.ok(ui.doc.querySelector('.took-number')!.textContent.includes(formatPhone(number)), 'the number of the one Ay took');
  assert.equal((await ui.api.likesYou()).find((l) => l.profile_id === taken)!.taken, true);
  assert.deepEqual((await ui.api.contacts()).map((c) => c.profile_id), [taken]);
  assert.equal((await ui.api.attendance()).takes_left, info.rounds.takes - 1);
  // the one who liked is told straight away, with Ay's name and not the number
  const told = (await others.get(taken)!.api.likes()).find((l) => l.profile_id === ay)!;
  assert.deepEqual([told.taken, told.name], [true, 'Ay']);
  // the one Ay liked takes Ay's number, from the other side
  await others.get(pool[0]!)!.api.take(ay);

  // closed: until joining next opens, the round page keeps the number Ay took, behind a button
  await inPhase(ui.api, 'waiting');
  ui.go('#/round');
  await until(() => ui.button('Forgot a phone number?'), 'the button for the numbers');
  ui.button('Forgot a phone number?')!.click();
  assert.match(ui.doc.querySelector('nav .links a')!.textContent!, /^Round \d+$/); // (the bar has no other page for them)
  assert.equal(ui.doc.querySelectorAll('.contact-list li').length, 1);
  assert.ok(ui.doc.querySelector('.contact-list')!.textContent.includes(formatPhone(number)), 'the number of the one Ay took');
  assert.ok(['Bee', 'Cy', 'Dee'].some((name) => ui.doc.querySelector('.contact-list')!.textContent.includes(name)), 'and their name');
  assert.equal(ui.button('Take their number'), undefined);
});

test('the account page logs out, and a suspended account sees the note', { skip: skip || !process.env.PYAAR_E2E_MODERATOR }, async () => {
  const [, , , , e] = accounts;
  const ui = await open();
  await logInThroughThePage(ui, e);
  await until(() => ui.api.token, 'a login');
  const moderator = await fetch(`${URL_}/moderation/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: process.env.PYAAR_E2E_MODERATOR }) }).then((r) => r.json());
  const headers = { Authorization: `Bearer ${moderator.token}`, 'content-type': 'application/json' };
  const found = await fetch(`${URL_}/moderation/accounts?phone=${encodeURIComponent(e.phone)}`, { headers }).then((r) => r.json());
  await fetch(`${URL_}/moderation/accounts/${found.id}/suspension`, { method: 'POST', headers, body: JSON.stringify({ note: 'Suspended by the end-to-end test.' }) });
  try {
    ui.dom.window.location.hash = '#/account';
    await until(() => ui.doc.querySelector('nav').textContent.includes('Log in') || /session ended/.test(ui.doc.getElementById('toasts').textContent) || ui.hash() === '#/', 'the suspended session to end', 5000).catch(() => {});
    const again = await open();
    await logInThroughThePage(again, e);
    await until(() => /suspended/.test(again.text()), 'the suspension notice');
    assert.match(again.text(), /Suspended by the end-to-end test\./);
    assert.equal(again.api.token, null);
  } finally {
    await fetch(`${URL_}/moderation/accounts/${found.id}/suspension`, { method: 'DELETE', headers });
  }
});
