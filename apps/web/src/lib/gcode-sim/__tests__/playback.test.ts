/* eslint-env jest */
import { PlaybackClock, SIM_SPEEDS, readSimSpeed, writeSimSpeed } from '../playback';
import { createMemoryStorage } from '../../storage';

describe('PlaybackClock', () => {
  it('stands still until played and advances with the speed', () => {
    const clock = new PlaybackClock(100, 1);
    expect(clock.read(5000)).toBe(0);
    clock.play(1000);
    expect(clock.read(3000)).toBeCloseTo(2, 9);
    clock.setSpeed(10, 3000);
    expect(clock.read(4000)).toBeCloseTo(12, 9);
  });

  it('holds the time while paused and resumes from there', () => {
    const clock = new PlaybackClock(100, 2);
    clock.play(0);
    clock.pause(1500);
    expect(clock.playing).toBe(false);
    expect(clock.read(9000)).toBeCloseTo(3, 9);
    clock.play(10000);
    expect(clock.read(11000)).toBeCloseTo(5, 9);
  });

  it('changes the speed without a jump', () => {
    const clock = new PlaybackClock(1000, 1);
    clock.play(0);
    clock.setSpeed(100, 2000);
    expect(clock.read(2000)).toBeCloseTo(2, 9);
    expect(clock.read(2100)).toBeCloseTo(12, 9);
  });

  it('seeks, clamped, and keeps playing from the new position', () => {
    const clock = new PlaybackClock(10, 1);
    clock.play(0);
    clock.seek(5, 1000);
    expect(clock.playing).toBe(true);
    expect(clock.read(2000)).toBeCloseTo(6, 9);
    clock.seek(-3, 2000);
    expect(clock.read(2000)).toBe(0);
    clock.seek(Number.NaN, 2000);
    expect(clock.read(2000)).toBe(0);
  });

  it('stops at the end of the program and restarts from the beginning', () => {
    const clock = new PlaybackClock(10, 5);
    clock.play(0);
    expect(clock.read(5000)).toBe(10);
    expect(clock.playing).toBe(false);
    expect(clock.ended).toBe(true);
    expect(clock.read(9000)).toBe(10);
    clock.play(9000);
    expect(clock.ended).toBe(false);
    expect(clock.read(10000)).toBeCloseTo(5, 9);
  });

  it('seeking to the end stops it', () => {
    const clock = new PlaybackClock(10, 1);
    clock.play(0);
    clock.seek(10, 100);
    expect(clock.playing).toBe(false);
    expect(clock.ended).toBe(true);
  });

  it('does nothing for an empty program', () => {
    const clock = new PlaybackClock(0, 1);
    clock.play(0);
    expect(clock.playing).toBe(false);
    expect(clock.read(1000)).toBe(0);
  });

  it('reset goes back to the start, paused', () => {
    const clock = new PlaybackClock(10, 1);
    clock.play(0);
    clock.read(3000);
    clock.reset();
    expect(clock.playing).toBe(false);
    expect(clock.read(5000)).toBe(0);
  });
});

describe('simulation speed storage', () => {
  const KEY = 'test.simSpeed';

  it('offers the specified speeds', () => {
    expect([...SIM_SPEEDS]).toEqual([1, 2, 5, 10, 25, 50, 100]);
  });

  it('round trips and falls back to 1x for unknown values', () => {
    const storage = createMemoryStorage();
    expect(readSimSpeed(KEY, storage)).toBe(1);
    writeSimSpeed(KEY, 25, storage);
    expect(readSimSpeed(KEY, storage)).toBe(25);
    storage.setItem(KEY, '7');
    expect(readSimSpeed(KEY, storage)).toBe(1);
    expect(readSimSpeed(KEY, null)).toBe(1);
  });

  it('keeps one key per UI apart', () => {
    const storage = createMemoryStorage();
    writeSimSpeed('a', 50, storage);
    expect(readSimSpeed('b', storage)).toBe(1);
  });
});
