// Your profile and whom you would like to meet, on one page, without boxes: your name, your photos, your gender, who you
// are interested in and their ages (and, where the server asks for it, your selfie-pose video). There is no save button:
// every change is saved as it is made.

import { needMe, type Ctx } from '../ctx.js';
import { h, type Child } from '../dom.js';
import { AGE_SLIDER_MAX, GENDERS, GENDER_LABELS, preferenceValues, toPreferences, type PreferenceValues } from '../profileForm.js';
import type { Gender } from '../types.js';
import { button, errorSlot, photoImg, run } from '../ui.js';
import { selfiePose } from './selfie.js';

export function profile(ctx: Ctx): HTMLElement {
  const { api, info } = ctx;
  const me = needMe(ctx);
  const errors = errorSlot();
  // Saves go one at a time, in the order the changes were made, so that an older one never lands on top of a newer one.
  let queue: Promise<unknown> = Promise.resolve();
  const save = (action: () => Promise<unknown>) => {
    queue = queue.then(() => run(null, errors, info, action));
  };
  const saveProfile = (body: { name?: string; gender?: Gender }) =>
    save(async () => {
      ctx.me = await api.patchProfile(body);
      await ctx.refresh(); // (the bar is called by your name)
      greet();
    });

  const greeting = h('div', {});
  // A name is set once and never changes. Until there is one, this is where it is typed: it is saved on Enter or on leaving
  // the field, so the field itself says that it is for good.
  function greet(): void {
    const name = needMe(ctx).name;
    if (name !== null) {
      greeting.replaceChildren(h('h1', {}, `Hi ${name}!`));
      return;
    }
    if (greeting.querySelector('input')) return; // (leave what is being typed)
    const input = h('input', { class: 'name', maxlength: 50, autocomplete: 'given-name', placeholder: 'Your name (can’t be changed)', 'aria-label': 'Name' });
    input.addEventListener('change', () => {
      const typed = input.value.trim();
      if (typed) saveProfile({ name: typed });
    });
    greeting.replaceChildren(input);
  }
  greet();

  const gender = choices(
    'Gender',
    'radio',
    (g) => me.gender === g,
    (g) => saveProfile({ gender: g }),
  );
  const preferences = h('div', { class: 'preferences' });
  api.preferences().then(
    (current) => preferences.replaceChildren(...preferenceFields(ctx, preferenceValues(current.interested_in.length ? current : null, info.age.minimum), save)),
    (error) => errors.show(error, info),
  );

  const pictures = photos(ctx);
  // Once a round you joined has started, photos, gender and preferences are fixed until it closes (the server refuses a
  // change). `inert` covers what is drawn inside later too.
  const note = h('p', { class: 'lock-note', hidden: true }, 'You can’t edit your profile because you’re still in a round');
  api.attendance().then(
    (mine) => {
      if (!mine.profile_locked) return;
      note.hidden = false;
      for (const part of [gender, preferences]) part.setAttribute('inert', '');
      pictures?.classList.add('locked');
    },
    (error) => errors.show(error, info),
  );

  const top = h('div', {}, greeting, note);

  return h('div', { class: 'profile-page' }, top, pictures, gender, preferences, selfiePose(ctx), errors);
}

// A titled group of controls. Not a fieldset and legend: Safari draws one that is added after the page has loaded too tall,
// until something changes on the page, and then everything under it jumps.
function group(name: string, title: Child[], ...children: Child[]): HTMLElement {
  const id = `${name}-title`;
  return h('div', { class: 'group', role: 'group', 'aria-labelledby': id }, h('p', { class: 'group-title', id }, title), ...children);
}

// Woman, Man, Non-binary, side by side: one of them (radio), or any of them (checkbox).
function choices(title: string, type: 'radio' | 'checkbox', checked: (g: Gender) => boolean, changed: (g: Gender, input: HTMLInputElement) => void): HTMLElement {
  const name = type === 'radio' ? 'gender' : 'interested';
  return group(
    name,
    [title],
    h(
      'div',
      { class: 'row' },
      GENDERS.map((gender) => {
        const input = h('input', { type, name, value: gender, checked: checked(gender) });
        input.addEventListener('change', () => changed(gender, input));
        return h('label', { class: 'check' }, input, ` ${GENDER_LABELS[gender]}`);
      }),
    ),
  );
}

// Whom you would like to meet: who, and how old. Private, and saved apart from the profile. There is nothing to save until
// someone is ticked, and the last one ticked stays ticked, since the server needs at least one.
function preferenceFields(ctx: Ctx, values: PreferenceValues, save: (action: () => Promise<unknown>) => void): HTMLElement[] {
  const { api } = ctx;
  const store = () => {
    if (!values.interestedIn.length) return;
    const body = toPreferences(values);
    save(() => api.putPreferences(body));
  };
  const interested = choices(
    'Interested in',
    'checkbox',
    (g) => values.interestedIn.includes(g),
    (gender, input) => {
      const now = new Set(values.interestedIn);
      if (input.checked) now.add(gender);
      else now.delete(gender);
      if (!now.size) {
        input.checked = true;
        return;
      }
      values.interestedIn = GENDERS.filter((g) => now.has(g));
      store();
    },
  );
  return [interested, ageRange(ctx.info.age.minimum, values, store)];
}

// Two handles on one track, from the server's youngest to the slider's end.
function ageRange(minimum: number, values: PreferenceValues, store: () => void): HTMLElement {
  const clamp = (typed: string) => Math.min(AGE_SLIDER_MAX, Math.max(minimum, Number(typed)));
  const handle = (value: number, label: string) => h('input', { type: 'range', min: minimum, max: AGE_SLIDER_MAX, step: 1, value: String(value), 'aria-label': label });
  const low = handle(clamp(values.ageMin), 'Youngest age');
  const high = handle(clamp(values.ageMax), 'Oldest age');
  const shown = h('output', {});
  const track = h('div', { class: 'age-range' }, low, high);
  const draw = () => {
    shown.textContent = `${low.value}–${high.value}`;
    // (where the filled part of the track begins and ends; set from script, which the content policy allows)
    const at = (input: HTMLInputElement) => `${((Number(input.value) - minimum) / (AGE_SLIDER_MAX - minimum)) * 100}%`;
    track.style.setProperty('--from', at(low));
    track.style.setProperty('--to', at(high));
    // Where the handles meet, one covers the other: in the upper half the lower one is on top, so it can be pulled away.
    track.classList.toggle('low-on-top', Number(low.value) > (minimum + AGE_SLIDER_MAX) / 2);
  };
  for (const [input, other] of [[low, high], [high, low]] as const) {
    input.addEventListener('input', () => {
      // a handle stops at the other one
      if (input === low ? Number(input.value) > Number(other.value) : Number(input.value) < Number(other.value)) input.value = other.value;
      draw();
    });
    input.addEventListener('change', () => {
      values.ageMin = low.value;
      values.ageMax = high.value;
      store();
    });
  }
  draw();
  return group('age', ['Age range: ', shown], track);
}

// Your photos in a row that scrolls sideways, each with a delete that shows when pointed at, and the button that adds more.
function photos(ctx: Ctx): HTMLElement | null {
  const { api, info } = ctx;
  const rule = info.profile.photos;
  if (rule.max === 0) return null; // a server that doesn't use photos
  const errors = errorSlot();
  const bar = h('div', { class: 'photo-bar' });
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true });
  const add = button('Add photos', { class: 'primary', onclick: () => input.click() });
  const draw = () => {
    const mine = needMe(ctx).photos;
    // The server refuses to go below its minimum, so the last needed photo can't be deleted: add the new one first.
    const needed = mine.length <= rule.min;
    add.hidden = mine.length >= rule.max;
    bar.replaceChildren(
      ...mine.map((photo, index) =>
        h(
          'figure',
          {},
          photoImg(api, photo, `your photo ${index + 1}`),
          button('×', {
            class: 'delete',
            'aria-label': `Delete photo ${index + 1}`,
            disabled: needed,
            title: needed ? `This server needs at least ${rule.min} photo${rule.min === 1 ? '' : 's'}: add another first.` : 'Delete',
            onclick: async (event) => {
              const done = await run(event.target as HTMLButtonElement, errors, info, () => api.deletePhoto(photo.id));
              if (done !== undefined) {
                await ctx.refresh();
                draw();
              }
            },
          }),
        ),
      ),
      add,
    );
  };
  input.addEventListener('change', async () => {
    add.disabled = true;
    for (const file of Array.from(input.files ?? [])) {
      const added = await run(null, errors, info, () => api.addPhoto(file));
      if (added) await ctx.refresh();
      else break;
    }
    input.value = '';
    add.disabled = false;
    draw();
  });
  draw();
  return h('div', {}, bar, input, errors);
}
