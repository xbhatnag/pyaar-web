// The parts of a round that are about other people: your dating pool (like) and the likes you were sent (results). Each is a grid
// of photos, one tile per person, and tapping a photo opens a card. The round page puts the one for its phase on the page.

import type { Api } from '../api.js';
import { needMe, type Ctx } from '../ctx.js';
import { h, mount, type Child } from '../dom.js';
import type { Attendance, Contact, LikesYou, Photo, Profile, SelfiePose } from '../types.js';
import { button, errorSlot, photoImg, profileBody, run, section, selfieVideo, textLink, type ErrorSlot } from '../ui.js';
import { dayText, formatPhone } from '../wording.js';

// The parts of an overlay that only lay things out: they are invisible, so clicking them is clicking the dimmed page.
const BARE = '.sheets, .viewer, .viewer-stage, .viewer-nav';

const closeButton = (close: () => void): HTMLButtonElement => button('✕', { class: 'close-x', 'aria-label': 'Close', title: 'Close', onclick: close });

// Something in the foreground, over the dimmed page: a person's profile. It places its own close X. It also closes with
// Escape, and by clicking the dimmed page. Plain elements rather than <dialog>, so it behaves the same everywhere.
function foreground(label: string, close: () => void, content: Child[]): HTMLElement {
  const sheets = h('div', { class: 'sheets split', role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: -1 }, content);
  const backdrop = h('div', {
    class: 'overlay',
    onclick: (event) => {
      const at = event.target as Element;
      if (at === backdrop || at.matches(BARE)) close();
    },
  }, sheets);
  backdrop.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  setTimeout(() => sheets.focus(), 0); // so the keyboard is in the cards, and Escape reaches it
  return backdrop;
}

// One person in a grid: their first photo (or a blank). Nothing on a tile decides: tapping the photo calls `open`, and the
// card it opens is where you do. `badge` is something to show in the photo's bottom right corner, and `caption` a line under
// it. Names are not known (but for someone who took your number), so `label`, a position in this grid, is only for screen readers.
function tile(api: Api, card: Profile, label: string, open: () => void, badge: HTMLElement | null = null, caption: Child = null): HTMLElement {
  const first: Photo | undefined = card.photos[0];
  const face = first ? photoImg(api, first, label) : h('span', { class: 'placeholder', 'aria-hidden': 'true' });
  return h(
    'div',
    { class: 'tile', 'data-id': card.id },
    h('div', { class: 'frame' }, button('', { class: 'photo-button', 'aria-label': `Open ${label}'s profile`, onclick: open }), h('span', { class: 'face' }, face), badge),
    caption ? h('div', { class: 'caption' }, caption) : null,
  );
}

// One person's photos, one at a time and as large as the window allows, with arrows when there is more than one. `step`
// moves through them (the arrow keys use it too).
function photoViewer(api: Api, label: string, profileId: string, photos: Photo[], selfie: SelfiePose | null): { el: HTMLElement; step: (by: number) => void } {
  // Their photos, then (if they made one) their selfie-pose video with the pose they were asked to hold written under it.
  const images: HTMLElement[] = photos.map((p, i) => photoImg(api, p, `${label}, photo ${i + 1}`));
  if (selfie) images.push(selfieVideo(api, profileId, selfie));
  const count = h('span', { class: 'viewer-count', 'aria-live': 'polite' });
  let at = 0;
  const step = (by: number) => {
    if (!images.length) return;
    at = (at + by + images.length) % images.length;
    images.forEach((item, i) => {
      item.hidden = i !== at;
      const playing = i !== at ? item.querySelector<HTMLVideoElement>('video') : null;
      if (playing && !playing.paused) playing.pause(); // a video you've moved on from stops
    });
    count.textContent = `${at + 1} / ${images.length}`;
  };
  step(0);
  const el = h(
    'div',
    { class: 'viewer' },
    h('div', { class: 'viewer-stage' }, images.length ? images : h('span', { class: 'placeholder', 'aria-hidden': 'true' })),
    images.length > 1
      ? h(
          'div',
          { class: 'viewer-nav' },
          button('‹', { 'aria-label': 'Previous', title: 'Previous', onclick: () => step(-1) }),
          count,
          button('›', { 'aria-label': 'Next', title: 'Next', onclick: () => step(1) }),
        )
      : null,
  );
  return { el, step };
}

// What someone said to you (or you to them), as a quote. `heading` says who, where that isn't plain.
function quote(text: string, heading?: string): HTMLElement {
  return h('blockquote', { class: 'answer' }, heading ? h('p', { class: 'asked' }, heading) : null, h('p', {}, text));
}

// At the bottom of an opened photo: what there is to read or write on the left, the buttons to its right.
const row = (left: Child, ...buttons: Child[]) => [h('div', { class: 'like-text' }, left), h('div', { class: 'like-buttons' }, buttons)];

// ---- a grid of people, and the card each opens ---------------------------------------------------------------------------

interface GalleryOptions {
  // Something to show in the bottom right corner of a person's photo.
  badge?: (card: Profile) => HTMLElement | null;
  // Something to say under their photo.
  caption?: (card: Profile) => Child;
  // At the bottom of their photo: what they said to you, and what you can do about them. `redraw` draws the grid again
  // (after a change), `close` closes the card.
  below: (card: Profile, errors: ErrorSlot, redraw: () => void, close: () => void) => Child;
  // What to say when there is nobody. Without it (the page has said already) there is nothing, and no "N people" over the grid.
  empty?: Child;
}

interface Gallery {
  root: HTMLElement;
  set(cards: Profile[]): void;
  redraw(): void;
  close(): void;
}

function gallery(ctx: Ctx, options: GalleryOptions): Gallery {
  const { api } = ctx;
  const root = h('div', { class: 'stack' });
  let cards: Profile[] = [];
  let opened: string | null = null; // the id of the person whose whole profile is showing

  const label = (card: Profile) => `Person ${cards.indexOf(card) + 1}`;

  // Close whatever card is showing, and put the keyboard back on the photo it came from.
  const close = () => {
    const was = opened;
    opened = null;
    draw();
    if (was) root.querySelector<HTMLElement>(`.tile[data-id="${was}"] .photo-button`)?.focus();
  };

  // One person's whole profile: their photos, straight on the dimmed page, and under them what they said last round, then what they
  // said to you and what you can do. The close X is at the corner of the screen.
  const profileCard = (card: Profile): HTMLElement => {
    const errors = errorSlot();
    const who = label(card);
    const photos = photoViewer(api, who, card.id, card.photos, card.selfie_pose ?? null);
    photos.el.append(h('div', { class: 'viewer-actions' }, profileBody(card), options.below(card, errors, draw, close), errors));
    const view = foreground(`${who}'s profile`, close, [photos.el, closeButton(close)]);
    view.addEventListener('keydown', (event) => {
      const at = event.target as Element;
      if (at.tagName === 'VIDEO' || at.tagName === 'TEXTAREA' || at.tagName === 'INPUT') return; // the arrows seek in a video, and move in a text box
      if (event.key === 'ArrowLeft') photos.step(-1);
      if (event.key === 'ArrowRight') photos.step(1);
    });
    return view;
  };

  const draw = () => {
    const card = cards.find((c) => c.id === opened);
    const showing = card ? profileCard(card) : null;
    document.body.classList.toggle('modal-open', showing !== null); // the page behind a card doesn't scroll
    if (!cards.length) {
      root.replaceChildren(...(options.empty ? [section('', options.empty)] : []));
      return;
    }
    const n = cards.length;
    root.replaceChildren(
      ...(options.empty ? [h('p', { class: 'hint' }, `${n} ${n === 1 ? 'person' : 'people'}`)] : []),
      h(
        'div',
        { class: 'grid' },
        cards.map((c) =>
          tile(api, c, label(c), () => {
            opened = c.id;
            draw();
          }, options.badge?.(c) ?? null, options.caption?.(c) ?? null),
        ),
      ),
      ...(showing ? [showing] : []),
    );
  };

  return {
    root,
    set(next) {
      cards = next;
      opened = null;
      draw();
    },
    redraw: draw,
    close,
  };
}

// ---- the dating pool (like) ------------------------------------------------------------------------------------------------

// What the empty box suggests, one after another.
const PROMPTS = ['Compliment them!', 'Plan a first date!', 'Introduce yourself!', 'Ask them a question!', 'Be respectful', 'Be yourself ❤️'];

// Shows these as the box's placeholder in turn, two seconds each, for as long as the box is on the page. The order is new each time.
function takeTurns(box: HTMLTextAreaElement, all: readonly string[]): void {
  const prompts = [...all];
  for (let i = prompts.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [prompts[i], prompts[j]] = [prompts[j]!, prompts[i]!];
  }
  let at = 0;
  box.placeholder = prompts[0]!;
  const timer = window.setInterval(() => {
    if (!box.isConnected) return window.clearInterval(timer);
    at = (at + 1) % prompts.length;
    box.placeholder = prompts[at]!;
  }, 2000);
}

// Everyone in your dating pool, in one grid of photos. Nothing on the grid decides: opening a photo shows the whole profile, and with
// it what you can do: like them, in a few words of your own, or reject them. A like and a reject can both be taken
// back while the like phase is on, and are final when it ends. The pool is the same for the whole like phase. (The round page only
// asks for it when the person is in the round and it took place.) `sentAt` is when the like phase ends and likes are seen.
export function datingPool(ctx: Ctx, mine: Attendance, sentAt: string): HTMLElement {
  const { api, info } = ctx;
  const root = h('div', { class: 'stack' }, h('p', { class: 'hint', role: 'status' }, 'Loading…'));
  const loadErrors = errorSlot();
  const max = info.rounds.message_max_length;
  let liked = new Map<string, string>(); // whom you liked, and what you said
  let rejected = new Set<string>();
  let sendsLeft = mine.sends_left;
  // Over the grid, two lines: how long asking is open and how many you can still ask, or, with none left, how many you asked
  // and how long you can change your mind.
  const top = h('p', { class: 'pool-line' });
  const slot = h('p', { class: 'pool-line', role: 'status' });
  const people = (n: number, more = '') => `${n}${more} ${n === 1 ? 'person' : 'people'}`;
  const says = () => {
    const out = sendsLeft <= 0;
    top.textContent = out ? `You've asked out ${people(liked.size)}.` : `You can ask people out until ${dayText(sentAt)}`;
    slot.textContent = out ? `You can change your mind until ${dayText(sentAt)}` : `You can ask out ${people(sendsLeft, liked.size ? ' more' : '')}`;
  };

  const gal = gallery(ctx, {
    empty: [h('p', {}, 'Your dating pool is empty.'), h('p', { class: 'hint' }, 'Nobody is in it: nobody could be found for you in this round.')],
    badge: (card) => {
      const text = liked.has(card.id) ? 'Liked' : rejected.has(card.id) ? 'Rejected' : null;
      return text ? h('span', { class: 'likes-you-badge', role: 'img', title: text, 'aria-label': text }, liked.has(card.id) ? '♥' : '✕') : null;
    },
    below: (card, errors, redraw, close) => {
      const mine = liked.get(card.id);
      if (mine !== undefined) {
        const unlike = () =>
          run(null, errors, info, () => api.unlike(card.id)).then((done) => {
            if (done === undefined) return;
            liked.delete(card.id);
            sendsLeft += 1;
            says();
            ctx.toast('Like taken back.');
            redraw();
          });
        return [
          h('div', { class: 'like-row' }, row(quote(mine), button("Don't send", { onclick: () => void unlike() }))),
          h('p', { class: 'hint like-note' }, `This message will be sent ${dayText(sentAt)}`),
        ];
      }
      const unreject = () =>
        run(null, errors, info, () => api.unreject(card.id)).then((done) => {
          if (done === undefined) return;
          rejected.delete(card.id);
          redraw();
        });
      if (rejected.has(card.id)) {
        return h('div', { class: 'like-row' }, row(
          h('p', { class: 'hint like-note' }, 'You rejected them. Until the like phase ends you can take it back; after that it is final.'),
          button('Take back my reject', { onclick: () => void unreject() }),
        ));
      }
      const text = h('textarea', { rows: 4, maxlength: max, 'aria-label': 'What you say to them' });
      takeTurns(text, PROMPTS);
      const count = h('small', { class: 'hint count' }, `0 / ${max}`);
      text.addEventListener('input', () => (count.textContent = `${text.value.length} / ${max}`));
      const send = button('Send message', { class: 'primary', type: 'submit' }) as HTMLButtonElement;
      const form = h('form', { class: 'like-row like-form', novalidate: true });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const said = text.value.trim();
        if (!said) return errors.show(['Write something first.']);
        const sent = await run(send, errors, info, () => api.like(card.id, said));
        if (sent === undefined) return undefined;
        liked.set(card.id, said);
        sendsLeft = Math.max(0, sendsLeft - 1);
        says();
        ctx.toast('Like sent.');
        redraw();
        return undefined;
      });
      const reject = button('Reject', {
        class: 'danger',
        title: 'Take them out of your round. They are not told. Until the like phase ends you can take it back; after that it is final.',
        onclick: async (event) => {
          const done = await run(event.target as HTMLButtonElement, errors, info, () => api.reject(card.id));
          if (done === undefined) return;
          rejected.add(card.id);
          close();
        },
      });
      if (sendsLeft <= 0) {
        const asked = `${liked.size} ${liked.size === 1 ? 'person' : 'people'}`;
        return h('div', { class: 'like-row' }, row(h('p', { class: 'hint like-note' }, `You've already asked out ${asked}. Change your mind about them before asking this person out.`), reject));
      }
      form.append(...row([text, count], send, reject));
      return form;
    },
  });

  const load = async () => {
    const got = await run(null, loadErrors, info, async () => {
      const [pool, sent, rejects] = await Promise.all([api.datingPool(), api.likes(), api.rejects()]);
      return { sent, rejects, profiles: await api.profiles(pool) } as const;
    });
    if (!got) {
      root.replaceChildren(loadErrors);
      return;
    }
    liked = new Map(got.sent.map((l) => [l.profile_id, l.text]));
    rejected = new Set(got.rejects);
    says();
    gal.set(got.profiles);
    root.replaceChildren(top, slot, gal.root);
  };
  void load();
  return root;
}

// ---- the likes you were sent (results) -----------------------------------------------------------------------------------------

export interface Standing {
  open: number; // who like you and are still to be answered (neither taken nor rejected)
  taken: number; // numbers you took
  asked: number; // whom you liked
}

// Everyone who liked you, with what they said. Opening a photo shows their profile and one button: take their number. It is final, it
// uses one of your takes, and they are told you took it (with your name). Not taking one tells nobody anything. A number you took is
// shown with its name, in the card and under their photo. `heading` is put over the grid, told where you stand.
export function likesYou(ctx: Ctx, mine: Attendance, heading: (at: Standing) => Child): HTMLElement {
  const { api, info } = ctx;
  const root = h('div', { class: 'stack' }, h('p', { class: 'hint', role: 'status' }, 'Loading…'));
  const loadErrors = errorSlot();
  let likes = new Map<string, LikesYou>();
  let contacts = new Map<string, Contact>(); // the numbers taken
  let takesLeft = mine.takes_left;
  let tookYours = new Map<string, string>(); // who took your number: their id and name
  let rejected = new Set<string>();
  let offering: string[] = []; // who likes you
  let asked = 0; // how many you liked
  const slot = h('div', { class: 'stack' });
  const says = () => {
    const open = offering.filter((id) => !contacts.has(id) && !rejected.has(id)).length;
    mount(slot, heading({ open, taken: contacts.size, asked }));
  };

  const tookText = (card: Profile) => (tookYours.has(card.id) ? `${tookYours.get(card.id)} took your number!` : null);
  const gal = gallery(ctx, {
    badge: (card) => {
      const text = contacts.has(card.id) ? 'You took their number' : tookText(card);
      if (text) return h('span', { class: 'likes-you-badge', role: 'img', title: text, 'aria-label': text }, '✓');
      return rejected.has(card.id) ? h('span', { class: 'likes-you-badge', role: 'img', title: 'Rejected', 'aria-label': 'Rejected' }, '✕') : null;
    },
    // Under their own photo: the name and number you took, and that they took yours.
    caption: (card) => {
      const taken = contacts.get(card.id);
      const took = tookText(card);
      if (!taken && !took) return null;
      return [
        taken ? h('p', {}, `${taken.name}: `, textLink(taken, needMe(ctx).name!)) : null,
        took ? h('p', {}, took) : null,
      ];
    },
    below: (card, errors, redraw, close) => {
      const like = likes.get(card.id);
      if (!like) return null;
      const said = h('div', { class: 'likes-you-note' }, quote(like.text));
      const taken = contacts.get(card.id);
      if (taken) {
        const number = h('div', { class: 'took-number' }, h('p', {}, h('strong', {}, taken.name)), h('p', { class: 'phone' }, formatPhone(taken.phone)), h('p', { class: 'hint' }, 'They know you took their number.'));
        return h('div', { class: 'like-row' }, row(said, number));
      }
      const take = async (event: Event) => {
        const got = await run(event.target as HTMLButtonElement, errors, info, () => api.take(card.id));
        if (got === undefined) return;
        contacts.set(card.id, got);
        rejected.delete(card.id); // (taking the number replaces a reject)
        like.taken = true;
        takesLeft = Math.max(0, takesLeft - 1);
        says();
        redraw();
      };
      // Saying no to them: it can be taken back until the round closes. They are not told.
      const reject = rejected.has(card.id)
        ? button('Take back my reject', {
            onclick: async (event) => {
              const done = await run(event.target as HTMLButtonElement, errors, info, () => api.unreject(card.id));
              if (done === undefined) return;
              rejected.delete(card.id);
              says();
              redraw();
            },
          })
        : button('Reject', {
            class: 'danger',
            onclick: async (event) => {
              const done = await run(event.target as HTMLButtonElement, errors, info, () => api.reject(card.id));
              if (done === undefined) return;
              rejected.add(card.id);
              says();
              close();
            },
          });
      const takeIt = takesLeft > 0 ? button('Take their number', { class: 'primary', onclick: (event) => void take(event) }) : null;
      return [
        h('div', { class: 'like-row' }, row(said, takeIt, reject)),
        takeIt ? null : h('p', { class: 'hint like-note' }, 'You have taken all the numbers you can in this round.'),
      ];
    },
  });

  const load = async () => {
    const got = await run(null, loadErrors, info, async () => {
      const [received, taken, sent, rejects] = await Promise.all([api.likesYou(), api.contacts(), api.likes(), api.rejects()]);
      // (everyone who liked you, and after them anyone else who took your number: you liked them, so their profile is yours to see)
      const took = sent.filter((l) => l.taken && l.name);
      const ids = new Set([...received, ...took].map((l) => l.profile_id));
      return { received, taken, took, rejects, asked: sent.length, profiles: await api.profiles([...ids]) } as const;
    });
    if (!got) {
      root.replaceChildren(loadErrors);
      return;
    }
    likes = new Map(got.received.map((l) => [l.profile_id, l]));
    contacts = new Map(got.taken.map((c) => [c.profile_id, c]));
    tookYours = new Map(got.took.map((l) => [l.profile_id, l.name as string]));
    rejected = new Set(got.rejects);
    offering = got.profiles.filter((p) => likes.has(p.id)).map((p) => p.id); // (those who can be seen)
    asked = got.asked;
    says();
    gal.set(got.profiles);
    root.replaceChildren(slot, gal.root);
  };
  void load();
  return root;
}

