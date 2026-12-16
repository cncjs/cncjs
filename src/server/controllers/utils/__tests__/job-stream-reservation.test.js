/* eslint-env jest */
import Feeder from '../../../lib/Feeder';
import JobStreamReservation, {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
  M6_HANDOFF_CONFIRMING,
  M6_HANDOFF_PENDING,
  M6_HANDOFF_SETTLED,
  MANUAL_INTERVENTION_OPEN,
  MANUAL_INTERVENTION_PENDING,
  TOOL_CHANGE_SEQUENCE_ABORTED,
  TOOL_CHANGE_SEQUENCE_RUNNING,
} from '../job-stream-reservation';

const setup = () => {
  const feeder = new Feeder({});
  const reservation = new JobStreamReservation({ feeder });
  return { feeder, reservation };
};

describe('JobStreamReservation', () => {
  test('is free by default and leaves the feeder unlocked', () => {
    const { feeder, reservation } = setup();

    expect(reservation.getPhase()).toBe(JOB_STREAM_FREE);
    expect(reservation.isFree()).toBe(true);
    expect(feeder.isLocked()).toBe(false);
  });

  test('reserve locks the feeder; a second reserve changes nothing', () => {
    const { feeder, reservation } = setup();

    expect(reservation.reserve()).toBe(true);
    expect(reservation.getPhase()).toBe(JOB_STREAM_ACTIVE);
    expect(feeder.isLocked()).toBe(true);

    expect(reservation.reserve()).toBe(false);
    expect(reservation.getPhase()).toBe(JOB_STREAM_ACTIVE);
  });

  test('stop keeps the stream reserved while the stopped job settles', () => {
    const { feeder, reservation } = setup();
    reservation.reserve();

    reservation.stop({ unansweredProgramLines: 2 });

    expect(reservation.getPhase()).toBe(JOB_STREAM_SETTLING);
    expect(reservation.hasUnansweredProgramLines()).toBe(true);
    expect(feeder.isLocked()).toBe(true);
  });

  test('a stop while held waits for a discard', () => {
    const { reservation } = setup();
    reservation.reserve();

    reservation.stop({ unansweredProgramLines: 1, held: true });

    expect(reservation.getPhase()).toBe(JOB_STREAM_AWAITING_DISCARD);
  });

  test('a later stop keeps the unanswered lines of the first one and never leaves the discard wait', () => {
    const { reservation } = setup();
    reservation.reserve();
    reservation.stop({ unansweredProgramLines: 2 });

    reservation.stop({ unansweredProgramLines: 9, held: true });
    expect(reservation.getPhase()).toBe(JOB_STREAM_AWAITING_DISCARD);
    expect(reservation.toJSON().unansweredProgramLines).toBe(2);

    reservation.stop({ held: false });
    expect(reservation.getPhase()).toBe(JOB_STREAM_AWAITING_DISCARD);
  });

  test('stop does nothing while the stream is free', () => {
    const { reservation } = setup();

    reservation.stop({ unansweredProgramLines: 3, held: true });

    expect(reservation.getPhase()).toBe(JOB_STREAM_FREE);
  });

  test('takes as many replies as the stopped job has unanswered lines, then none', () => {
    const { reservation } = setup();
    reservation.reserve();

    // While the job is active, its replies go to the Sender, not here
    expect(reservation.noteProgramReply()).toBe(false);

    reservation.stop({ unansweredProgramLines: 2 });
    expect(reservation.noteProgramReply()).toBe(true);
    expect(reservation.noteProgramReply()).toBe(true);
    expect(reservation.noteProgramReply()).toBe(false);
    expect(reservation.hasUnansweredProgramLines()).toBe(false);
  });

  test('a reservation with a start hook waits in starting until it is activated', () => {
    const { feeder, reservation } = setup();

    reservation.reserve({ withStartHook: true });
    expect(reservation.getPhase()).toBe(JOB_STREAM_STARTING);

    // The controller lends the Feeder to the start hook; activation locks it again
    feeder.unlock();
    expect(reservation.activate()).toBe(true);
    expect(reservation.getPhase()).toBe(JOB_STREAM_ACTIVE);
    expect(feeder.isLocked()).toBe(true);

    expect(reservation.activate()).toBe(false);
  });

  test('a stop during the start hook settles without unanswered program lines and locks the feeder', () => {
    const { feeder, reservation } = setup();
    reservation.reserve({ withStartHook: true });
    feeder.unlock();

    reservation.stop({ unansweredProgramLines: 5 });

    expect(reservation.getPhase()).toBe(JOB_STREAM_SETTLING);
    expect(reservation.hasUnansweredProgramLines()).toBe(false);
    expect(feeder.isLocked()).toBe(true);
  });

  test('a discard of a stopped job settles it with nothing unanswered and keeps its stop hook', () => {
    const { reservation, feeder } = setup();
    reservation.reserve();
    reservation.activate();
    reservation.stop({ unansweredProgramLines: 3, held: true, stopHookCommands: ['M5'] });

    expect(reservation.hasStopHookCommands()).toBe(true);
    reservation.discardStoppedJob();

    expect(reservation.getPhase()).toBe(JOB_STREAM_SETTLING);
    expect(reservation.hasUnansweredProgramLines()).toBe(false);
    expect(feeder.isLocked()).toBe(true);
    expect(reservation.release()).toEqual(['M5']);
  });

  test('a discard changes nothing unless the job was stopped', () => {
    const { reservation } = setup();
    reservation.discardStoppedJob();
    expect(reservation.getPhase()).toBe(JOB_STREAM_FREE);

    reservation.reserve();
    reservation.activate();
    reservation.discardStoppedJob();
    expect(reservation.getPhase()).toBe(JOB_STREAM_ACTIVE);
  });

  test('release returns the stop hook commands of every stop, once', () => {
    const { reservation } = setup();
    reservation.reserve();
    reservation.stop({ stopHookCommands: ['M5'] });
    reservation.stop({ held: true, stopHookCommands: ['M9'] });

    expect(reservation.release()).toEqual(['M5', 'M9']);
    expect(reservation.release()).toEqual([]);
  });

  test('release frees the stream and unlocks the feeder', () => {
    const { feeder, reservation } = setup();
    reservation.reserve();
    reservation.stop({ unansweredProgramLines: 1 });

    reservation.release();

    expect(reservation.getPhase()).toBe(JOB_STREAM_FREE);
    expect(reservation.hasUnansweredProgramLines()).toBe(false);
    expect(feeder.isLocked()).toBe(false);
  });

  describe('M6 handoff', () => {
    test('runs from pending through confirming to settled, and hands back whether the tool change runs', () => {
      const { reservation } = setup();
      reservation.reserve();

      expect(reservation.getHandoffPhase()).toBe(null);
      reservation.beginHandoff({ runToolChange: true, tool: 2 });
      expect(reservation.getHandoffPhase()).toBe(M6_HANDOFF_PENDING);

      reservation.confirmHandoff();
      expect(reservation.getHandoffPhase()).toBe(M6_HANDOFF_CONFIRMING);

      expect(reservation.settleHandoff()).toEqual({ runToolChange: true, tool: 2 });
      expect(reservation.getHandoffPhase()).toBe(M6_HANDOFF_SETTLED);

      // It settles once
      expect(reservation.settleHandoff()).toBe(null);
      expect(reservation.toJSON().handoff).toEqual({
        phase: M6_HANDOFF_SETTLED,
        runToolChange: true,
        tool: 2,
        sequence: null,
        abortReason: null,
      });

      reservation.endHandoff();
      expect(reservation.getHandoffPhase()).toBe(null);
    });

    test('begins only while a job is active', () => {
      const { reservation } = setup();

      reservation.beginHandoff();
      expect(reservation.getHandoffPhase()).toBe(null);

      reservation.reserve({ withStartHook: true });
      reservation.beginHandoff();
      expect(reservation.getHandoffPhase()).toBe(null);
    });

    test('confirming needs a pending handoff', () => {
      const { reservation } = setup();
      reservation.reserve();

      reservation.confirmHandoff();
      expect(reservation.getHandoffPhase()).toBe(null);
    });

    test('opens manual intervention at an Ignore-M6 pause once settled, never for the built-in sequence', () => {
      const { reservation } = setup();
      reservation.reserve();
      expect(reservation.getManualIntervention()).toBe(null);

      reservation.beginHandoff({ runToolChange: false });
      expect(reservation.getManualIntervention()).toBe(MANUAL_INTERVENTION_PENDING);
      reservation.settleHandoff();
      expect(reservation.getManualIntervention()).toBe(MANUAL_INTERVENTION_OPEN);

      reservation.endHandoff();
      reservation.beginHandoff({ runToolChange: true });
      reservation.settleHandoff();
      expect(reservation.getManualIntervention()).toBe(null);
    });

    test('the tool-change sequence starts only once a handoff that runs it has settled', () => {
      const { reservation } = setup();
      reservation.reserve();

      reservation.beginHandoff({ runToolChange: false });
      reservation.settleHandoff();
      expect(reservation.startToolChangeSequence()).toBe(false);

      reservation.endHandoff();
      reservation.beginHandoff({ runToolChange: true });
      expect(reservation.startToolChangeSequence()).toBe(false);
      reservation.settleHandoff();
      expect(reservation.startToolChangeSequence()).toBe(true);
      expect(reservation.isToolChangeSequenceRunning()).toBe(true);
      expect(reservation.toJSON().handoff.sequence).toBe(TOOL_CHANGE_SEQUENCE_RUNNING);

      // It starts once
      expect(reservation.startToolChangeSequence()).toBe(false);
    });

    test('an aborted sequence keeps its reason until Stop', () => {
      const { reservation } = setup();
      reservation.reserve();
      expect(reservation.abortToolChangeSequence('no sequence')).toBe(false);

      reservation.beginHandoff({ runToolChange: true });
      reservation.settleHandoff();
      reservation.startToolChangeSequence();
      expect(reservation.getToolChangeAbortReason()).toBe(null);

      expect(reservation.abortToolChangeSequence('The tool change did not finish.')).toBe(true);
      expect(reservation.isToolChangeSequenceRunning()).toBe(false);
      expect(reservation.toJSON().handoff.sequence).toBe(TOOL_CHANGE_SEQUENCE_ABORTED);
      expect(reservation.getToolChangeAbortReason()).toBe('The tool change did not finish.');

      // Aborted once; the first reason stays
      expect(reservation.abortToolChangeSequence('again')).toBe(false);
      expect(reservation.getToolChangeAbortReason()).toBe('The tool change did not finish.');

      reservation.stop();
      expect(reservation.getToolChangeAbortReason()).toBe(null);
    });

    test('Stop and release end it', () => {
      const { reservation } = setup();
      reservation.reserve();
      reservation.beginHandoff({ runToolChange: true });

      reservation.stop({ unansweredProgramLines: 1 });
      expect(reservation.getHandoffPhase()).toBe(null);
      expect(reservation.settleHandoff()).toBe(null);

      reservation.release();
      reservation.reserve();
      reservation.beginHandoff();
      reservation.release();
      expect(reservation.getHandoffPhase()).toBe(null);
    });
  });
});
