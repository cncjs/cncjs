/* eslint-env jest */
import ManualWriteTracker from '../manual-writes';

const grblTracker = () => new ManualWriteTracker({ lineTerminator: /\r|\n/ });
const smoothieTracker = () => new ManualWriteTracker({ lineTerminator: /\r?\n/ });

describe('ManualWriteTracker', () => {
  test('starts with nothing outstanding', () => {
    const tracker = grblTracker();

    expect(tracker.getUnansweredLineCount()).toBe(0);
    expect(tracker.hasPartialLine()).toBe(false);
    expect(tracker.hasOutstandingWrites()).toBe(false);
  });

  test('counts each completed line until its reply arrives', () => {
    const tracker = grblTracker();

    expect(tracker.noteWrite('G4 P1\n')).toBe(1);
    expect(tracker.hasOutstandingWrites()).toBe(true);

    expect(tracker.noteReply()).toBe(true);
    expect(tracker.getUnansweredLineCount()).toBe(0);
    expect(tracker.hasOutstandingWrites()).toBe(false);
  });

  test('counts every line of a write with several lines', () => {
    const tracker = grblTracker();

    expect(tracker.noteWrite('G0 X1\nG0 Y1\n')).toBe(2);
    expect(tracker.getUnansweredLineCount()).toBe(2);
  });

  test('keeps a fragment without a line ending until the rest of its line arrives', () => {
    const tracker = grblTracker();

    expect(tracker.noteWrite('G0 X')).toBe(0);
    expect(tracker.hasPartialLine()).toBe(true);
    expect(tracker.hasOutstandingWrites()).toBe(true);

    expect(tracker.noteWrite('1\nG0')).toBe(1);
    expect(tracker.hasPartialLine()).toBe(true);

    expect(tracker.noteWrite('\n')).toBe(1);
    expect(tracker.hasPartialLine()).toBe(false);
    expect(tracker.getUnansweredLineCount()).toBe(2);
  });

  test('a CRLF ending completes two lines for Grbl, which answers the empty line too', () => {
    expect(grblTracker().noteWrite('G0 X1\r\n')).toBe(2);
  });

  test('a CRLF ending completes one line where LF ends a line', () => {
    expect(smoothieTracker().noteWrite('G0 X1\r\n')).toBe(1);
  });

  test('counts only the lines the controller answers', () => {
    const tracker = new ManualWriteTracker({
      lineTerminator: /\r|\n/,
      producesReply: (line) => line.trim().length > 0,
    });

    // CRLF ends the line, and the empty line that follows gets no reply
    expect(tracker.noteWrite('G0 X1\r\n\nG0 Y1\n')).toBe(2);
    expect(tracker.getUnansweredLineCount()).toBe(2);
  });

  test('a reply that no tracked line waits for is not counted', () => {
    const tracker = grblTracker();

    expect(tracker.noteReply()).toBe(false);
    expect(tracker.getUnansweredLineCount()).toBe(0);
  });

  test('reset forgets unanswered lines and a partial line', () => {
    const tracker = grblTracker();
    tracker.noteWrite('G0 X1\nG0');

    tracker.reset();

    expect(tracker.hasOutstandingWrites()).toBe(false);
    expect(tracker.toJSON()).toEqual({ unansweredLines: 0, partialLine: false });
  });
});
