import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preferenceValues, toPreferences } from '../ts/profileForm.js';

test('the preferences start from what the server holds, or from every age on the slider', () => {
  const values = preferenceValues({ interested_in: ['woman', 'non_binary'], age_min: 25, age_max: 30 });
  assert.deepEqual(values, { interestedIn: ['woman', 'non_binary'], ageMin: '25', ageMax: '30' });
  assert.deepEqual(preferenceValues(null), { interestedIn: [], ageMin: '18', ageMax: '35' });
  assert.deepEqual(preferenceValues(null, 21), { interestedIn: [], ageMin: '21', ageMax: '35' });
});

test('the preferences body has the genders ticked and the ages as numbers', () => {
  const values = preferenceValues(null);
  values.interestedIn = ['man'];
  values.ageMin = '30';
  values.ageMax = '32';
  assert.deepEqual(toPreferences(values), { interested_in: ['man'], age_min: 30, age_max: 32 });
});
