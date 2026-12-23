/* eslint-env jest */
import { validateProbeProfile } from '../profiles';

const VALID = { name: ' 3D probe ', kind: '3d-probe', operations: ['corner', 'z', 'z'], fastFeedrate: 200 };

test('fills in the defaults and normalizes the name and operations', () => {
  expect(validateProbeProfile(VALID)).toEqual({
    profile: {
      name: '3D probe',
      kind: '3d-probe',
      switchType: 'NO',
      operations: ['z', 'corner'],
      isTestRequired: false,
      tipDiameter: 2,
      plateThickness: 0,
      wallThickness: 0,
      searchDistance: 15,
      releaseDistance: 1,
      pauseDuration: 0.5,
      retractDistance: 5,
      fastFeedrate: 200,
      slowFeedrate: 25,
      travelFeedrate: 500,
    },
  });
});

test.each([
  ['name', { name: ' ' }],
  ['kind', { kind: 'laser' }],
  ['switchType', { switchType: 'open' }],
  ['operations', { operations: [] }],
  ['operations', { operations: ['dance'] }],
  ['fastFeedrate', { fastFeedrate: 0 }],
  ['searchDistance', { searchDistance: '20' }],
  ['operations', { kind: 'touch-plate', operations: ['z', 'corner'] }],
  ['isTestRequired', { isTestRequired: 1 }],
  ['releaseDistance', { releaseDistance: 0 }],
  ['retractDistance', { retractDistance: NaN }],
  ['pauseDuration', { pauseDuration: -1 }],
  ['slowFeedrate', { slowFeedrate: 201 }],
])('names the invalid field: %s', (field, changes) => {
  expect(validateProbeProfile({ ...VALID, ...changes }).error).toContain(`"${field}"`);
});

test('refuses missing data', () => {
  expect(validateProbeProfile(undefined).error).toContain('"name"');
});
