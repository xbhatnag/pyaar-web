// The API's shapes, as named types. They come from the server (`npm run types` regenerates api-types.d.ts), so a
// field that the API renames or removes becomes a compile error here, not a surprise in a browser.

import type { components } from './api-types.js';

type Schemas = components['schemas'];

export type Account = Schemas['Account'];
export type Gender = Schemas['Gender'];
export type Contact = Schemas['Contact'];
export type LegalDocument = Schemas['LegalDocument'];
export type DocumentName = LegalDocument['document'];
export type LikesYou = Schemas['LikesYou'];
export type SentLike = Schemas['SentLike'];
// A profile is one object: your own (`GET /profiles/me`, whose `name` is null until you choose one) is what everyone else reads
// (whose `name` is null, as you are given it only with a number you took, or when someone took yours).
export type Profile = Schemas['Profile'];
export type Me = Profile;
export type Photo = Schemas['Photo'];
export type Phone = Schemas['Phone'];
export type Preferences = Schemas['Preferences'];
export type PreferencesIn = Schemas['PreferencesIn'];
export type Round = Schemas['Round'];
export type Phase = Round['phase'];
export type Attendance = Schemas['Attendance'];
export type SelfiePose = Schemas['SelfiePose'];
export type SelfiePoseChallenge = Schemas['SelfiePoseChallenge'];
export type ProfileUpdate = Schemas['ProfileUpdate'];
export type ServerInfo = Schemas['ServerInfo'];
export type Announcement = Schemas['Announcement'];
export type Rules = Schemas['Rules'];
// What the client reads at startup: who the server is and what it requires, as one object.
export type Info = ServerInfo & Rules;
export type Session = Schemas['Session'];
export type Transparency = Schemas['Transparency'];
