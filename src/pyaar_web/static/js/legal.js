// The server's terms of service and privacy policy. Nobody is asked to agree again when one changes: people are given
// notice, and this is where the client works out what to say. What a person has already been told about is kept in this
// browser, so each change is pointed out once.
export const DOCUMENT_NAMES = ['terms', 'policy'];
export const LABELS = { terms: 'terms of service', policy: 'privacy policy' };
const KEY = 'pyaar.legal.seen';
// What is in effect now. A server with no such document answers 404, which here is null: it has none.
export async function loadLegal(api) {
    const get = (name) => api.legal(name).catch((error) => {
        if (error.status === 404)
            return null;
        throw error;
    });
    const [terms, policy] = await Promise.all([get('terms'), get('policy')]);
    return { terms, policy };
}
const readSeen = (storage) => {
    try {
        const stored = JSON.parse(storage?.getItem(KEY) ?? '[]');
        return new Set(Array.isArray(stored) ? stored.filter((s) => typeof s === 'string') : []);
    }
    catch {
        return new Set();
    }
};
// What to tell someone who is signed in: a document that has changed since they last looked, or one that has been
// announced and not yet taken effect. The first time a browser sees a document there is nothing to say (they have just
// read it, or agreed to it at signup): it is only remembered.
export function pendingNotices(legal, storage) {
    const seen = readSeen(storage);
    const out = [];
    const first = [];
    for (const name of DOCUMENT_NAMES) {
        const doc = legal[name];
        if (!doc)
            continue;
        const label = LABELS[name];
        const known = [...seen].some((k) => k.startsWith(`${name}:`));
        const now = `${name}:${doc.effective_date}`;
        if (!seen.has(now)) {
            if (known)
                out.push({ key: now, text: `The ${label} changed on ${doc.effective_date}.`, href: `#/legal/${name}` });
            else
                first.push(now);
        }
        if (doc.succeeded_by) {
            const next = `${name}:${doc.succeeded_by}`;
            if (!seen.has(next))
                out.push({ key: next, text: `The ${label} will change on ${doc.succeeded_by}.`, href: `#/legal/${name}/${doc.succeeded_by}` });
        }
    }
    if (first.length)
        markSeen(storage, first);
    return out;
}
export function markSeen(storage, keys) {
    if (!storage)
        return;
    const seen = readSeen(storage);
    for (const key of keys)
        seen.add(key);
    storage.setItem(KEY, JSON.stringify([...seen]));
}
