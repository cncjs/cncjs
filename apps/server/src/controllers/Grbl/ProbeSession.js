import { ensureFiniteNumber } from 'ensure-type';
import logger from '../../lib/logger';
import { in2mm } from '../utils/units';

const log = logger('controller:Grbl');

const createEmptyState = () => ({
  // The probed positions in the form of [{x, y, z}, ...]
  probedPositions: [],

  // The minimum and maximum Z values among the probed positions
  minZ: null,
  maxZ: null,

  // The probe points in the form of [{x, y}, ...]
  probePoints: [],

  // The probe configuration
  config: null,
});

/**
 * Autolevel probe tracking: the state of a probing run and the handler for the
 * `[PRB:...]` reports that fill it.
 */
class ProbeSession {
  state = createEmptyState();

  /**
   * @param {object} host Needs `runner` (positions, settings, modal group) and `emit`.
   */
  constructor(host) {
    this.host = host;
  }

  // Clears the state (probing stopped).
  reset() {
    this.state = createEmptyState();
  }

  // Starts a probing run over `probePoints`.
  start(probePoints, config) {
    this.state = {
      probedPositions: [],
      probePoints,
      minZ: null,
      maxZ: null,
      config,
    };
  }

  // Replaces the probed positions with positions loaded from a file.
  setProbedPositions(probedPositions, minZ, maxZ) {
    this.state.probedPositions = probedPositions;
    this.state.minZ = minZ;
    this.state.maxZ = maxZ;
  }

  /**
   * Handles a parsed `[PRB:x,y,z:result]` parameter report.
   */
  handlePRB(value) {
    const { host } = this;
    const { runner } = host;
    const probeState = this.state;

    log.debug('[autolevel] PRB parameter received:', value);
    // Machine position
    const {
      x: mposx,
      y: mposy,
      z: mposz,
      a: mposa,
      b: mposb,
      c: mposc,
    } = runner.getMachinePosition();

    // Work position
    const {
      x: posx,
      y: posy,
      z: posz,
      a: posa,
      b: posb,
      c: posc,
    } = runner.getWorkPosition();

    const wco = {
      x: (Number(mposx) - Number(posx)).toFixed(3),
      y: (Number(mposy) - Number(posy)).toFixed(3),
      z: (Number(mposz) - Number(posz)).toFixed(3),
      a: (Number(mposa) - Number(posa)).toFixed(3),
      b: (Number(mposb) - Number(posb)).toFixed(3),
      c: (Number(mposc) - Number(posc)).toFixed(3),
    };

    // [PRB:0.000,0.000,0.000:0]
    // The `PRB:` probe parameter message includes an additional `:` and suffix value is a boolean.
    // It denotes whether the last probe cycle was successful or not.
    if (value.result !== 1) {
      return;
    }

    // $13=1 means Grbl reports positions in inches (including PRB)
    // PRB units follow $13 (firmware setting), NOT G20/G21 modal state
    const reportInches = runner.settings?.settings?.['$13'] === '1';

    // Convert probe result to work coordinates, then to mm
    // Probe data is always stored in mm for consistent compensation math
    const probedPos = {
      x: ensureFiniteNumber(value.x) - Number(wco.x),
      y: ensureFiniteNumber(value.y) - Number(wco.y),
      z: ensureFiniteNumber(value.z) - Number(wco.z),
    };
    if (reportInches) {
      probedPos.x = in2mm(probedPos.x);
      probedPos.y = in2mm(probedPos.y);
      probedPos.z = in2mm(probedPos.z);
    }

    // Track probe data if probing is active
    log.debug('[autolevel] Checking probe state:', {
      probePoints: probeState.probePoints.length,
      probedPositions: probeState.probedPositions.length,
      probedPos
    });
    if (probeState.probePoints.length > 0 && probeState.probedPositions.length < probeState.probePoints.length) {
      // Record the measurement at the intended grid node's XY and keep only the
      // measured Z. The reported XY is quantised by the motor steps (a commanded
      // Y60 reads back as 59.999), and mixing quantised readings with exact node
      // values splits one grid line into two 0.001 mm apart: the detected grid
      // spacing collapses and the lattice fills with holes, so compensation
      // subdivides every move into thousands of segments over a broken surface.
      //
      // Probe points carry the units the probe G-code was emitted in, which is
      // the modal state -- $13 governs the PRB report only.
      const isImperial = runner.getModalGroup().units === 'G20';
      const gridNode = probeState.probePoints[probeState.probedPositions.length];
      probedPos.x = isImperial ? in2mm(gridNode.x) : gridNode.x;
      probedPos.y = isImperial ? in2mm(gridNode.y) : gridNode.y;

      const newProbedPositions = [...probeState.probedPositions, probedPos];
      const isCompleted = newProbedPositions.length >= probeState.probePoints.length;

      if (probeState.probedPositions.length === 0) {
        probeState.minZ = probedPos.z;
        probeState.maxZ = probedPos.z;
      } else {
        probeState.minZ = Math.min(probeState.minZ, probedPos.z);
        probeState.maxZ = Math.max(probeState.maxZ, probedPos.z);
      }

      probeState.probedPositions = newProbedPositions;

      log.debug(`[autolevel] Probed ${newProbedPositions.length}/${probeState.probePoints.length}: posX=${probedPos.x.toFixed(3)}, posY=${probedPos.y.toFixed(3)}, posZ=${probedPos.z.toFixed(3)}`);

      host.emit('autolevel:update', {
        current: newProbedPositions.length,
        total: probeState.probePoints.length,
        probedPos: { ...probedPos },
        minZ: probeState.minZ,
        maxZ: probeState.maxZ,
        maxDeviation: probeState.maxZ - probeState.minZ,
      });

      if (isCompleted) {
        host.emit('autolevel:complete');
        log.info('[autolevel] Probing completed');
      }
    }
  }
}

export default ProbeSession;
