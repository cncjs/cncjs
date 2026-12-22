/* eslint-env jest */
import { fitDial } from '../fitDial';

const base = { sideWidth: 120, min: 180, max: 352 };

describe('fitDial', () => {
  it('uses the design size when there is room (1280 x 800)', () => {
    expect(fitDial({ ...base, width: 560, height: 420, fitHeight: true })).toBe(352);
  });

  it('follows the free height on a short landscape screen (962 x 578)', () => {
    expect(fitDial({ ...base, width: 480, height: 300, fitHeight: true })).toBe(300);
  });

  it('follows the free width when the width is the limit', () => {
    expect(fitDial({ ...base, width: 400, height: 500, fitHeight: true })).toBe(280);
  });

  it('ignores the height in portrait, where the pad grows with the dial', () => {
    expect(fitDial({ ...base, max: 440, width: 700, height: 10, fitHeight: false })).toBe(440);
    expect(fitDial({ ...base, max: 440, width: 484, height: 10, fitHeight: false })).toBe(364);
  });

  it('never goes below the minimum', () => {
    expect(fitDial({ ...base, width: 200, height: 100, fitHeight: true })).toBe(180);
  });
});
