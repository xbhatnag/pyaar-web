// What this client says. The API carries facts, never sentences: each client decides what to warn about and in what
// words. This is the web client's wording.

// Every server is this: the API publishes no name.
export const NAME = 'Pyaar';

import { ApiError } from './api.js';
import type { Info, Round } from './types.js';

export function waitText(seconds: number | null | undefined): string {
  if (!seconds) return 'a little while';
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)} hours`;
  return `${Math.round(seconds / 86400)} days`;
}

// A moment the server gave (a UTC timestamp), in this person's own time and language.
export function whenText(iso: string | null | undefined): string {
  if (!iso) return 'later';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// A moment relative to now, in this person's language: "in 3 hours", "2 days ago", "now". (The exact date is `whenText`, which
// the page keeps for a tooltip.) Hours are used up to two days, so "tomorrow" never stands for a span of 24 to 36 hours.
export function relativeText(iso: string | null | undefined, now: number = Date.now(), locale?: string): string {
  if (!iso) return 'later';
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (abs < 45) return format.format(0, 'second');
  if (abs < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (abs < 48 * 3600) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.round(seconds / 86400), 'day');
}

// Where the server is, for the front door. A round starts when people can ask each other out: when its like phase opens.
export function roundStatusText(round: Round, periodDays: number, now: number = Date.now(), locale?: string): string {
  // Before that (waiting or joining) it is this round that is coming; after it, the next one, a period later.
  const started = round.phase === 'like' || round.phase === 'results';
  const starts = new Date(new Date(round.like_opens_at).getTime() + (started ? periodDays * 24 * 3600 * 1000 : 0));
  return `Round ${started ? round.number + 1 : round.number} starts ${dayText(starts, now, locale)}`;
}

// A day, as the front door and the joining page say it: how far off, then the date. "tomorrow (Tuesday, Dec 29)". It is
// counted in calendar days where the reader is, never in hours.
export function dayText(day: string | Date, now: number = Date.now(), locale?: string): string {
  const at = new Date(day);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(at) - midnight(new Date(now))) / (24 * 3600 * 1000));
  const away = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
  return `${away} (${at.toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric' })})`;
}

// A number of days, in months where it is a whole number of them (30 days each).
export function periodText(days: number): string {
  const [count, unit] = days % 30 === 0 ? [days / 30, 'month'] : [days, 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

// A number as the API takes it: a + and the digits. People type spaces, dashes and brackets, which are dropped.
// Null where what was typed can't be a number.
// A US number needs no +1: ten digits are taken to be one. Another country's is written with its + and code.
export function cleanPhone(typed: string): string | null {
  const phone = typed.trim().replace(/[\s().-]/g, '');
  if (phone.startsWith('+')) return /^\+[0-9]{6,18}$/.test(phone) ? phone : null;
  const us = /^1?([0-9]{10})$/.exec(phone);
  return us ? `+1${us[1]}` : null;
}
export const PHONE_HELP = 'Write the number like 111-222-3333.';

// A US number as people read it, 111-222-3333. Any other stays as the API gives it.
export function formatPhone(number: string): string {
  const us = /^\+1([0-9]{3})([0-9]{3})([0-9]{4})$/.exec(number);
  return us ? `${us[1]}-${us[2]}-${us[3]}` : number;
}

// What is being typed into a phone field, with the dashes put in. A number that starts with + is left alone, unless it is a
// whole US number (as a browser fills one in). US numbers never start with 1, so a leading 1 is the country code: dropped.
export function typedPhone(typed: string): string {
  if (typed.startsWith('+')) {
    const full = cleanPhone(typed);
    return full ? formatPhone(full) : typed;
  }
  const digits = typed.replace(/[^0-9]/g, '').replace(/^1/, '').slice(0, 10);
  return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)].filter(Boolean).join('-');
}



// What to tell someone who joined a round that took place, and was left out of it.
export const LEFT_OUT_TEXT =
  'No dating pool could be made for you in this round: nobody who joined fits your preferences and has you in theirs, or there was no room for you. You can join the next round.';

// What each part of a profile that falls short asks of the person, using the server's own numbers where it published them.
export function missingText(parts: readonly string[], info?: Partial<Info> | null): string[] {
  const rules = info?.profile;
  const photos = rules?.photos;
  return parts.map((part) => {
    switch (part) {
      case 'name':
        return 'Choose your name.';
      case 'gender':
        return 'Say your gender.';
      case 'preferences':
        return 'Say who you would like to meet, and their age range.';
      case 'photos':
        return photos ? `Have ${photos.min === photos.max ? photos.max : `${photos.min} to ${photos.max}`} photo${photos.max === 1 ? '' : 's'}.` : 'Check your photos.';
      case 'selfie_pose':
        return 'Make your selfie-pose video.';
      default:
        return `Fix: ${part}.`;
    }
  });
}

// An error in this client's words, from the machine-readable parts the server sent.
export function explain(error: unknown, info: Partial<Info> | null = null): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : String(error);
  const body = error.body as { note?: string; missing?: string[]; minimum_age?: number; guesses_left?: number; resume_at?: string; available_at?: string };
  if (error.status === 0) return "Can't reach the server. Check your connection and try again.";
  if (error.status === 429) return `Too many requests. Try again in ${waitText(error.retryAfter)}.`;
  switch (error.detail) {
    case 'account_suspended':
      return `This account is suspended.${body.note ? ` ${body.note}` : ''}`;
    case 'incomplete':
      return `Your profile isn't ready to join with yet. ${missingText(body.missing ?? [], info).join(' ')}`;
    case 'wrong_phase':
      return 'That can’t be done in this part of the round.';
    case 'not_attending':
      return 'You are not in this round.';
    case 'no_sends_left':
      return 'You have sent all the likes you can in this round.';
    case 'already_taken':
      return 'You already took their number.';
    case 'no_takes_left':
      return 'You have taken all the numbers you can in this round.';
    case 'rejected':
      return 'You rejected them. Take that back first if you want to like them.';
    case 'phone_in_use':
      return 'Another account already has that phone number.';
    case 'phone_delay':
      return `An account with that number was deleted recently. It can make a new one from ${whenText(body.available_at)}.`;
    case 'pose_expired':
      return 'Time ran out before the video was sent. Start again: you will be given a new pose.';
    case 'pose_not_requested':
      return 'Ask for a pose first, then record.';
    case 'selfie_pose_set':
      return 'Your selfie-pose video is already saved, and it can’t be replaced.';
    case 'too_young':
      return `You must be at least ${body.minimum_age} to use this server.`;
    case 'wrong_code':
      return body.guesses_left === undefined ? 'That code is wrong.' : `That code is wrong (${body.guesses_left} guesses left).`;
    case 'no_code':
    case 'code_unusable':
      return 'That code no longer works: it may have expired, or been guessed wrong too often. Ask for a new one.';
    case 'name_locked':
      return 'Your name is set and can’t be changed.';
    case 'profile_locked':
      return 'Your profile is locked until this round ends.';
    case 'already_liked':
      return 'You already liked them. A like is made once: take it back first if you want to send a different one.';
    default:
      return error.detail;
  }
}
