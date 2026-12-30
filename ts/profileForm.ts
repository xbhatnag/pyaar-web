// The profile page's logic, apart from how it looks: what its controls start from, and the request body they make. The
// server stays the authority on what is allowed.
//
// A profile (name, gender) and a person's preferences (whom they would like to meet, and how old) are two resources with their
// own routes.

import type { Gender, Preferences, PreferencesIn } from './types.js';

export const GENDERS: readonly Gender[] = ['woman', 'man', 'non_binary'];

// How each is written on a page. (The API's words are for programs: `non_binary`.)
export const GENDER_LABELS: Record<Gender, string> = { woman: 'Woman', man: 'Man', non_binary: 'Non-binary' };

export const DEFAULT_AGE_MIN = 18;
export const AGE_SLIDER_MAX = 35; // where the age slider ends

export interface PreferenceValues {
  interestedIn: Gender[];
  ageMin: string; // as a slider gives it: text
  ageMax: string;
}

// What the controls start from: the person's current preferences (nothing is set until they first choose).
export function preferenceValues(current: Preferences | null = null, minimum = DEFAULT_AGE_MIN): PreferenceValues {
  return {
    interestedIn: [...(current?.interested_in ?? [])],
    ageMin: String(current?.age_min ?? minimum),
    ageMax: String(current?.age_max ?? AGE_SLIDER_MAX),
  };
}

// The body for PUT /preferences.
export function toPreferences(values: PreferenceValues): PreferencesIn {
  return { interested_in: [...values.interestedIn], age_min: Number(values.ageMin), age_max: Number(values.ageMax) };
}
