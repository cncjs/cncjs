import fsp from 'fs/promises';
import * as autolevel from '../../../lib/autolevel';
import logger from '../../../lib/logger';
import { toWireError } from '../../utils/wire-error';
import { parseProbeFile, formatProbeFile } from '../helpers/probeFile';

const log = logger('controller:Grbl');

export default {
  'autolevel:start': (ctrl, args) => {
    const [params = {}] = args;
    const {
      mode = 'full',
      startX,
      endX,
      stepX,
      startY,
      endY,
      stepY,
      clearanceZ,
      startZ,
      endZ,
      feedrate,
      scanDirection = 'x',
      scanPattern = 'raster',
    } = params;

    if (mode === 'test') {
      // Test mode: single probe at current XY position, no probe results
      const testGCode = [
        'G90',
        `G0 Z${clearanceZ}`,
        `G0 Z${startZ}`,
        `G38.2 Z${endZ} F${feedrate}`,
        `G0 Z${clearanceZ}`,
      ];
      log.info(`[autolevel:start] Test probe: clearanceZ=${clearanceZ}, startZ=${startZ}, endZ=${endZ}, F=${feedrate}`);
      ctrl.command('gcode', testGCode);
      return;
    }

    // Full mode: multi-point probe grid
    const probePoints = autolevel.createProbeXYPoints({
      startX,
      endX,
      stepX,
      startY,
      endY,
      stepY,
      scanDirection,
      scanPattern,
    });

    // Reset probe state
    ctrl.probe.start(probePoints, {
      startX,
      endX,
      stepX,
      startY,
      endY,
      stepY,
      clearanceZ,
      startZ,
      endZ,
      feedrate,
    });

    log.info(`[autolevel:start] Start probing with ${probePoints.length} points`);

    // Generate probe G-code
    const probeGCodes = [];
    probePoints.forEach((point, index) => {
      const { x, y } = point;

      probeGCodes.push(`(Auto Level: probing point ${index})`);

      probeGCodes.push('G90');
      probeGCodes.push(`G0 Z${clearanceZ}`);
      probeGCodes.push(`G0 X${x} Y${y}`);
      probeGCodes.push(`G0 Z${startZ}`);
      if (index === 0) {
        probeGCodes.push(`G38.2 Z${endZ} F${feedrate / 2}`);
      } else {
        probeGCodes.push(`G38.2 Z${endZ} F${feedrate}`);
      }
      probeGCodes.push(`G0 Z${clearanceZ}`);
    });

    log.info(`[autolevel:start] Starting probing with ${probePoints.length} points`);
    ctrl.command('gcode', probeGCodes);
  },
  'autolevel:stop': (ctrl) => {
    // Reset the machine to cancel the probe cycle immediately
    ctrl.command('reset');

    // Clear probe state
    ctrl.probe.reset();
    log.info('[autolevel:stop] Probe stopped and state cleared');
  },
  'autolevel:getProbeState': (ctrl, args) => {
    const [, callback] = args;
    if (typeof callback === 'function') {
      callback(null, { state: ctrl.probe.state });
    }
  },
  'autolevel:loadFromFile': async (ctrl, args) => {
    const [filepath, callback] = args;

    try {
      const data = await fsp.readFile(filepath, 'utf8');
      const { probedPositions, minZ, maxZ } = parseProbeFile(data);

      ctrl.probe.setProbedPositions(probedPositions, minZ, maxZ);

      if (typeof callback === 'function') {
        callback(null, { success: true, state: ctrl.probe.state });
      }

      log.info(`[autolevel:load] Loaded ${probedPositions.length} points from ${filepath}`);
    } catch (err) {
      log.error('[autolevel:load] Error loading probe data:', err);
      if (typeof callback === 'function') {
        callback(toWireError(err, 'EIO'), { success: false, state: null });
      }
    }
  },
  'autolevel:saveToFile': async (ctrl, args) => {
    const [filepath, callback] = args;

    try {
      const { probedPositions } = ctrl.probe.state;
      const data = formatProbeFile(probedPositions);

      await fsp.writeFile(filepath, data, 'utf8');

      if (typeof callback === 'function') {
        callback(null, { success: true, filepath });
      }

      log.info(`[autolevel:saveToFile] Saved ${probedPositions.length} points to ${filepath}`);
    } catch (err) {
      log.error('[autolevel:saveToFile] Error saving probe data:', err);
      if (typeof callback === 'function') {
        callback(toWireError(err, 'EIO'), { success: false, filepath });
      }
    }
  },
  'autolevel:applyProbeCompensation': (ctrl, args) => {
    const [params, callback] = args;
    const {
      gcode: gcodeStr,
      probeData,
    } = params;

    // Use AutoLevel static method for compensation (step size auto-detected from probeData)
    const compensatedGcode = autolevel.applyProbeCompensation(gcodeStr, probeData);

    log.info('[autolevel:applyProbeCompensation] Probe compensation applied');

    if (typeof callback === 'function') {
      callback(null, { compensatedGcode });
    }
  },
};
