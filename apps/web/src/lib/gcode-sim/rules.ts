/** What the rule needs to know about the program and the machine. */
export interface SimulateInputs {
  /** The sender's workflow state: 'idle' | 'running' | 'paused'. */
  workflowState: string;
  /** Active machine state as reported (Grbl / Smoothie); '' before the first status report or when unknown. */
  activeState: string;
  /** A program is loaded in the sender. */
  loaded: boolean;
  /** A load is in flight. */
  loading: boolean;
}

/** Machine states in which the tool is (or is about to be) moving by the controller's own hand. */
const MOVING_STATES = ['Run', 'Hold', 'Door', 'Jog', 'Home'];

/**
 * The G-code simulation is a dry run in the preview, so it needs a loaded program and nothing else going on:
 * no job (running or paused) and no machine motion. It does not need a connection once the program is loaded,
 * but a program can only be loaded through a connection (the sender lives on the controller).
 */
export const canSimulate = (input: SimulateInputs): boolean => (
  input.loaded && !input.loading && input.workflowState === 'idle' && !MOVING_STATES.includes(input.activeState)
);
