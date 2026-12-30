// The server's terms of service and privacy policy. Nobody is asked to agree again when one changes: people are given
// notice, and this is where the client works out what to say. What a person has already been told about is kept in this
// browser, so each change is pointed out once.

import type { Api, Storage_ } from './api.js';
import type { DocumentName, LegalDocument } from './types.js';

export type Legal = Record<DocumentName, LegalDocument | null>;

export const DOCUMENT_NAMES: readonly DocumentName[] = ['terms', 'policy'];
export const LABELS: Record<DocumentName, string> = { terms: 'terms of service', policy: 'privacy policy' };

const KEY = 'pyaar.legal.seen';

// What is in effect now. A server with no such document answers 404, which here is null: it has none.
export async function loadLegal(api: Api): Promise<Legal> {
  const get = (name: DocumentName) =>
    api.legal(name).catch((error: unknown) => {
      if ((error as { status?: number }).status === 404) return null;
      throw error;
    });
  const [terms, policy] = await Promise.all([get('terms'), get('policy')]);
  return { terms, policy };
}

export interface LegalNotice {
  key: string; // what is remembered once it has been shown
  text: string;
  href: string; // where the new document can be read
}

const readSeen = (storage: Storage_ | null): Set<string> => {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((s): s is string => typeof s === 'string') : []);
  } catch {
    return new Set();
  }
};

// What to tell someone who is signed in: a document that has changed since they last looked, or one that has been
// announced and not yet taken effect. The first time a browser sees a document there is nothing to say (they have just
// read it, or agreed to it at signup): it is only remembered.
export function pendingNotices(legal: Legal, storage: Storage_ | null): LegalNotice[] {
  const seen = readSeen(storage);
  const out: LegalNotice[] = [];
  const first: string[] = [];
  for (const name of DOCUMENT_NAMES) {
    const doc = legal[name];
    if (!doc) continue;
    const label = LABELS[name];
    const known = [...seen].some((k) => k.startsWith(`${name}:`));
    const now = `${name}:${doc.effective_date}`;
    if (!seen.has(now)) {
      if (known) out.push({ key: now, text: `The ${label} changed on ${doc.effective_date}.`, href: `#/legal/${name}` });
      else first.push(now);
    }
    if (doc.succeeded_by) {
      const next = `${name}:${doc.succeeded_by}`;
      if (!seen.has(next)) out.push({ key: next, text: `The ${label} will change on ${doc.succeeded_by}.`, href: `#/legal/${name}/${doc.succeeded_by}` });
    }
  }
  if (first.length) markSeen(storage, first);
  return out;
}

export function markSeen(storage: Storage_ | null, keys: readonly string[]): void {
  if (!storage) return;
  const seen = readSeen(storage);
  for (const key of keys) seen.add(key);
  storage.setItem(KEY, JSON.stringify([...seen]));
}
