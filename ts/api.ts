// A thin client for the Pyaar API. Every method returns the parsed JSON of the response (or null for an empty one)
// and throws ApiError for an error status. Status 0 means the server couldn't be reached. The response and request
// types come from the server's description of its API.

import type { components } from './api-types.js';
import type {
  Account,
  Announcement,
  Attendance,
  Contact,
  Info,
  LegalDocument,
  LikesYou,
  Me,
  Phone,
  Preferences,
  PreferencesIn,
  Profile,
  Round,
  Rules,
  SentLike,
  ServerInfo,
  Session,
  Transparency,
} from './types.js';

export const API_VERSION = '0.1.0'; // the API version this client is written against (0.1.0 until the API is released)
const TOKEN_KEY = 'pyaar.token';

type Body = Record<string, unknown>;

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string; // the machine-readable code, e.g. "account_suspended", or a message
  readonly body: Body; // the whole response, for extra fields (note, missing, guesses_left...)
  readonly retryAfter: number | null; // seconds, from a 429's Retry-After

  constructor(status: number, detail: string, body: Body = {}, retryAfter: number | null = null) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

interface ValidationItem {
  loc?: (string | number)[];
  msg: string;
}

function describe(body: Body, status: number): string {
  const detail = body.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return (detail as ValidationItem[])
      .map((item) => {
        const where = (item.loc ?? []).filter((x) => x !== 'body').join('.');
        return where ? `${where}: ${item.msg}` : item.msg;
      })
      .join('; ');
  }
  return `HTTP ${status}`;
}

export interface Storage_ {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

interface Options {
  json?: unknown;
  form?: FormData;
  auth?: boolean;
}

export interface ApiOptions {
  base?: string;
  storage?: Storage_ | null;
  fetchFn?: FetchFn | null;
}

export class Api {
  readonly base: string;
  private readonly storage: Storage_ | null;
  private readonly fetchFn: FetchFn | null;
  private readonly photos = new Map<string, string>();
  onSessionEnded: (() => void) | null = null; // called when the server says our token no longer works

  constructor({ base = '', storage = globalThis.localStorage ?? null, fetchFn = null }: ApiOptions = {}) {
    this.base = base.replace(/\/$/, '');
    this.storage = storage;
    this.fetchFn = fetchFn;
  }

  get token(): string | null {
    return this.storage ? this.storage.getItem(TOKEN_KEY) : null;
  }

  set token(value: string | null) {
    if (!this.storage) return;
    if (value) this.storage.setItem(TOKEN_KEY, value);
    else this.storage.removeItem(TOKEN_KEY);
  }

  async raw(method: string, path: string, { json, form, auth = true }: Options = {}): Promise<Response> {
    const headers: Record<string, string> = {};
    let body: string | FormData | undefined;
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) {
      body = form;
    }
    let res: Response;
    try {
      res = await (this.fetchFn ?? globalThis.fetch)(this.base + path, { method, headers, body });
    } catch {
      throw new ApiError(0, 'unreachable');
    }
    if (!res.ok) {
      let parsed: Body = {};
      try {
        parsed = (await res.json()) as Body;
      } catch {
        parsed = {};
      }
      const retry = Number(res.headers.get('retry-after'));
      const err = new ApiError(res.status, describe(parsed, res.status), parsed, retry > 0 ? retry : null);
      if (res.status === 401 && auth && this.token && err.detail === 'not authenticated') {
        this.token = null;
        this.onSessionEnded?.();
      }
      throw err;
    }
    return res;
  }

  async request<T = null>(method: string, path: string, options?: Options): Promise<T> {
    const res = await this.raw(method, path, options);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  // ---- the server ----
  // Who the server is (`GET /server`) and what it requires (`GET /rules`), read together as one object. They are published
  // apart so that a client can read the version in the first before it interprets the second.
  async info(): Promise<Info> {
    const [server, rules] = await Promise.all([
      this.request<ServerInfo>('GET', '/server', { auth: false }),
      this.request<Rules>('GET', '/rules', { auth: false }),
    ]);
    return { ...server, ...rules };
  }
  // The terms or policy in effect now, or the one that takes effect on a date (which may still be ahead).
  legal(document: string, effectiveDate?: string): Promise<LegalDocument> {
    return this.request('GET', `/legal/${document}${effectiveDate ? `/${effectiveDate}` : ''}`, { auth: false });
  }
  announcement(): Promise<Announcement> {
    return this.request('GET', '/announcement', { auth: false });
  }
  transparency(): Promise<Transparency> {
    return this.request('GET', '/transparency', { auth: false });
  }

  // ---- accounts and sessions ----
  // Signing up texts a code to the number; confirming it makes the account. Logging in is a texted code too: no passwords.
  signup({ phone, birthDate, agreed }: { phone: string; birthDate: string; agreed: boolean }): Promise<Account> {
    const json: components['schemas']['AccountCreate'] = { phone, birth_date: birthDate, agreed };
    return this.request('POST', '/accounts', { json, auth: false });
  }
  confirm(phone: string, code: string): Promise<Account> {
    return this.request('POST', '/accounts/confirm', { json: { phone, code }, auth: false });
  }
  resend(phone: string): Promise<null> {
    return this.request('POST', '/accounts/resend', { json: { phone }, auth: false });
  }
  // Text a login code. The answer is the same whether or not the number has an account.
  askLoginCode(phone: string): Promise<null> {
    return this.request('POST', '/sessions/code', { json: { phone }, auth: false });
  }
  async login(phone: string, code: string): Promise<Session> {
    const session = await this.request<Session>('POST', '/sessions', { json: { phone, code }, auth: false });
    this.token = session.token;
    return session;
  }
  async logout(): Promise<void> {
    try {
      await this.request('DELETE', '/sessions/current');
    } finally {
      this.forget();
    }
  }
  async logoutEverywhere(): Promise<void> {
    try {
      await this.request('DELETE', '/sessions');
    } finally {
      this.forget();
    }
  }
  forget(): void {
    this.token = null;
    for (const url of this.photos.values()) URL.revokeObjectURL(url);
    this.photos.clear();
  }
  // Deleting is confirmed with a code texted to your number.
  askDeleteCode(): Promise<null> {
    return this.request('POST', '/accounts/delete/code');
  }
  async deleteAccount(code: string): Promise<void> {
    await this.request('POST', '/accounts/delete', { json: { code } });
    this.forget();
  }

  // ---- profile ----
  me(): Promise<Me> {
    return this.request('GET', '/profiles/me');
  }
  // The one way to write a profile: it begins one as well as changing one, and checks only what it is sent.
  patchProfile(body: components['schemas']['ProfileUpdate']): Promise<Me> {
    return this.request('PATCH', '/profiles/me', { json: body });
  }
  // Preferences are not part of a profile: they have their own routes.
  preferences(): Promise<Preferences> {
    return this.request('GET', '/preferences');
  }
  putPreferences(body: PreferencesIn): Promise<Preferences> {
    return this.request('PUT', '/preferences', { json: body });
  }

  // ---- the phone number: the one you log in with, and what someone who accepts a like is given ----
  phone(): Promise<Phone> {
    return this.request('GET', '/phone');
  }

  // ---- photos and the selfie-pose video ----
  addPhoto(file: File): Promise<components['schemas']['Photo']> {
    const form = new FormData();
    form.append('file', file, file.name || 'photo');
    return this.request('POST', '/photos', { form });
  }
  deletePhoto(id: string): Promise<null> {
    return this.request('DELETE', `/photos/${id}`);
  }
  // Be given a pose to hold. This starts the server's clock: the video has to be uploaded before `expires_at`.
  selfieChallenge(): Promise<components['schemas']['SelfiePoseChallenge']> {
    return this.request('POST', '/selfie-pose/challenge');
  }
  // The recording, as it was made. The server keeps one per account and never replaces it.
  uploadSelfiePose(video: Blob, filename: string): Promise<components['schemas']['SelfiePose']> {
    const form = new FormData();
    form.append('file', video, filename);
    return this.request('POST', '/selfie-pose', { form });
  }
  // A photo or a selfie-pose video needs the Authorization header, which an <img src> or <video src> can't send, so it is
  // fetched and shown from a blob. Where each one is follows from an id: a photo's own, and the id of the profile a video
  // belongs to.
  photoURL(photoId: string): Promise<string> {
    return this.blobURL(`/photos/${photoId}`);
  }
  selfiePoseURL(profileId: string): Promise<string> {
    return this.blobURL(`/selfie-pose/${profileId}`);
  }
  private async blobURL(path: string): Promise<string> {
    const known = this.photos.get(path);
    if (known) return known;
    const res = await this.raw('GET', path);
    const objectURL = URL.createObjectURL(await res.blob());
    this.photos.set(path, objectURL);
    return objectURL;
  }

  // ---- the round ----
  // Where the round is, with no login: its phase and when each begins. (When a round is not on, these are the next one's times.)
  round(): Promise<Round> {
    return this.request('GET', '/round', { auth: false });
  }
  attendance(): Promise<Attendance> {
    return this.request('GET', '/round/attendance');
  }
  sendFeedback(text: string): Promise<null> {
    return this.request('POST', '/feedback', { json: { text } });
  }
  // Join the round (while joining is open), or leave it (until the dating pools are dealt).
  joinRound(): Promise<null> {
    return this.request('PUT', '/round/attendance');
  }
  leaveRound(): Promise<null> {
    return this.request('DELETE', '/round/attendance');
  }
  // The numbers you took, with the names that go with them. Until joining next opens.
  contacts(): Promise<Contact[]> {
    return this.request('GET', '/contacts');
  }

  // ---- the dating pool, likes, rejecting ----
  // Who is in your dating pool, by profile id: read each with `profile` (or all of them with `profiles`). It is the same
  // people every time you ask, for the whole like phase.
  datingPool(): Promise<string[]> {
    return this.request('GET', '/dating-pool');
  }
  // One person's profile: what anyone browsing sees. It is a 404 for anyone you haven't been given (your dating pool,
  // people who like you, people you liked), and for someone who has left since the list was made.
  profile(id: string): Promise<Profile> {
    return this.request('GET', `/profiles/${encodeURIComponent(id)}`);
  }
  // Several, read together and kept in the order asked. Someone who has left since the list was made (a 404) is left out.
  async profiles(ids: string[]): Promise<Profile[]> {
    const read = await Promise.all(
      ids.map((id) =>
        this.profile(id).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        }),
      ),
    );
    return read.filter((p): p is Profile => p !== null);
  }
  // Everyone who liked you, with what they said and whether you took their number. Only in the results phase.
  likesYou(): Promise<LikesYou[]> {
    return this.request('GET', '/likes-you');
  }
  // Take the number of someone who liked you. It is final, and uses one of your takes. They are told, with your name. Taking it again
  // gives the same answer and uses nothing.
  take(profileId: string): Promise<Contact> {
    return this.request('POST', `/likes-you/${encodeURIComponent(profileId)}/take`);
  }
  // Take back a like, until the like phase ends. It is as if it were never sent, and you have it to send again.
  unlike(profileId: string): Promise<null> {
    return this.request('DELETE', `/like/${encodeURIComponent(profileId)}`);
  }
  // A like is a few words, once, to someone in your dating pool. It can't be changed: take it back and send another.
  like(profileId: string, text: string): Promise<null> {
    const json: components['schemas']['LikeRequest'] = { profile_id: profileId, text };
    return this.request('POST', '/like', { json });
  }
  // The likes you sent this round, each with whether its number was taken and, if so, by whom (their name, not their number).
  likes(): Promise<SentLike[]> {
    return this.request('GET', '/likes');
  }
  // Who you have rejected this round. A reject can be taken back until the like phase ends, and is final after that.
  rejects(): Promise<string[]> {
    return this.request('GET', '/reject');
  }
  reject(profileId: string): Promise<null> {
    const json: components['schemas']['RejectRequest'] = { profile_id: profileId };
    return this.request('POST', '/reject', { json });
  }
  unreject(profileId: string): Promise<null> {
    return this.request('DELETE', `/reject/${encodeURIComponent(profileId)}`);
  }
}

// The spec's major and minor version must match ours.
export function compatible(info: { api_version: string }): boolean {
  const theirs = String(info.api_version).split('.').slice(0, 2).join('.');
  return theirs === API_VERSION.split('.').slice(0, 2).join('.');
}
