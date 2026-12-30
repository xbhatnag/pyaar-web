// A thin client for the Pyaar API. Every method returns the parsed JSON of the response (or null for an empty one)
// and throws ApiError for an error status. Status 0 means the server couldn't be reached. The response and request
// types come from the server's description of its API.
export const API_VERSION = '0.1.0'; // the API version this client is written against (0.1.0 until the API is released)
const TOKEN_KEY = 'pyaar.token';
export class ApiError extends Error {
    status;
    detail; // the machine-readable code, e.g. "account_suspended", or a message
    body; // the whole response, for extra fields (note, missing, guesses_left...)
    retryAfter; // seconds, from a 429's Retry-After
    constructor(status, detail, body = {}, retryAfter = null) {
        super(detail);
        this.name = 'ApiError';
        this.status = status;
        this.detail = detail;
        this.body = body;
        this.retryAfter = retryAfter;
    }
}
function describe(body, status) {
    const detail = body.detail;
    if (typeof detail === 'string')
        return detail;
    if (Array.isArray(detail)) {
        return detail
            .map((item) => {
            const where = (item.loc ?? []).filter((x) => x !== 'body').join('.');
            return where ? `${where}: ${item.msg}` : item.msg;
        })
            .join('; ');
    }
    return `HTTP ${status}`;
}
export class Api {
    base;
    storage;
    fetchFn;
    photos = new Map();
    onSessionEnded = null; // called when the server says our token no longer works
    constructor({ base = '', storage = globalThis.localStorage ?? null, fetchFn = null } = {}) {
        this.base = base.replace(/\/$/, '');
        this.storage = storage;
        this.fetchFn = fetchFn;
    }
    get token() {
        return this.storage ? this.storage.getItem(TOKEN_KEY) : null;
    }
    set token(value) {
        if (!this.storage)
            return;
        if (value)
            this.storage.setItem(TOKEN_KEY, value);
        else
            this.storage.removeItem(TOKEN_KEY);
    }
    async raw(method, path, { json, form, auth = true } = {}) {
        const headers = {};
        let body;
        if (auth && this.token)
            headers.Authorization = `Bearer ${this.token}`;
        if (json !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(json);
        }
        else if (form) {
            body = form;
        }
        let res;
        try {
            res = await (this.fetchFn ?? globalThis.fetch)(this.base + path, { method, headers, body });
        }
        catch {
            throw new ApiError(0, 'unreachable');
        }
        if (!res.ok) {
            let parsed = {};
            try {
                parsed = (await res.json());
            }
            catch {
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
    async request(method, path, options) {
        const res = await this.raw(method, path, options);
        const text = await res.text();
        return (text ? JSON.parse(text) : null);
    }
    // ---- the server ----
    // Who the server is (`GET /server`) and what it requires (`GET /rules`), read together as one object. They are published
    // apart so that a client can read the version in the first before it interprets the second.
    async info() {
        const [server, rules] = await Promise.all([
            this.request('GET', '/server', { auth: false }),
            this.request('GET', '/rules', { auth: false }),
        ]);
        return { ...server, ...rules };
    }
    // The terms or policy in effect now, or the one that takes effect on a date (which may still be ahead).
    legal(document, effectiveDate) {
        return this.request('GET', `/legal/${document}${effectiveDate ? `/${effectiveDate}` : ''}`, { auth: false });
    }
    announcement() {
        return this.request('GET', '/announcement', { auth: false });
    }
    transparency() {
        return this.request('GET', '/transparency', { auth: false });
    }
    // ---- accounts and sessions ----
    // Signing up texts a code to the number; confirming it makes the account. Logging in is a texted code too: no passwords.
    signup({ phone, birthDate, agreed }) {
        const json = { phone, birth_date: birthDate, agreed };
        return this.request('POST', '/accounts', { json, auth: false });
    }
    confirm(phone, code) {
        return this.request('POST', '/accounts/confirm', { json: { phone, code }, auth: false });
    }
    resend(phone) {
        return this.request('POST', '/accounts/resend', { json: { phone }, auth: false });
    }
    // Text a login code. The answer is the same whether or not the number has an account.
    askLoginCode(phone) {
        return this.request('POST', '/sessions/code', { json: { phone }, auth: false });
    }
    async login(phone, code) {
        const session = await this.request('POST', '/sessions', { json: { phone, code }, auth: false });
        this.token = session.token;
        return session;
    }
    async logout() {
        try {
            await this.request('DELETE', '/sessions/current');
        }
        finally {
            this.forget();
        }
    }
    async logoutEverywhere() {
        try {
            await this.request('DELETE', '/sessions');
        }
        finally {
            this.forget();
        }
    }
    forget() {
        this.token = null;
        for (const url of this.photos.values())
            URL.revokeObjectURL(url);
        this.photos.clear();
    }
    // Deleting is confirmed with a code texted to your number.
    askDeleteCode() {
        return this.request('POST', '/accounts/delete/code');
    }
    async deleteAccount(code) {
        await this.request('POST', '/accounts/delete', { json: { code } });
        this.forget();
    }
    // ---- profile ----
    me() {
        return this.request('GET', '/profiles/me');
    }
    // The one way to write a profile: it begins one as well as changing one, and checks only what it is sent.
    patchProfile(body) {
        return this.request('PATCH', '/profiles/me', { json: body });
    }
    // Preferences are not part of a profile: they have their own routes.
    preferences() {
        return this.request('GET', '/preferences');
    }
    putPreferences(body) {
        return this.request('PUT', '/preferences', { json: body });
    }
    // ---- the phone number: the one you log in with, and what someone who accepts a like is given ----
    phone() {
        return this.request('GET', '/phone');
    }
    // ---- photos and the selfie-pose video ----
    addPhoto(file) {
        const form = new FormData();
        form.append('file', file, file.name || 'photo');
        return this.request('POST', '/photos', { form });
    }
    deletePhoto(id) {
        return this.request('DELETE', `/photos/${id}`);
    }
    // Be given a pose to hold. This starts the server's clock: the video has to be uploaded before `expires_at`.
    selfieChallenge() {
        return this.request('POST', '/selfie-pose/challenge');
    }
    // The recording, as it was made. The server keeps one per account and never replaces it.
    uploadSelfiePose(video, filename) {
        const form = new FormData();
        form.append('file', video, filename);
        return this.request('POST', '/selfie-pose', { form });
    }
    // A photo or a selfie-pose video needs the Authorization header, which an <img src> or <video src> can't send, so it is
    // fetched and shown from a blob. Where each one is follows from an id: a photo's own, and the id of the profile a video
    // belongs to.
    photoURL(photoId) {
        return this.blobURL(`/photos/${photoId}`);
    }
    selfiePoseURL(profileId) {
        return this.blobURL(`/selfie-pose/${profileId}`);
    }
    async blobURL(path) {
        const known = this.photos.get(path);
        if (known)
            return known;
        const res = await this.raw('GET', path);
        const objectURL = URL.createObjectURL(await res.blob());
        this.photos.set(path, objectURL);
        return objectURL;
    }
    // ---- the round ----
    // Where the round is, with no login: its phase and when each begins. (When a round is not on, these are the next one's times.)
    round() {
        return this.request('GET', '/round', { auth: false });
    }
    attendance() {
        return this.request('GET', '/round/attendance');
    }
    sendFeedback(text) {
        return this.request('POST', '/feedback', { json: { text } });
    }
    // Join the round (while joining is open), or leave it (until the dating pools are dealt).
    joinRound() {
        return this.request('PUT', '/round/attendance');
    }
    leaveRound() {
        return this.request('DELETE', '/round/attendance');
    }
    // The numbers you took, with the names that go with them. Until joining next opens.
    contacts() {
        return this.request('GET', '/contacts');
    }
    // ---- the dating pool, likes, rejecting ----
    // Who is in your dating pool, by profile id: read each with `profile` (or all of them with `profiles`). It is the same
    // people every time you ask, for the whole like phase.
    datingPool() {
        return this.request('GET', '/dating-pool');
    }
    // One person's profile: what anyone browsing sees. It is a 404 for anyone you haven't been given (your dating pool,
    // people who like you, people you liked), and for someone who has left since the list was made.
    profile(id) {
        return this.request('GET', `/profiles/${encodeURIComponent(id)}`);
    }
    // Several, read together and kept in the order asked. Someone who has left since the list was made (a 404) is left out.
    async profiles(ids) {
        const read = await Promise.all(ids.map((id) => this.profile(id).catch((error) => {
            if (error instanceof ApiError && error.status === 404)
                return null;
            throw error;
        })));
        return read.filter((p) => p !== null);
    }
    // Everyone who liked you, with what they said and whether you took their number. Only in the results phase.
    likesYou() {
        return this.request('GET', '/likes-you');
    }
    // Take the number of someone who liked you. It is final, and uses one of your takes. They are told, with your name. Taking it again
    // gives the same answer and uses nothing.
    take(profileId) {
        return this.request('POST', `/likes-you/${encodeURIComponent(profileId)}/take`);
    }
    // Take back a like, until the like phase ends. It is as if it were never sent, and you have it to send again.
    unlike(profileId) {
        return this.request('DELETE', `/like/${encodeURIComponent(profileId)}`);
    }
    // A like is a few words, once, to someone in your dating pool. It can't be changed: take it back and send another.
    like(profileId, text) {
        const json = { profile_id: profileId, text };
        return this.request('POST', '/like', { json });
    }
    // The likes you sent this round, each with whether its number was taken and, if so, by whom (their name, not their number).
    likes() {
        return this.request('GET', '/likes');
    }
    // Who you have rejected this round. A reject can be taken back until the like phase ends, and is final after that.
    rejects() {
        return this.request('GET', '/reject');
    }
    reject(profileId) {
        const json = { profile_id: profileId };
        return this.request('POST', '/reject', { json });
    }
    unreject(profileId) {
        return this.request('DELETE', `/reject/${encodeURIComponent(profileId)}`);
    }
}
// The spec's major and minor version must match ours.
export function compatible(info) {
    const theirs = String(info.api_version).split('.').slice(0, 2).join('.');
    return theirs === API_VERSION.split('.').slice(0, 2).join('.');
}
