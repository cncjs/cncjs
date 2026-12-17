// The job's reservation of the serial stream (the "writer reservation" of #1101 §2).
//
// From Start until the job releases it, the job owns the serial stream: client requests are
// refused (see client-requests.js) and the Feeder is locked, so no other writer's line reaches the
// port between the program's lines. Stop does not end the reservation at once. The lines already
// written are still being answered and the machine may still move, so the reservation stays until
// the controller sees both settle, or until the firmware confirms that a reset discarded them.

// No job owns the stream
export const JOB_STREAM_FREE = 'free';
// Start reserved the stream and the start hook's lines run before the program; the program starts
// once they are all answered
export const JOB_STREAM_STARTING = 'starting';
// Start reserved the stream; the job runs or is paused
export const JOB_STREAM_ACTIVE = 'active';
// The job was stopped; its unanswered lines or its moves are still outstanding
export const JOB_STREAM_SETTLING = 'settling';
// The job was stopped while the firmware holds its moves (feed hold), or the controller is being
// reset; only a confirmed reset or discard ends the reservation
export const JOB_STREAM_AWAITING_DISCARD = 'awaiting-discard';

// The M6 handoff (#1101 §6): a job paused at an M6 keeps the stream until every program line written
// before the M6 is answered and the machine has stopped there. Only then may the built-in
// tool-change sequence run, or the job resume. Each controller decides from its own evidence: Grbl
// and Smoothie from a status report asked for after the last reply, TinyG from queue and status
// reports after a queue report, Marlin from the reply to a motion barrier (M400). Stop, a reset and
// Resume end the handoff.
// Waiting for every program line before the M6 to be answered
export const M6_HANDOFF_PENDING = 'pending';
// The controller's evidence was asked for (a report or a motion barrier) and is not in yet
export const M6_HANDOFF_CONFIRMING = 'confirming';
// The machine has stopped at the M6
export const M6_HANDOFF_SETTLED = 'settled';

// The built-in tool-change sequence (WCS, TLO or custom probing) at an M6 pause (#1101 §6). It runs
// through the Feeder once the handoff has settled, and only its own prompts may continue or stop it.
// Running: the sequence owns the Feeder
export const TOOL_CHANGE_SEQUENCE_RUNNING = 'running';
// A line of the sequence failed, or the operator stopped the sequence at its prompt. The rest of the
// sequence was discarded, and the job cannot resume past the unfinished tool change.
export const TOOL_CHANGE_SEQUENCE_ABORTED = 'aborted';

// Manual intervention at an M6 pause with the Ignore M6 policy (#1101 §6)
// Client commands are accepted, one request at a time, until Resume
export const MANUAL_INTERVENTION_OPEN = 'open';
// The machine has not stopped at the M6 yet
export const MANUAL_INTERVENTION_PENDING = 'pending';

class JobStreamReservation {
  state = {
    phase: JOB_STREAM_FREE,
    unansweredProgramLines: 0,
    stopHookCommands: [],
    // At an M6 pause: { phase, runToolChange, tool, sequence, abortReason }, otherwise null.
    // tool: the tool number the M6 changes to, or null if the program has not selected one.
    // sequence: null until the tool-change sequence starts, then TOOL_CHANGE_SEQUENCE_RUNNING or
    // TOOL_CHANGE_SEQUENCE_ABORTED (abortReason says why).
    handoff: null,
  };

  /**
   * @brief Creates the reservation for a controller.
   * @param feeder - the controller's Feeder; it is locked while the stream is reserved
   */
  constructor({ feeder }) {
    this.feeder = feeder;
  }

  /**
   * @brief Returns the reservation phase.
   * @return JOB_STREAM_FREE, JOB_STREAM_STARTING, JOB_STREAM_ACTIVE, JOB_STREAM_SETTLING or
   *   JOB_STREAM_AWAITING_DISCARD
   */
  getPhase() {
    return this.state.phase;
  }

  /**
   * @brief Tells whether no job owns the stream.
   * @return true if the stream is free
   */
  isFree() {
    return this.state.phase === JOB_STREAM_FREE;
  }

  /**
   * @brief Reserves the stream for a job about to start and locks the Feeder.
   * @param withStartHook - true if the start hook's lines run first; the reservation then starts in
   *   JOB_STREAM_STARTING and activate() moves it on
   * @return true if the stream was reserved, false if it was reserved already
   */
  reserve({ withStartHook = false } = {}) {
    if (!this.isFree()) {
      return false;
    }

    this.state = {
      phase: withStartHook ? JOB_STREAM_STARTING : JOB_STREAM_ACTIVE,
      unansweredProgramLines: 0,
      stopHookCommands: [],
      handoff: null,
    };
    this.feeder.lock();

    return true;
  }

  /**
   * @brief Moves a reservation from the start hook to the program and locks the Feeder again.
   * @return true if the reservation was waiting for its start hook
   */
  activate() {
    if (this.state.phase !== JOB_STREAM_STARTING) {
      return false;
    }

    this.state = {
      ...this.state,
      phase: JOB_STREAM_ACTIVE,
    };
    this.feeder.lock();

    return true;
  }

  /**
   * @brief Marks the job as stopped. The stream stays reserved until the stopped job settles, and
   *   the Feeder stays locked (a tool-change sequence or the start hook may have had it).
   * @param unansweredProgramLines - program lines written but not answered when the job stopped;
   *   only taken when the job was active, a later stop keeps the count it has
   * @param held - true if the firmware holds the job's moves (feed hold) or is being reset, so
   *   only a confirmed discard can end the reservation
   * @param stopHookCommands - the stop hook's G-code commands, returned by release() once the
   *   stream is free; added to those of an earlier stop
   */
  stop({ unansweredProgramLines = 0, held = false, stopHookCommands = [] } = {}) {
    const { phase } = this.state;

    if (phase === JOB_STREAM_FREE) {
      return;
    }

    const carriedLines = (phase === JOB_STREAM_ACTIVE)
      ? unansweredProgramLines
      : this.state.unansweredProgramLines;
    const isHeld = held || (phase === JOB_STREAM_AWAITING_DISCARD);

    this.state = {
      phase: isHeld ? JOB_STREAM_AWAITING_DISCARD : JOB_STREAM_SETTLING,
      unansweredProgramLines: Math.max(0, carriedLines),
      stopHookCommands: [...this.state.stopHookCommands, ...stopHookCommands],
      handoff: null, // Stop ends a tool-change pause
    };
    this.feeder.lock();
  }

  /**
   * @brief Tells whether a stop queued stop hook commands for the free stream.
   * @return true if release() would return commands
   */
  hasStopHookCommands() {
    return this.state.stopHookCommands.length > 0;
  }

  /**
   * @brief Records that the controller discarded a stopped job's lines and moves (Grbl's reset):
   *   nothing of the job is left to answer or to hold, so the reservation settles at the next
   *   report that the machine is stopped. The stop hook stays queued for the free stream.
   */
  discardStoppedJob() {
    const { phase } = this.state;
    const isStopped = (phase === JOB_STREAM_SETTLING) || (phase === JOB_STREAM_AWAITING_DISCARD);

    if (!isStopped) {
      return;
    }

    this.state = {
      ...this.state,
      phase: JOB_STREAM_SETTLING,
      unansweredProgramLines: 0,
    };
  }

  /**
   * @brief Starts the M6 handoff of an active job paused at a tool change.
   * @param runToolChange - true if the built-in tool-change sequence runs once the handoff settles
   * @param tool - the tool number the M6 changes to, taken from the program (the M6 block's T word,
   *   or the last one before it), or null if the program has not selected one
   */
  beginHandoff({ runToolChange = false, tool = null } = {}) {
    if (this.state.phase !== JOB_STREAM_ACTIVE) {
      return;
    }

    this.state = {
      ...this.state,
      handoff: {
        phase: M6_HANDOFF_PENDING,
        runToolChange,
        tool,
        sequence: null,
        abortReason: null,
      },
    };
  }

  /**
   * @brief Returns the phase of the M6 handoff.
   * @return M6_HANDOFF_PENDING, M6_HANDOFF_CONFIRMING or M6_HANDOFF_SETTLED, or null without one
   */
  getHandoffPhase() {
    return this.state.handoff ? this.state.handoff.phase : null;
  }

  /**
   * @brief Notes that the controller has asked for its evidence that the machine stopped.
   */
  confirmHandoff() {
    const { handoff } = this.state;

    if (!handoff || (handoff.phase !== M6_HANDOFF_PENDING)) {
      return;
    }

    this.state = {
      ...this.state,
      handoff: { ...handoff, phase: M6_HANDOFF_CONFIRMING },
    };
  }

  /**
   * @brief Settles the M6 handoff: the earlier program lines are answered and the machine stopped.
   * @return { runToolChange, tool } of the handoff, or null if no handoff was waiting
   */
  settleHandoff() {
    const { handoff } = this.state;

    if (!handoff || (handoff.phase === M6_HANDOFF_SETTLED)) {
      return null;
    }

    this.state = {
      ...this.state,
      handoff: { ...handoff, phase: M6_HANDOFF_SETTLED },
    };

    return { runToolChange: handoff.runToolChange, tool: handoff.tool };
  }

  /**
   * @brief Notes that the built-in tool-change sequence starts: the handoff has settled at an M6
   *   whose policy runs the sequence.
   * @return true if the sequence started
   */
  startToolChangeSequence() {
    const { handoff } = this.state;

    if (!handoff || !handoff.runToolChange || (handoff.phase !== M6_HANDOFF_SETTLED) || (handoff.sequence !== null)) {
      return false;
    }

    this.state = {
      ...this.state,
      handoff: { ...handoff, sequence: TOOL_CHANGE_SEQUENCE_RUNNING },
    };

    return true;
  }

  /**
   * @brief Tells whether the built-in tool-change sequence owns the Feeder.
   * @return true while the sequence runs
   */
  isToolChangeSequenceRunning() {
    const { handoff } = this.state;

    return !!handoff && (handoff.sequence === TOOL_CHANGE_SEQUENCE_RUNNING);
  }

  /**
   * @brief Aborts the running tool-change sequence: a line failed, or the operator stopped it at its
   *   prompt. The job stays paused and cannot resume past the unfinished tool change; Stop and a reset
   *   end the pause.
   * @param reason - why the tool change did not finish, for refusal messages
   * @return true if a running sequence was aborted
   */
  abortToolChangeSequence(reason) {
    if (!this.isToolChangeSequenceRunning()) {
      return false;
    }

    this.state = {
      ...this.state,
      handoff: { ...this.state.handoff, sequence: TOOL_CHANGE_SEQUENCE_ABORTED, abortReason: reason },
    };

    return true;
  }

  /**
   * @brief Tells why the tool change at the M6 pause did not finish.
   * @return the reason given to abortToolChangeSequence(), or null if no sequence was aborted
   */
  getToolChangeAbortReason() {
    const { handoff } = this.state;

    if (!handoff || (handoff.sequence !== TOOL_CHANGE_SEQUENCE_ABORTED)) {
      return null;
    }

    return handoff.abortReason;
  }

  /**
   * @brief Tells whether manual intervention is open at the M6 pause: the job paused at an M6
   *   whose policy leaves the tool change to the operator (Ignore M6), and the handoff has settled.
   *   With the built-in tool-change sequence, the sequence owns the Feeder instead.
   * @return MANUAL_INTERVENTION_OPEN, MANUAL_INTERVENTION_PENDING (the handoff has not settled
   *   yet), or null (no such pause)
   */
  getManualIntervention() {
    const { handoff } = this.state;

    if (!handoff || handoff.runToolChange) {
      return null;
    }

    return (handoff.phase === M6_HANDOFF_SETTLED) ? MANUAL_INTERVENTION_OPEN : MANUAL_INTERVENTION_PENDING;
  }

  /**
   * @brief Ends the M6 handoff when the job resumes.
   */
  endHandoff() {
    this.state = {
      ...this.state,
      handoff: null,
    };
  }

  /**
   * @brief Takes a reply that answers a line of the stopped job, if any is still unanswered.
   *   Replies arrive in the order the lines were written, so the stopped job's lines are answered
   *   before any line written after the stop.
   * @return true if the reply belongs to the stopped job, false if it belongs to another writer
   */
  noteProgramReply() {
    const { phase, unansweredProgramLines } = this.state;
    const isStopped = (phase === JOB_STREAM_SETTLING) || (phase === JOB_STREAM_AWAITING_DISCARD);

    if (!isStopped || unansweredProgramLines === 0) {
      return false;
    }

    this.state = {
      ...this.state,
      unansweredProgramLines: unansweredProgramLines - 1,
    };

    return true;
  }

  /**
   * @brief Tells whether lines of the stopped job are still unanswered.
   * @return true while a reply to a stopped job's line is outstanding
   */
  hasUnansweredProgramLines() {
    return this.state.unansweredProgramLines > 0;
  }

  /**
   * @brief Ends the reservation and unlocks the Feeder.
   * @return the stop hook's G-code commands that waited for the free stream; the caller runs them,
   *   or drops them when a reset or a closed connection ended the reservation
   */
  release() {
    if (this.isFree()) {
      return [];
    }

    const { stopHookCommands } = this.state;

    this.state = {
      phase: JOB_STREAM_FREE,
      unansweredProgramLines: 0,
      stopHookCommands: [],
      handoff: null,
    };
    this.feeder.unlock();

    return stopHookCommands;
  }

  /**
   * @brief Returns the reservation state for logs and status snapshots.
   * @return { phase, unansweredProgramLines, stopHookCommands, handoff }
   */
  toJSON() {
    return {
      ...this.state,
      stopHookCommands: [...this.state.stopHookCommands],
      handoff: this.state.handoff ? { ...this.state.handoff } : null,
    };
  }
}

export default JobStreamReservation;
