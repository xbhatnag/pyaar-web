// The selfie-pose video: asking for a pose, recording in the page (never choosing a file), sending it once, and seeing other
// people's in their profile. The camera and the recorder are stand-ins: jsdom has neither.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD, INFO, attendance, boot, directory, info, me, round, tick, until, type Booted } from './helpers.js';

const POSE = 'Touch your nose with one finger.';
const SAVED = { pose: POSE, recorded_at: '2026-12-21T10:00:30Z' };
const CHALLENGE = { pose: POSE, expires_at: '2026-12-21T10:01:00Z' };

// (a short timeout: a page left in the middle of a take keeps its clock until it runs out)
const SELFIE = { ...INFO.profile.selfie_pose, enabled: true, timeout_seconds: 6 };
const on = info({ profile: { ...INFO.profile, selfie_pose: SELFIE } }); // (on means required of everyone: there is no optional)

const video = () => new Response(new Blob(['v'], { type: 'video/webm' }), { status: 200 });
const button = (t: Booted, label: string) => [...t.document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;

// A camera that records what it was asked for, and a recorder that "records" for as long as it is let.
function fakeCamera(t: Booted, { allow = true } = {}) {
  const log = { asked: [] as unknown[], stopped: 0, started: 0, recorders: [] as FakeRecorder[] };
  const track = { stop: () => void log.stopped++ };
  const stream = { getTracks: () => [track] };
  class FakeRecorder {
    static isTypeSupported = (type: string) => type === 'video/webm;codecs=vp8';
    state = 'inactive';
    mimeType: string;
    private listeners: Record<string, ((event: unknown) => void)[]> = {};
    readonly take: number; // which recording this is, so a test can tell the second from the first
    constructor(_stream: unknown, options?: { mimeType?: string }) {
      this.mimeType = options?.mimeType ?? '';
      log.recorders.push(this);
      this.take = log.recorders.length;
    }
    addEventListener(name: string, fn: (event: unknown) => void) {
      (this.listeners[name] ??= []).push(fn);
    }
    start() {
      this.state = 'recording';
      log.started++;
    }
    stop() {
      this.state = 'inactive';
      for (const fn of this.listeners.dataavailable ?? []) fn({ data: new Blob([`take ${this.take}`], { type: this.mimeType }) });
      for (const fn of this.listeners.stop ?? []) fn({});
    }
  }
  const win = t.dom.window as unknown as Record<string, unknown> & { navigator: object };
  Object.defineProperty(win.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async (constraints: unknown) => {
        log.asked.push(constraints);
        if (!allow) throw new Error('NotAllowedError');
        return stream;
      },
    },
  });
  win.MediaRecorder = FakeRecorder;
  return log;
}

// The page for the profile, reached by navigating after boot so the camera can be installed first.
async function profilePage(options: Parameters<typeof boot>[0] = {}, camera: boolean | 'denied' = true) {
  const t = await boot({ serverInfo: on, routes: { 'GET /selfie-pose/me1': video, ...(options.routes ?? {}) }, ...options });
  const log = camera ? fakeCamera(t, { allow: camera !== 'denied' }) : null;
  t.dom.window.location.hash = '#/profile';
  await until(() => t.text().includes('Your selfie-pose video') || !t.text().includes('Loading'), 'the profile page');
  await tick(20);
  return { t, log };
}

// ---- the page --------------------------------------------------------------------------------------------

test('a server that does not use selfie-pose videos has no such section', async () => {
  const t = await boot({ hash: '#/profile' });
  await until(() => t.page().querySelector('.profile-page'));
  assert.doesNotMatch(t.text(), /selfie/i);
});

test('the person is told what it is, what it costs them, and that it is final, before anything starts', async () => {
  const { t, log } = await profilePage();
  assert.match(t.text(), /Your selfie-pose video/);
  assert.match(t.text(), /1-second video/);
  assert.match(t.text(), /6 seconds from being given the pose/);
  assert.match(t.text(), /watch your recording and retake it/);
  assert.match(t.text(), /saved for good and can’t be replaced/);
  assert.match(t.text(), /no sound is recorded/);
  assert.ok(button(t, 'Get my pose'));
  assert.equal(log!.asked.length, 0); // nothing is asked of the camera, or the server, until they press it
  assert.equal(t.fetchFn.called('POST /selfie-pose/challenge').length, 0);
  const pickers = [...t.page().querySelectorAll<HTMLInputElement>('input[type=file]')];
  assert.deepEqual(pickers.map((i) => i.accept), ['image/jpeg,image/png,image/webp']); // only the photos' one: a selfie is never picked from a gallery
});

test('it is required of everyone: the page says you cannot join a round without it', async () => {
  const t = await boot({ serverInfo: on, meValue: me({ selfie_pose: null }), hash: '#/profile' });
  await until(() => t.text().includes('Your selfie-pose video'));
  assert.match(t.text(), /you can’t join a round until you’ve made yours/);
});

test('a browser that cannot record says so and offers nothing to press', async () => {
  const { t } = await profilePage({}, false);
  assert.match(t.text(), /can’t record video/);
  assert.equal(button(t, 'Get my pose'), undefined);
});

// ---- the whole take -------------------------------------------------------------------------------------------

test('the camera is opened first (video only), then the pose is asked for, and the pose is shown', async () => {
  const { t, log } = await profilePage({ routes: { 'POST /selfie-pose/challenge': CHALLENGE } });
  button(t, 'Get my pose').click();
  await until(() => t.text().includes(POSE));
  assert.deepEqual(log!.asked, [{ video: { facingMode: 'user' }, audio: false }]); // no microphone
  assert.equal(t.fetchFn.called('POST /selfie-pose/challenge').length, 1);
  assert.ok(button(t, 'Record 1 second'));
  assert.match(t.text(), /Time left to finish/);
  assert.equal(t.page().querySelectorAll('.preview').length, 1); // the person sees themselves
});

// The server that keeps a video once it is sent.
function savingServer() {
  const state = { saved: false };
  return {
    state,
    routes: {
      'GET /profiles/me': () => me({ selfie_pose: state.saved ? SAVED : null }),
      'POST /selfie-pose/challenge': CHALLENGE,
      'POST /selfie-pose': () => {
        state.saved = true;
        return [201, SAVED];
      },
    },
  };
}

// Press "Get my pose", then Record, and wait for the recording to be ready to review.
async function recordATake(t: Booted) {
  button(t, 'Get my pose').click();
  await until(() => button(t, 'Record 1 second'));
  button(t, 'Record 1 second').click();
  await until(() => t.text().includes('Recording'));
  await until(() => button(t, 'Send this video'), 'the recording to be ready to review', 4000);
}

const sent = async (t: Booted) => ((t.fetchFn.called('POST /selfie-pose')[0]!.body as FormData).get('file') as File);

test('a recording is shown back first and nothing is sent until the person sends it', async () => {
  const server = savingServer();
  const { t, log } = await profilePage({ routes: server.routes });
  await recordATake(t);
  assert.equal(log!.started, 1);
  const player = t.page().querySelector<HTMLVideoElement>('.selfie-video.review')!;
  assert.ok(player.getAttribute('src')!.startsWith('blob:')); // the person watches what they recorded
  assert.ok(player.hasAttribute('controls'));
  assert.match(t.text(), /This is what will be sent/);
  assert.match(t.text(), /Time left to finish/); // the clock is still running
  assert.ok(button(t, 'Retake'));
  await tick(300);
  assert.equal(t.fetchFn.called('POST /selfie-pose').length, 0);
  assert.equal(log!.stopped, 0); // the camera stays ready for a retake
});

test('sending sends exactly what was approved, once, and the page then shows it as saved for good', async () => {
  const server = savingServer();
  const { t, log } = await profilePage({ routes: server.routes });
  await recordATake(t);
  button(t, 'Send this video').click();
  await until(() => t.fetchFn.called('POST /selfie-pose').length, 'the upload');
  const file = await sent(t);
  assert.equal(file.name, 'selfie.webm');
  assert.equal(await file.text(), 'take 1');
  await until(() => t.page().querySelector('.selfie'));
  assert.match(t.text(), /saved for good/);
  assert.match(t.page().querySelector('.selfie-caption')!.textContent!, new RegExp(POSE));
  assert.equal(button(t, 'Get my pose'), undefined);
  assert.equal(button(t, 'Retake'), undefined); // once it is sent, that is that
  assert.ok(log!.stopped >= 1); // the camera is let go
  assert.equal(t.fetchFn.called('POST /selfie-pose').length, 1);
});

test('a retake goes back to the camera with the same pose, and what is sent is the retake', async () => {
  const server = savingServer();
  const { t, log } = await profilePage({ routes: server.routes });
  await recordATake(t);
  button(t, 'Retake').click();
  await until(() => button(t, 'Record 1 second'));
  assert.match(t.text(), new RegExp(POSE)); // the same pose
  assert.equal(t.fetchFn.called('POST /selfie-pose/challenge').length, 1); // not a new one, and the clock didn't restart
  assert.equal(t.fetchFn.called('POST /selfie-pose').length, 0); // and the first take was never sent
  assert.equal(t.page().querySelectorAll('.selfie-video.review').length, 0);
  button(t, 'Record 1 second').click();
  await until(() => button(t, 'Send this video'), 'the second recording', 4000);
  assert.equal(log!.started, 2);
  button(t, 'Send this video').click();
  await until(() => t.fetchFn.called('POST /selfie-pose').length);
  assert.equal(await (await sent(t)).text(), 'take 2');
  assert.equal(t.fetchFn.called('POST /selfie-pose').length, 1);
});

test('a send that fails for a reason other than the time keeps the recording to send again or retake', async () => {
  let tries = 0;
  const server = savingServer();
  const { t } = await profilePage({
    routes: { ...server.routes, 'POST /selfie-pose': () => (++tries === 1 ? [413, { detail: 'the video can be at most 20 MB' }] : server.routes['POST /selfie-pose']()) },
  });
  await recordATake(t);
  button(t, 'Send this video').click();
  await until(() => t.text().includes('at most 20 MB'));
  assert.ok(button(t, 'Retake') && t.page().querySelector('.selfie-video.review')); // still here
  button(t, 'Send this video').click();
  await until(() => t.page().querySelector('.selfie'));
  assert.equal(tries, 2);
});

test('a video sent too late is refused, and the person is told to start again for a new pose', async () => {
  const { t } = await profilePage({
    routes: {
      'POST /selfie-pose/challenge': CHALLENGE,
      'POST /selfie-pose': [409, { detail: 'pose_expired' }],
    },
  });
  await recordATake(t);
  button(t, 'Send this video').click();
  await until(() => t.text().includes('Time ran out before a video was sent'), 'the refusal', 4000);
  assert.ok(button(t, 'Start again'));
  assert.equal(button(t, 'Send this video'), undefined);
});

test('the clock keeps running while a recording is being watched, and when it runs out the take is over', async () => {
  const short = info({ profile: { ...INFO.profile, selfie_pose: { ...SELFIE, timeout_seconds: 2 } } });
  const { t, log } = await profilePage({ serverInfo: short, routes: savingServer().routes });
  await recordATake(t);
  await until(() => t.text().includes('Time ran out before a video was sent'), 'the time to run out', 3000);
  assert.equal(button(t, 'Send this video'), undefined); // nothing left to send: the server would refuse it
  assert.ok(log!.stopped >= 1); // the camera is let go
  assert.equal(t.fetchFn.called('POST /selfie-pose').length, 0);
});

test('if the time runs out before they record, the take ends and a new pose can be asked for', async () => {
  const short = info({ profile: { ...INFO.profile, selfie_pose: { ...SELFIE, timeout_seconds: 1 } } });
  const { t, log } = await profilePage({ serverInfo: short, routes: { 'POST /selfie-pose/challenge': CHALLENGE } });
  button(t, 'Get my pose').click();
  await until(() => button(t, 'Record 1 second'));
  await until(() => t.text().includes('Time ran out before a video was sent'), 'the time to run out', 3000);
  assert.ok(log!.stopped >= 1); // the camera is let go
  assert.equal(button(t, 'Record 1 second'), undefined);
  button(t, 'Start again').click();
  await until(() => button(t, 'Get my pose'));
});

test('a refused camera is explained, and the clock is never started', async () => {
  const { t } = await profilePage({ routes: { 'POST /selfie-pose/challenge': CHALLENGE } }, 'denied');
  button(t, 'Get my pose').click();
  await until(() => t.text().includes('couldn’t use your camera'));
  assert.equal(t.fetchFn.called('POST /selfie-pose/challenge').length, 0);
  assert.ok(button(t, 'Get my pose')); // and they can try again
});

test('leaving the page lets go of the camera', async () => {
  const { t, log } = await profilePage({ routes: { 'POST /selfie-pose/challenge': CHALLENGE } });
  button(t, 'Get my pose').click();
  await until(() => button(t, 'Record 1 second'));
  assert.equal(log!.stopped, 0);
  t.dom.window.location.hash = '#/account';
  await until(() => log!.stopped >= 1, 'the camera to be released');
});

test('someone who already has one sees it, and nothing to redo', async () => {
  const { t } = await profilePage({ meValue: me({ selfie_pose: SAVED }) });
  await until(() => t.page().querySelector('.selfie'));
  assert.match(t.page().querySelector('.selfie-caption')!.textContent!, new RegExp(POSE));
  assert.equal(button(t, 'Get my pose'), undefined);
});

// ---- other people's ------------------------------------------------------------------------------------------

const sending = { roundValue: round('like'), attendanceValue: attendance({ attending: true, pool_size: 1, sends_left: 3 }) }; // a dating pool is dealt
const datingPool = (cards: Array<{ id: string }>) => ({ 'GET /dating-pool': cards.map((c) => c.id), 'GET /profiles/:id': directory(() => cards), 'GET /likes': [], 'GET /reject': [], 'GET /photos/b-1': () => new Response(new Blob(['x'], { type: 'image/jpeg' })), 'GET /photos/b-2': () => new Response(new Blob(['x'], { type: 'image/jpeg' })) });
const BOB_POSE = { pose: 'Cover your left eye.', recorded_at: '2026-12-01T10:00:00Z' };

test('a profile shows the selfie-pose video after the photos, with the pose they were asked to hold', async () => {
  const bob = CARD('b', { photos: [{ id: 'b-1' }, { id: 'b-2' }], selfie_pose: BOB_POSE });
  const t = await boot({ hash: '#/round', serverInfo: on, ...sending, routes: { ...datingPool([bob]), 'GET /selfie-pose/b': video } });
  await until(() => t.page().querySelector('.tile'));
  (t.page().querySelector('.tile .photo-button') as HTMLElement).click();
  await until(() => t.page().querySelector('.viewer'));
  const items = [...t.page().querySelectorAll('.viewer-stage > *')] as HTMLElement[];
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((i) => !i.hidden), [true, false, false]);
  assert.equal(items[2]!.className, 'selfie');
  assert.match(items[2]!.textContent!, /Selfie pose: Cover your left eye\./);
  assert.equal(t.page().querySelector('.viewer-count')!.textContent, '1 / 3');
  (t.page().querySelector('.viewer button[aria-label="Previous"]') as HTMLElement).click(); // back round to the last
  assert.deepEqual(items.map((i) => !i.hidden), [false, false, true]);
  await until(() => t.fetchFn.called('GET /selfie-pose/b').length, 'the video to be fetched');
  assert.ok(t.fetchFn.called('GET /selfie-pose/b')[0]!.headers); // fetched like a photo, from the server
});

test('a profile without one shows only its photos', async () => {
  const bob = CARD('b', { photos: [{ id: 'b-1' }, { id: 'b-2' }] });
  const t = await boot({ hash: '#/round', ...sending, routes: datingPool([bob]) });
  await until(() => t.page().querySelector('.tile'));
  (t.page().querySelector('.tile .photo-button') as HTMLElement).click();
  await until(() => t.page().querySelector('.viewer'));
  assert.equal(t.page().querySelectorAll('.viewer-stage .selfie').length, 0);
  assert.equal(t.page().querySelector('.viewer-count')!.textContent, '1 / 2');
});

test('arrow keys on a playing video seek inside it instead of changing the page of the viewer', async () => {
  const bob = CARD('b', { photos: [{ id: 'b-1' }], selfie_pose: BOB_POSE });
  const t = await boot({ hash: '#/round', serverInfo: on, ...sending, routes: { ...datingPool([bob]), 'GET /selfie-pose/b': video } });
  await until(() => t.page().querySelector('.tile'));
  (t.page().querySelector('.tile .photo-button') as HTMLElement).click();
  await until(() => t.page().querySelector('.viewer-stage video'));
  const count = () => t.page().querySelector('.viewer-count')!.textContent;
  const keys = (target: Element) => target.dispatchEvent(new t.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  keys(t.page().querySelector('.viewer-stage video')!);
  assert.equal(count(), '1 / 2'); // the video took the key
  keys(t.page().querySelector('.sheets')!);
  assert.equal(count(), '2 / 2');
});
