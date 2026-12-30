// Shared test helpers: a DOM, a fake server to talk to, and fixtures shaped like the API's responses.

import { JSDOM } from 'jsdom';
import { Api, type FetchFn, type Storage_ } from '../ts/api.js';
import { createApp, type App } from '../ts/app.js';
import type { Attendance, Info, Me, Phone, Preferences, Profile, Round, Rules, ServerInfo } from '../ts/types.js';

export function newDom(url = 'http://localhost/app/'): JSDOM {
  const dom = new JSDOM('<!doctype html><nav id="nav"></nav><main id="app"></main><div id="toasts"></div>', { url });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node });
  // A page's repeating timers don't keep the tests running: a test may end with a card open.
  Object.assign(dom.window, {
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms).unref(),
    clearInterval: (timer: NodeJS.Timeout) => clearInterval(timer),
  });
  return dom;
}

export const tick = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Wait until something is true (the app updates the page asynchronously). Resolves to the truthy value.
export async function until<T>(check: () => T, what = 'the page to change', timeout = 3000): Promise<NonNullable<T>> {
  const start = Date.now();
  for (;;) {
    const found = check();
    if (found) return found as NonNullable<T>;
    if (Date.now() - start > timeout) {
      throw new Error(`timed out waiting for ${what}. The page said: ${document.body.textContent?.replace(/\s+/g, ' ').slice(-700)}`);
    }
    await tick(5);
  }
}

// The same, for a check that has to ask the server.
export async function untilAsync<T>(check: () => Promise<T>, what = 'the server to change', timeout = 4000): Promise<NonNullable<T>> {
  const start = Date.now();
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await tick(20);
  }
}

export interface Call {
  key: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

type Handler = unknown | ((call: Call) => unknown);
export interface Fake extends FetchFn {
  calls: Call[];
  called(key: string): Call[];
}

// A fetch that answers from a table of "METHOD /path" -> response, and remembers every call it was given. A response
// is the JSON itself, or [status, json, headers], or a Response; a function may compute any of those.
export function fakeFetch(routes: Record<string, Handler>): Fake {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'http://localhost').pathname;
    const key = `${init.method ?? 'GET'} ${path}`;
    let body: any = init.body;
    if (typeof body === 'string') body = JSON.parse(body);
    calls.push({ key, path, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body });
    // One route answers for every profile: `GET /profiles/:id` (unless a test names an exact `GET /profiles/b`).
    const handler = routes[key] ?? (/^GET \/profiles\/[^/]+$/.test(key) ? routes['GET /profiles/:id'] : undefined);
    if (handler === undefined) return reply(404, { detail: `no fake route for ${key}` });
    const result = typeof handler === 'function' ? (handler as (call: Call) => unknown)(calls[calls.length - 1] as Call) : handler;
    if (result instanceof Response) return result;
    if (Array.isArray(result) && typeof result[0] === 'number') return reply(result[0], result[1], result[2]);
    return reply(200, result);
  }) as Fake;
  fn.calls = calls;
  fn.called = (key) => calls.filter((c) => c.key === key);
  return fn;
}

export function reply(status: number, json?: unknown, headers: Record<string, string> = {}): Response {
  const text = json === undefined || json === null ? '' : JSON.stringify(json);
  return new Response(status === 204 || status === 202 ? null : text, { status, headers: { 'content-type': 'application/json', ...headers } });
}

export function memoryStorage(): Storage_ {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k) };
}

export const INFO: Info = {
  api_version: '0.1.0',
  profile: {
    photos: { min: 1, max: 3, max_megabytes: 5 },
    selfie_pose: { enabled: false, seconds: 1, timeout_seconds: 600, max_megabytes: 20 },
  },
  rounds: { period_days: 7, sends: 3, takes: 3, pool: { min: 4, max: 10 }, message_max_length: 140 },
  accounts: { phone: { code_valid_minutes: 15, reuse_delay_days: 0 }, unconfirmed_hours: 24 },
  age: { minimum: 18 },
  sessions: { lifetime_days: 30, idle_days: 7 },};

type Patch<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] };

// The default server declaration, with some sections replaced or extended.
export function info(changes: Patch<Info> = {}): Info {
  const merged = structuredClone(INFO) as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(changes)) {
    const old = merged[key];
    merged[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...(old as object), ...value } : value;
  }
  return merged as unknown as Info;
}

const SERVER_KEYS = ['api_version'];

// The two documents a server publishes (`GET /server`, `GET /rules`), from the one object the tests build.
function published(all: Info): { server: ServerInfo; rules: Rules } {
  const server: Record<string, unknown> = {};
  const rules: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(all)) (SERVER_KEYS.includes(key) ? server : rules)[key] = value;
  return { server: server as unknown as ServerInfo, rules: rules as unknown as Rules };
}

// Your own profile is the same object everyone else reads: no email, no phone number, no preferences. Your own has your gender.
export const ME: Me = { id: 'me1', name: 'Alice', gender: 'woman', said: null, photos: [{ id: 'p1' }], selfie_pose: null };

// What `GET /preferences`, `GET /phone`, `GET /round` and `GET /round/attendance` answer, unless a test says otherwise: nothing is
// set until the person first saves.
export const NO_PREFERENCES: Preferences = { interested_in: [], age_min: null, age_max: null };
export const VERIFIED: Phone = { number: '+14155550123' };

// A round whose times are far apart, in `phase` (the times only matter for what is written on the page).
export const round = (phase: Round['phase'] = 'join', changes: Partial<Round> = {}): Round => ({
  number: 7,
  phase,
  join_opens_at: '2026-12-20T00:00:00Z',
  like_opens_at: '2026-12-21T00:00:00Z',
  results_opens_at: '2026-12-22T00:00:00Z',
  closes_at: '2026-12-23T00:00:00Z',
  opened: phase === 'like' || phase === 'results' ? true : null,
  minimum_to_start: 0,
  ...changes,
});

export const attendance = (changes: Partial<Attendance> = {}): Attendance => ({ attending: false, pool_size: null, left_out: false, profile_locked: false, sends_left: 0, takes_left: 0, ...changes });

export const me = (changes: Partial<Me> = {}): Me => ({ ...structuredClone(ME), ...changes });

// Someone else's profile: their name and gender are null, as the server never gives them.
export const CARD = (id: string, more: Partial<Profile> = {}): Profile => ({ id, name: null, gender: null, said: null, photos: [{ id: `${id}-1` }], selfie_pose: null, ...more });

// `GET /profiles/:id`, answered from whoever the fake server knows (read each time, so a test can change who it knows). A
// person it doesn't know is a 404, which is what the real server says for anyone you can't see.
export const directory = (known: () => Array<{ id: string }>): Handler => (call: Call) => {
  const id = decodeURIComponent(call.path.split('/').pop() ?? '');
  const found = known().find((p) => p.id === id);
  return found ? structuredClone(found) : [404, { detail: 'not found' }];
};

// What `GET /likes-you` holds: a person by id (read their profile for who they are), what they said, and whether you took their number.
export const likesYouEntry = (card: { id: string }, text = 'I like your walk.', taken = false) => ({ profile_id: card.id, text, taken });

// What `GET /likes` holds: a like you sent, what you said, and (once they took your number) their name.
export const sentLike = (card: { id: string }, text = 'I love hills too.', name: string | null = null) => ({ profile_id: card.id, text, taken: name !== null, name });

export interface Booted {
  dom: JSDOM;
  api: Api;
  app: App;
  ctx: App['ctx'];
  fetchFn: Fake;
  storage: Storage_;
  page(): HTMLElement;
  text(): string;
  document: Document;
}

// An app on a fresh DOM, talking to a fake server. `routes` extends the defaults (the server's info, and a session).
export async function boot({
  routes = {},
  serverInfo = info(),
  loggedIn = true,
  meValue = me(),
  preferencesValue = NO_PREFERENCES,
  phoneValue = VERIFIED,
  roundValue = round(),
  attendanceValue = attendance(),
  hash = '',
}: {
  routes?: Record<string, Handler>;
  serverInfo?: Info;
  loggedIn?: boolean;
  meValue?: Me;
  preferencesValue?: Preferences;
  phoneValue?: Phone;
  roundValue?: Round;
  attendanceValue?: Attendance;
  hash?: string;
} = {}): Promise<Booted> {
  const dom = newDom();
  const storage = memoryStorage();
  if (loggedIn) storage.setItem('pyaar.token', 'tok');
  const documents = published(serverInfo);
  const fetchFn = fakeFetch({
    'GET /server': documents.server,
    'GET /rules': documents.rules,
    'GET /profiles/me': () => (loggedIn ? meValue : [401, { detail: 'not authenticated' }]),
    'GET /preferences': () => (loggedIn ? preferencesValue : [401, { detail: 'not authenticated' }]),
    'GET /phone': () => (loggedIn ? phoneValue : [401, { detail: 'not authenticated' }]),
    'GET /round': roundValue,
    'GET /announcement': { text: null },
    'GET /round/attendance': () => (loggedIn ? attendanceValue : [401, { detail: 'not authenticated' }]),
    'GET /photos/p1': () => new Response(new Blob(['x'], { type: 'image/jpeg' }), { status: 200 }),
    ...routes,
  });
  const api = new Api({ base: '', storage, fetchFn });
  const doc = dom.window.document;
  const element = (id: string) => doc.getElementById(id) as HTMLElement;
  const app = createApp({ api, root: element('app'), nav: element('nav'), toasts: element('toasts'), win: dom.window as unknown as Window, storage });
  if (hash) {
    dom.window.location.hash = hash;
    await tick(10); // jsdom announces the hash change asynchronously; a real page that loads with a hash gets no event
  }
  await app.start();
  const page = () => element('app');
  return {
    dom, api, app, fetchFn, storage, page, document: doc,
    get ctx() { return app.ctx; },
    text: () => page().textContent ?? '',
  };
}
