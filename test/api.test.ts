import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Api, ApiError, compatible } from '../ts/api.js';
import { fakeFetch, memoryStorage, newDom, reply } from './helpers.js';

const make = (routes, { token = null } = {}) => {
  const storage = memoryStorage();
  if (token) storage.setItem('pyaar.token', token);
  const fetchFn = fakeFetch(routes);
  return { api: new Api({ base: '', storage, fetchFn }), fetchFn, storage };
};

test('login keeps the token and later requests send it', async () => {
  const { api, fetchFn, storage } = make({ 'POST /sessions': { token: 'abc', account_id: 'x', expires_at: 'soon' }, 'GET /profiles/me': { id: 'x' } });
  await api.login('+14155550123', '123456');
  assert.equal(storage.getItem('pyaar.token'), 'abc');
  await api.me();
  assert.equal(fetchFn.called('GET /profiles/me')[0].headers.Authorization, 'Bearer abc');
  assert.equal(fetchFn.called('POST /sessions')[0].headers.Authorization, undefined); // login sends none
  assert.deepEqual(fetchFn.called('POST /sessions')[0].body, { phone: '+14155550123', code: '123456' });
});

test('public routes never send the token', async () => {
  const { api, fetchFn } = make({ 'GET /server': {}, 'GET /rules': {}, 'GET /legal/terms': {}, 'POST /sessions/code': [202, null], 'POST /accounts/resend': [202, null] }, { token: 'secret' });
  await api.info();
  await api.legal('terms');
  await api.askLoginCode('+14155550123');
  await api.resend('+14155550123');
  assert.ok(fetchFn.calls.every((c) => c.headers.Authorization === undefined));
  assert.deepEqual(fetchFn.called('POST /sessions/code')[0].body, { phone: '+14155550123' });
});

test('info reads who the server is and what it requires, from their two routes, as one object', async () => {
  const { api, fetchFn } = make({ 'GET /server': { api_version: '0.1.0' }, 'GET /rules': { age: { minimum: 18 } } });
  assert.deepEqual(await api.info(), { api_version: '0.1.0', age: { minimum: 18 } });
  assert.equal(fetchFn.called('GET /server').length, 1);
  assert.equal(fetchFn.called('GET /rules').length, 1);
});

test('signup sends one yes, and the birth date every account has', async () => {
  const { api, fetchFn } = make({ 'POST /accounts': [201, { id: 'x' }] });
  await api.signup({ phone: '+14155550123', birthDate: '1990-01-01', agreed: true });
  assert.deepEqual(fetchFn.calls[0].body, { phone: '+14155550123', birth_date: '1990-01-01', agreed: true });
});

test('a document is asked for by name, and by its effective date to read one that is still ahead', async () => {
  const { api, fetchFn } = make({ 'GET /legal/terms': {}, 'GET /legal/terms/2027-02-01': {} });
  await api.legal('terms');
  await api.legal('terms', '2027-02-01');
  assert.deepEqual(fetchFn.calls.map((c) => c.path), ['/legal/terms', '/legal/terms/2027-02-01']);
});

test('an error carries its status, code, whole body and retry-after', async () => {
  const { api } = make({ 'POST /sessions': [429, { detail: 'rate_limited', retry_after: 90 }, { 'retry-after': '90' }], 'POST /accounts': [409, { detail: 'phone_in_use', note: 'x' }] });
  await assert.rejects(() => api.login('a', 'b'), (e) => e instanceof ApiError && e.status === 429 && e.retryAfter === 90 && e.detail === 'rate_limited');
  await assert.rejects(() => api.signup({ phone: 'a', birthDate: '1990-01-01', agreed: true }), (e: any) => e.status === 409 && e.body.note === 'x');
});

test('validation errors are described without the input', async () => {
  const { api } = make({ 'POST /accounts': [422, { detail: [{ loc: ['body', 'phone'], msg: 'String should match pattern', type: 'x' }] }] });
  await assert.rejects(() => api.signup({ phone: 'x', birthDate: '1990-01-01', agreed: false }), (e: any) => e.detail === 'phone: String should match pattern');
});

test('a server that cannot be reached is status 0', async () => {
  const api = new Api({ base: '', storage: memoryStorage(), fetchFn: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(() => api.info(), (e: any) => e.status === 0 && e.detail === 'unreachable');
});

test('a 401 on a logged-in request forgets the token and says so', async () => {
  const { api, storage } = make({ 'GET /profiles/me': [401, { detail: 'not authenticated' }] }, { token: 'old' });
  let ended = 0;
  api.onSessionEnded = () => ended++;
  await assert.rejects(() => api.me());
  assert.equal(storage.getItem('pyaar.token'), null);
  assert.equal(ended, 1);
});

test('a wrong password at login is not a session ending', async () => {
  const { api } = make({ 'POST /sessions': [401, { detail: 'wrong email or password' }] });
  let ended = 0;
  api.onSessionEnded = () => ended++;
  await assert.rejects(() => api.login('a', 'b'));
  assert.equal(ended, 0);
});

test('empty responses are null, and logging out forgets the token even if the request fails', async () => {
  const { api, storage } = make({ 'DELETE /sessions/current': () => [500, { detail: 'oops' }], 'POST /accounts/resend': [202, null] }, { token: 't' });
  assert.equal(await api.resend('a@example.org'), null);
  await assert.rejects(() => api.logout());
  assert.equal(storage.getItem('pyaar.token'), null);
});

test('a photo is fetched with the token and shown from a blob, once', async () => {
  newDom();
  const { api, fetchFn } = make({ 'GET /photos/p1': () => new Response(new Blob(['jpeg'], { type: 'image/jpeg' })) }, { token: 'tok' });
  const first = await api.photoURL('p1'); // by the photo's id: the path follows from it
  const second = await api.photoURL('p1');
  assert.ok(first.startsWith('blob:') && first === second);
  assert.equal(fetchFn.called('GET /photos/p1').length, 1);
  assert.equal(fetchFn.calls[0].headers.Authorization, 'Bearer tok');
});

test('a selfie-pose video is fetched by the id of the profile it belongs to, with the token', async () => {
  newDom();
  const { api, fetchFn } = make({ 'GET /selfie-pose/abc': () => new Response(new Blob(['v'], { type: 'video/webm' })) }, { token: 'tok' });
  assert.ok((await api.selfiePoseURL('abc')).startsWith('blob:'));
  assert.equal(fetchFn.called('GET /selfie-pose/abc').length, 1);
  assert.equal(fetchFn.calls[0].headers.Authorization, 'Bearer tok');
});

test('uploading a photo sends a form with the file', async () => {
  const { api, fetchFn } = make({ 'POST /photos': [201, { id: 'p' }] }, { token: 't' });
  await api.addPhoto(new File([new Uint8Array([1, 2, 3])], 'me.jpg', { type: 'image/jpeg' }));
  const body = fetchFn.calls[0].body;
  assert.ok(body instanceof FormData && (body.get('file') as File).name === 'me.jpg');
  assert.equal(fetchFn.calls[0].headers['Content-Type'], undefined); // the browser sets the boundary
});

test('a like is a few words to someone in your pool, and sends nothing else', async () => {
  const { api, fetchFn } = make({ 'POST /like': [204, null] }, { token: 't' });
  assert.equal(await api.like('x', 'I love hills too.'), null);
  assert.deepEqual(fetchFn.calls[0].body, { profile_id: 'x', text: 'I love hills too.' });
});

test('a number is taken with a post by who it is from, with no body, and gives the contact', async () => {
  const contact = { profile_id: 'b/1', name: 'Bee', phone: '+14155550123' };
  const { api, fetchFn } = make({ 'POST /likes-you/b%2F1/take': contact }, { token: 't' });
  assert.deepEqual(await api.take('b/1'), contact);
  assert.deepEqual(fetchFn.calls.map((c) => c.key), ['POST /likes-you/b%2F1/take']);
  assert.equal(fetchFn.calls[0].body, undefined);
  assert.equal('decide' in api || 'undecide' in api || 'takeResults' in api, false);
});

test('the round is public, and joining and leaving are one path', async () => {
  const { api, fetchFn } = make({ 'GET /round': { phase: 'join' }, 'GET /round/attendance': {}, 'PUT /round/attendance': [204, null], 'DELETE /round/attendance': [204, null] }, { token: 't' });
  await api.round();
  assert.equal(fetchFn.calls[0].headers.Authorization, undefined);
  await api.attendance();
  await api.joinRound();
  await api.leaveRound();
  assert.deepEqual(fetchFn.calls.map((c) => c.key), ['GET /round', 'GET /round/attendance', 'PUT /round/attendance', 'DELETE /round/attendance']);
});

test('the phone number can be read, and there is no way to change it', async () => {
  const { api, fetchFn } = make({ 'GET /phone': { number: '+14155550123' } }, { token: 't' });
  assert.deepEqual(await api.phone(), { number: '+14155550123' });
  assert.deepEqual(fetchFn.calls.map((c) => c.key), ['GET /phone']);
  assert.equal('changePhone' in api || 'verifyPhone' in api, false);
});

test('deleting an account asks for a code first, and the code is what deletes it', async () => {
  const { api, fetchFn } = make({ 'POST /accounts/delete/code': [204, null], 'POST /accounts/delete': [204, null] }, { token: 't' });
  await api.askDeleteCode();
  await api.deleteAccount('123456');
  assert.deepEqual(fetchFn.calls.map((c) => c.key), ['POST /accounts/delete/code', 'POST /accounts/delete']);
  assert.deepEqual(fetchFn.calls[1].body, { code: '123456' });
  assert.equal(api.token, null);
});

test('the numbers taken are listed, and rejects are listed, made and taken back', async () => {
  const contacts = [{ profile_id: 'b', name: 'Bee', phone: '+14155550123' }];
  const { api, fetchFn } = make({ 'GET /contacts': contacts, 'GET /reject': ['x'], 'POST /reject': [204, null], 'DELETE /reject/x': [204, null], 'GET /likes': [] }, { token: 't' });
  assert.deepEqual(await api.contacts(), contacts);
  assert.deepEqual(await api.rejects(), ['x']);
  await api.reject('x');
  await api.unreject('x');
  assert.deepEqual(await api.likes(), []);
  assert.deepEqual(fetchFn.calls.map((c) => c.key), ['GET /contacts', 'GET /reject', 'POST /reject', 'DELETE /reject/x', 'GET /likes']);
});

test('a like is sent by profile id and taken back by deleting it', async () => {
  const { api, fetchFn } = make({ 'POST /like': [204, null], 'DELETE /like/b%2F1': [204, null] }, { token: 't' });
  await api.like('b', 'Hello.');
  await api.unlike('b/1');
  assert.deepEqual(fetchFn.calls.map((c) => c.key), ['POST /like', 'DELETE /like/b%2F1']);
  assert.deepEqual(fetchFn.calls[0].body, { profile_id: 'b', text: 'Hello.' });
});

test('a profile is read by its id, and several are read together in the order asked, leaving out anyone who is gone', async () => {
  const known = { a: { id: 'a', name: 'Ann' }, c: { id: 'c', name: 'Cy' } };
  const { api, fetchFn } = make({ 'GET /profiles/:id': (call) => known[call.path.split('/').pop()] ?? [404, { detail: 'not found' }] }, { token: 't' });
  assert.deepEqual(await api.profile('a'), known.a);
  assert.deepEqual((await api.profiles(['c', 'b', 'a'])).map((p) => p.name), ['Cy', 'Ann']); // b is gone: no error, just not there
  assert.equal(fetchFn.called('GET /profiles/b').length, 1);
  await assert.rejects(api.profile('b'), (e: ApiError) => e.status === 404);
});

test('a profile that fails for any other reason fails the whole read', async () => {
  const { api } = make({ 'GET /profiles/:id': [500, { detail: 'oops' }] }, { token: 't' });
  await assert.rejects(api.profiles(['a']), (e: ApiError) => e.status === 500);
});

test('rejecting names who, in the body', async () => {
  const { api, fetchFn } = make({ 'POST /reject': [204, null] }, { token: 't' });
  await api.reject('x');
  assert.deepEqual(fetchFn.calls[0].body, { profile_id: 'x' });
});

test('deleting an account and logging out everywhere clear the token', async () => {
  const { api, storage } = make({ 'POST /accounts/delete': [204, null], 'DELETE /sessions': [204, null] }, { token: 't' });
  await api.deleteAccount('pw');
  assert.equal(storage.getItem('pyaar.token'), null);
  storage.setItem('pyaar.token', 't');
  await api.logoutEverywhere();
  assert.equal(storage.getItem('pyaar.token'), null);
});

test('compatibility compares major and minor of the spec version', () => {
  assert.equal(compatible({ api_version: '0.1.0' }), true);
  assert.equal(compatible({ api_version: '0.1.9' }), true);
  assert.equal(compatible({ api_version: '0.2.0' }), false);
  assert.equal(compatible({ api_version: '1.2.0' }), false);
});
