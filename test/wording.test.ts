import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPhone, explain, formatPhone, periodText, typedPhone, relativeText, roundStatusText, waitText } from '../ts/wording.js';
import { round } from './helpers.js';

test('the front door says when the next round starts', () => {
  const now = Date.parse('2026-12-17T00:00:00Z'); // the helper's round starts (likes open) on the 21st
  assert.match(roundStatusText(round('waiting'), 7, now, 'en'), /^Round 7 starts in 4 days \(.+\)$/);
  assert.match(roundStatusText(round('join'), 7, now, 'en'), /^Round 7 starts in 4 days \(.+\)$/);
  assert.match(roundStatusText(round('like'), 7, now, 'en'), /^Round 8 starts in 11 days \(.+\)$/);
  assert.match(roundStatusText(round('results'), 7, now, 'en'), /^Round 8 starts in 11 days \(.+\)$/);
  // Near the start it is days still, by the calendar, and never hours.
  const starts = Date.parse(round('join').like_opens_at);
  const noon = new Date(starts).setHours(12, 0, 0, 0);
  const at = (now: number) => roundStatusText(round('join', { like_opens_at: new Date(noon).toISOString() }), 7, now, 'en');
  assert.match(at(noon - 3600 * 1000), /^Round 7 starts today \(/);
  assert.match(at(noon - 24 * 3600 * 1000), /^Round 7 starts tomorrow \(/);
});
import { ApiError } from '../ts/api.js';

test('a moment is told relative to now', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  const say = (seconds: number) => relativeText(at(seconds), now, 'en');
  assert.equal(say(10), 'now');
  assert.equal(say(-10), 'now');
  assert.equal(say(5 * 60), 'in 5 minutes');
  assert.equal(say(-100 * 60), '2 hours ago'); // (rounded to the nearest hour)
  assert.equal(say(3 * 3600), 'in 3 hours');
  assert.equal(say(30 * 3600), 'in 30 hours'); // not "tomorrow": hours are kept for two days
  assert.equal(say(-47 * 3600), '47 hours ago');
  assert.equal(say(3 * 86400), 'in 3 days');
  assert.equal(say(-5 * 86400), '5 days ago');
  assert.equal(relativeText(null, now, 'en'), 'later');
});

test('waits', () => {
  assert.equal(waitText(null), 'a little while');
  assert.equal(waitText(30), '30 seconds');
  assert.equal(waitText(300), '5 minutes');
  assert.equal(waitText(7200), '2 hours');
  assert.equal(waitText(3 * 86400), '3 days');
});


test('a wait is said in months where it is a whole number of them', () => {
  assert.equal(periodText(1), '1 day');
  assert.equal(periodText(7), '7 days');
  assert.equal(periodText(30), '1 month');
  assert.equal(periodText(90), '3 months');
});

test('a US number needs no +1, and another country’s is written with its +', () => {
  for (const us of [' +1 (415) 555-0123 ', '415-555-0123', '(415) 555.0123', '14155550123']) assert.equal(cleanPhone(us), '+14155550123', us);
  assert.equal(cleanPhone('+44 20 7946 0958'), '+442079460958');
  for (const bad of ['555-0123', '415555012345', '+12', 'phone', '', '415 abc 0123']) assert.equal(cleanPhone(bad), null, bad);
});

test('numbers are shown as 111-222-3333, and the dashes go in as one types', () => {
  assert.equal(formatPhone('+14155550123'), '415-555-0123');
  assert.equal(formatPhone('+442079460958'), '+442079460958');
  const typed = ['4', '415', '4155', '415-5550', '4155550123', '1 (415) 555-0123', '+1 415 555 0123', '41555501239'].map(typedPhone);
  assert.deepEqual(typed, ['4', '415', '415-5', '415-555-0', '415-555-0123', '415-555-0123', '415-555-0123', '415-555-0123']);
  assert.equal(typedPhone('+44 20'), '+44 20');
});

test('errors are explained from their machine-readable parts', () => {
  const err = (status, detail, body = {}, retry = null) => new ApiError(status, detail, body, retry);
  assert.match(explain(err(403, 'account_suspended', { note: 'Rule 3.' }), null), /^This account is suspended\. Rule 3\.$/);
  assert.equal(explain(err(429, 'rate_limited', {}, 300)), 'Too many requests. Try again in 5 minutes.');
  assert.match(explain(err(409, 'incomplete', { missing: ['photos', 'selfie_pose'] })), /photos.*selfie-pose video/);
  assert.match(explain(err(400, 'wrong_code', { guesses_left: 4 })), /4 guesses left/);
  assert.match(explain(err(409, 'already_liked', {})), /You already liked them\. A like is made once: take it back first if you want to send a different one\./);
  assert.match(explain(err(409, 'wrong_phase', {})), /this part of the round/);
  assert.match(explain(err(400, 'wrong_code', {})), /^That code is wrong\.$/); // (a phone code says no more)
  assert.match(explain(err(409, 'phone_in_use', {})), /Another account already has that phone number/);
  assert.match(explain(err(403, 'too_young', { minimum_age: 18 })), /at least 18/);
  assert.match(explain(err(409, 'phone_delay', { available_at: '2026-12-27T12:00:00Z' })), /deleted recently\. It can make a new one from .*2026/);
  assert.match(explain(err(0, 'unreachable')), /Can't reach the server/);
  assert.equal(explain(err(422, 'phone: not valid')), 'phone: not valid');
});
