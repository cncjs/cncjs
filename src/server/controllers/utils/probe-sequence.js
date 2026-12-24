import find from 'lodash/find';
import get from 'lodash/get';
import { createProbeGcode } from '../../lib/probe/gcode';
import { STEP_PROBE, getMeasurementResults, planProbeOperation } from '../../lib/probe/operations';
import config from '../../services/configstore';
import {
  IMPERIAL_UNITS,
  METRIC_UNITS,
} from '../constants';
import { MARLIN } from '../Marlin/constants';
import { mapValueToUnits } from './units';

// A probe request from a client: { operation, profileId, params, wcs } (see lib/probe/operations.js).
// `wcs` is the work coordinate system to set; the active one if omitted.
// The server builds the G-code, so every client previews and runs the same sequence.
//
// { operation: 'manual', lines } runs G-code the client built from the manual probe settings. It gets
// the same checks, and stops on a failed line as well.
const PROBE_OPERATION_MANUAL = 'manual';

export const PROBE_STATUS_IDLE = 'idle';
export const PROBE_STATUS_RUNNING = 'running';
export const PROBE_STATUS_STOPPING = 'stopping'; // Stop was requested, the machine may still move
export const PROBE_STATUS_SUCCEEDED = 'succeeded';
export const PROBE_STATUS_FAILED = 'failed';
export const PROBE_STATUS_STOPPED = 'stopped';

// How long a requested Stop waits, in ms: at least the first time, because a status report from before
// the stop may still arrive, and at most the second one
export const PROBE_STOP_MIN_TIME = 500;
export const PROBE_STOP_MAX_TIME = 3000;

const getUnits = (modal) => ((get(modal, 'units') === 'G20') ? IMPERIAL_UNITS : METRIC_UNITS);

/**
 * @brief Builds the sequence of a probe request for the machine's active modal state.
 * @param request - { operation, profileId, params, wcs } or { operation: 'manual', lines }
 * @param machine - controllerType: the controller type; modal: the active modal groups
 * @return { profile, wcs, lines, stepIndexes, steps, measurements } (see lib/probe); wcs is the work
 *   coordinate system to set. Manual lines have no steps and no profile.
 *   Throws an Error with a message for the client if the request is not valid
 */
export const createProbeSequence = (request, { controllerType, modal }) => {
  const { operation, profileId, params, wcs, lines } = { ...request };
  if (operation === PROBE_OPERATION_MANUAL) {
    const isLineList = Array.isArray(lines) && lines.length > 0 && lines.every(line => typeof line === 'string');
    if (!isLineList) {
      throw new Error('The "lines" parameter must be a list of G-code lines');
    }
    return { profile: null, wcs: get(modal, 'wcs'), lines, stepIndexes: lines.map(() => -1), steps: [], measurements: [] };
  }

  const profile = find(config.get('probe.profiles', []), { id: profileId });
  if (!profileId || !profile) {
    throw new Error('The probe profile does not exist');
  }

  const { steps, measurements } = planProbeOperation(operation, profile, params);
  const machine = {
    controllerType,
    units: getUnits(modal),
    distanceMode: get(modal, 'distance'),
    wcs: get(modal, 'wcs'),
  };

  const targetWcs = wcs || machine.wcs;

  return { profile, wcs: targetWcs, ...createProbeGcode(steps, machine, targetWcs), steps, measurements };
};

/**
 * @brief Checks whether a probe sequence may start now.
 * @param jobState - the job state (see client-requests.js)
 * @param machine - modal: the active modal groups;
 *   isReady: false if the machine reports that it is moving, held or in alarm;
 *   isProbeActive: true if the controller reports that the probe is touching
 * @return an Error with a message for the client, or null if the sequence may start
 */
export const getProbeStartError = (jobState, { modal, isReady, isProbeActive }) => {
  const isBusy = !jobState.isFeederIdle || jobState.isProbeSequenceRunning ||
    (jobState.unansweredManualLines > 0) || jobState.hasPartialManualLine;
  if (isBusy) {
    return new Error('Other commands are still running. Try again once they have finished.');
  }

  if (!isReady) {
    return new Error('The machine is not idle.');
  }

  if (isProbeActive) {
    return new Error('The probe is already triggered. Check its wiring, and that it does not touch anything.');
  }

  if (['M3', 'M4'].includes(get(modal, 'spindle'))) {
    return new Error('The spindle is on. Stop it before probing.');
  }

  return null;
};

/**
 * @brief Creates the lines that put back the modal state a probe sequence, or the reset that stopped it,
 *   has changed.
 * @param modal - the active modal groups before the sequence
 * @param controllerType - the controller type
 * @return the lines
 */
export const createModalRestoreLines = (modal, controllerType) => [
  (get(modal, 'distance') === 'G91') ? 'G91' : 'G90',
  getUnits(modal) === IMPERIAL_UNITS ? 'G20' : 'G21',
  // Marlin is not reset, and cncjs does not know whether it has selected a workspace
  (controllerType !== MARLIN) && get(modal, 'wcs'),
].filter(Boolean);

/**
 * @brief Creates the variables for the last probe result, for expressions such as `G0 X[probedx]`.
 * @param probedPosition - the work position in mm where the last probe move found the surface, or
 *   null without a result
 * @param modal - the active modal groups
 * @return { probedx, probedy, probedz } as numbers in the active units; undefined without a result
 */
export const createProbedPositionVariables = (probedPosition, modal) => {
  const units = getUnits(modal);
  const { x, y, z } = { ...probedPosition };
  const toUnits = (value) => ((value === undefined) ? undefined : mapValueToUnits(value, units));

  return {
    probedx: toUnits(x),
    probedy: toUnits(y),
    probedz: toUnits(z),
  };
};

/**
 * @brief Runs one probe sequence at a time through the Feeder, and reports its progress and results.
 *
 * Stopping has two parts, because the machine may still move when the user stops it: requestStop()
 * discards the unsent lines, and finishStop() ends the run once the controller has stopped the machine.
 */
export class ProbeRunner {
  status = PROBE_STATUS_IDLE;

  request = null;

  sequence = null;

  finishedLines = 0;

  // The work position in mm of each contact so far, the fast passes included
  contacts = [];

  message = '';

  // Called once at the end of the run, with null or { message }
  callback = null;

  /**
   * @param feeder - the Feeder of the controller
   * @param onChange - called with getState() each time the state changes
   */
  constructor({ feeder, onChange }) {
    this.feeder = feeder;
    this.onChange = onChange;
  }

  /**
   * @brief Queues a sequence. The caller sends the first line with feeder.next().
   * @param request - the request from the client
   * @param sequence - from createProbeSequence()
   * @param callback - called once at the end, with null, or with { message } if it did not finish
   * @return false if the Feeder is not available, true otherwise
   */
  start(request, sequence, callback) {
    const isQueued = this.feeder.feedSequence(sequence.lines, {}, {
      onProgress: (finishedLines) => {
        this.finishedLines = finishedLines;
        this.onChange(this.getState());
        if (this.isContactMissing()) {
          // The next lines would use no contact, or an earlier one
          this.feeder.stopSequence('Probing stopped: the controller did not report the contact. The rest of the sequence was not sent.');
        }
      },
      onEnd: (err) => {
        if (this.status === PROBE_STATUS_STOPPING) {
          return; // finishStop() ends the run
        }
        this.end(err ? PROBE_STATUS_FAILED : PROBE_STATUS_SUCCEEDED, err ? err.message : '');
      },
    });
    if (!isQueued) {
      return false;
    }

    this.status = PROBE_STATUS_RUNNING;
    this.request = request;
    this.sequence = sequence;
    this.finishedLines = 0;
    this.contacts = [];
    this.message = '';
    this.callback = callback;
    this.onChange(this.getState());

    return true;
  }

  /**
   * @brief Checks whether a run owns the Feeder and the machine.
   * @return true from start() until the end of the run, also while it is being stopped
   */
  isBusy() {
    return (this.status === PROBE_STATUS_RUNNING) || this.isStopping();
  }

  /**
   * @brief Checks whether the user has stopped the run and the machine may still move.
   * @return true between requestStop() and finishStop()
   */
  isStopping() {
    return this.status === PROBE_STATUS_STOPPING;
  }

  /**
   * @brief Saves where a probe move has found the surface.
   * @param position - the work position in mm: { x, y, z }
   */
  addContact(position) {
    if (this.status !== PROBE_STATUS_RUNNING) {
      return;
    }
    this.contacts = [...this.contacts, { ...position }];
    this.onChange(this.getState());
  }

  /**
   * @brief Checks whether a probe move was answered without a report of its contact.
   * @return true if a finished probe step has no contact
   */
  isContactMissing() {
    const { steps, finishedSteps, contacts } = this.getState();
    const finishedProbeSteps = steps.slice(0, finishedSteps).filter(({ type }) => type === STEP_PROBE);
    return finishedProbeSteps.length > contacts.length;
  }

  /**
   * @brief Ends the run because it failed: its unsent lines are discarded.
   * @param message - what went wrong, for the client
   * @return true if a run was ended
   */
  fail(message) {
    if (this.status === PROBE_STATUS_RUNNING) {
      return this.feeder.stopSequence(message);
    }
    if (this.isStopping()) {
      this.finishStop(message);
      return true;
    }
    return false;
  }

  /**
   * @brief Discards the unsent lines because the user has stopped the run.
   * @return false if no run can be stopped, true otherwise
   */
  requestStop() {
    if (this.status !== PROBE_STATUS_RUNNING) {
      return false;
    }
    this.status = PROBE_STATUS_STOPPING;
    this.feeder.stopSequence('stopped');
    this.onChange(this.getState());
    return true;
  }

  /**
   * @brief Ends a run the user has stopped.
   * @param message - what the user should know now
   */
  finishStop(message) {
    if (this.isStopping()) {
      this.end(PROBE_STATUS_STOPPED, message);
    }
  }

  /**
   * @brief Ends the run.
   * @param status - PROBE_STATUS_SUCCEEDED, PROBE_STATUS_FAILED or PROBE_STATUS_STOPPED
   * @param message - what went wrong; empty after success
   */
  end(status, message) {
    const { callback } = this;
    this.status = status;
    this.message = message;
    this.callback = null;
    this.onChange(this.getState());
    // Socket.IO sends an Error as {}, so the message goes as a plain object
    callback(status === PROBE_STATUS_SUCCEEDED ? null : { message });
  }

  /**
   * @brief Gets the state of the current or last run, for the clients.
   * @return { status, request, profile, wcs, steps, finishedSteps, lines, finishedLines, contacts, results, message }.
   *   finishedSteps is the number of steps whose lines the controller has all answered; results: see
   *   getMeasurementResults()
   */
  getState() {
    const { profile = null, wcs, lines = [], stepIndexes = [], steps = [], measurements = [] } = { ...this.sequence };
    const isSucceeded = (this.status === PROBE_STATUS_SUCCEEDED);
    const unfinishedStepIndex = stepIndexes.slice(this.finishedLines).find(index => index >= 0);

    return {
      status: this.status,
      request: this.request,
      profile,
      wcs,
      steps,
      finishedSteps: unfinishedStepIndex ?? (this.finishedLines > 0 ? steps.length : 0),
      lines,
      finishedLines: this.finishedLines,
      contacts: this.contacts,
      results: isSucceeded ? getMeasurementResults(measurements, this.getNamedContacts()) : [],
      message: this.message,
    };
  }

  /**
   * @brief Gets the contacts of the slow passes by name.
   * @return the position on the probed axis of each contact, e.g. { x1: 12.5 }
   */
  getNamedContacts() {
    return this.sequence.steps
      .filter(({ type }) => type === STEP_PROBE)
      .reduce((acc, { axis, contact }, index) => {
        const position = this.contacts[index];
        return (contact && position) ? { ...acc, [contact]: position[axis.toLowerCase()] } : acc;
      }, {});
  }
}
