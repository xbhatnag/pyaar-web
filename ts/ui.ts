// Small shared pieces of interface.

import type { Api } from './api.js';
import { h, type Attrs, type Child } from './dom.js';
import type { Photo, Profile, SelfiePose, Info } from './types.js';
import { explain, formatPhone, relativeText, whenText } from './wording.js';

// A moment as people think of it ("in 3 hours"), with the exact date for whoever hovers over it or reads the markup.
export function when(iso: string | null | undefined, now: number = Date.now()): HTMLElement {
  return h('time', { datetime: iso ?? null, title: whenText(iso) }, relativeText(iso, now));
}

export function field(label: string, control: Node, hint?: string): HTMLLabelElement {
  return h('label', { class: 'field' }, h('span', { class: 'label' }, label), control, hint ? h('small', { class: 'hint' }, hint) : null);
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'card' }, title ? h('h2', {}, title) : null, ...children);
}

export function notice(text: string, kind: 'warn' | 'info' | 'error' = 'warn'): HTMLElement {
  return h('p', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text);
}

// A place to show the last error, and a function to fill or clear it.
export interface ErrorSlot extends HTMLDivElement {
  show(error: unknown, info?: Partial<Info> | null): void;
}

export function errorSlot(): ErrorSlot {
  const slot = h('div', { class: 'errors', 'aria-live': 'polite' }) as ErrorSlot;
  slot.show = (error, info = null) => {
    if (!error) return slot.replaceChildren();
    slot.replaceChildren(notice(Array.isArray(error) ? error.join(' ') : explain(error, info), 'error'));
    return undefined;
  };
  return slot;
}

// Run an async action for a button: disabled while it runs, and any failure shown in `slot`. Resolves to the action's
// result, or undefined if it failed (the error is then on the page).
export async function run<T>(button: HTMLButtonElement | null, slot: ErrorSlot, info: Partial<Info> | null, action: () => Promise<T>): Promise<T | undefined> {
  if (button) button.disabled = true;
  slot.show(null);
  try {
    return await action();
  } catch (error) {
    slot.show(error, info);
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

// A number you took, as a link that starts a text to them, saying who you are.
export function textLink(theirs: { name: string; phone: string }, myName: string): HTMLElement {
  const body = encodeURIComponent(`Hey ${theirs.name}, it's ${myName}!`);
  return h('a', { href: `sms:${theirs.phone}?body=${body}` }, formatPhone(theirs.phone));
}

// An <img> for a photo. Photos need the Authorization header, so they are fetched with it and shown from a blob.
export function photoImg(api: Api, photo: Photo, alt = 'photo'): HTMLImageElement {
  const img = h('img', { class: 'photo', alt, loading: 'lazy' });
  api.photoURL(photo.id).then(
    (url) => {
      img.src = url;
    },
    () => {
      img.alt = 'photo unavailable';
    },
  );
  return img;
}

// A selfie-pose video, with the pose the person was asked to hold written under it. `profileId` is the profile it belongs
// to (that is what it is fetched by). Like a photo it needs the Authorization header, so it is fetched with it and played
// from a blob. It has no sound (the client never records any).
export function selfieVideo(api: Api, profileId: string, selfie: SelfiePose, label = 'Selfie pose'): HTMLElement {
  const video = h('video', { class: 'selfie-video', controls: true, playsinline: true, preload: 'metadata', loop: true, 'aria-label': `${label}: ${selfie.pose}` });
  video.muted = true;
  const caption = h('figcaption', { class: 'selfie-caption' }, h('strong', {}, `${label}: `), selfie.pose);
  api.selfiePoseURL(profileId).then(
    (url) => {
      video.src = url;
    },
    () => caption.append(' (the video is unavailable)'),
  );
  return h('figure', { class: 'selfie' }, video, caption);
}

// What anyone reads on a profile: what they said in their last round. Their name is not here (it is null on everyone's profile
// but your own, and is given to someone who accepts their like), and neither are their gender or age. The photos are shown
// beside it, not in it.
export function profileBody(profile: Profile): HTMLElement {
  return h(
    'div',
    { class: 'profile' },
    profile.name ? h('h3', {}, profile.name) : null,
    profile.said ? h('blockquote', { class: 'said' }, h('p', { class: 'asked' }, 'Said to someone last round'), h('p', {}, profile.said)) : null,
  );
}

export function button(label: string, attrs: Attrs = {}): HTMLButtonElement {
  return h('button', { type: 'button', ...attrs }, label);
}
