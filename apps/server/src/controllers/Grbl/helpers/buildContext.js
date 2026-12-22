import { ensureArray } from 'ensure-type';
import { GLOBAL_OBJECTS as globalObjects } from '../../constants';

/**
 * Populates the evaluation context used by `%` expressions, `[...]` expression
 * translation and macros with the machine state of the given runner.
 *
 * Mutates and returns `context` (like the original `populateContext`); throws
 * when `context` is not an object, as before.
 *
 * @param {GrblRunner} runner
 * @param {object} sharedContext The user-defined global variables (`global.*`).
 * @param {object} context
 */
const buildContext = (runner, sharedContext, context) => {
  // Machine position
  const {
    x: mposx,
    y: mposy,
    z: mposz,
    a: mposa,
    b: mposb,
    c: mposc
  } = runner.getMachinePosition();

  // Work position
  const {
    x: posx,
    y: posy,
    z: posz,
    a: posa,
    b: posb,
    c: posc
  } = runner.getWorkPosition();

  // Modal group
  const modal = runner.getModalGroup();

  // Tool
  const tool = runner.getTool();

  // G-code parameters
  const parameters = runner.getParameters();

  return Object.assign(context || {}, {
    // User-defined global variables
    global: sharedContext,

    // Bounding box
    xmin: Number(context.xmin) || 0,
    xmax: Number(context.xmax) || 0,
    ymin: Number(context.ymin) || 0,
    ymax: Number(context.ymax) || 0,
    zmin: Number(context.zmin) || 0,
    zmax: Number(context.zmax) || 0,

    // Machine position
    mposx: Number(mposx) || 0,
    mposy: Number(mposy) || 0,
    mposz: Number(mposz) || 0,
    mposa: Number(mposa) || 0,
    mposb: Number(mposb) || 0,
    mposc: Number(mposc) || 0,

    // Work position
    posx: Number(posx) || 0,
    posy: Number(posy) || 0,
    posz: Number(posz) || 0,
    posa: Number(posa) || 0,
    posb: Number(posb) || 0,
    posc: Number(posc) || 0,

    // Modal group
    modal: {
      motion: modal.motion,
      wcs: modal.wcs,
      plane: modal.plane,
      units: modal.units,
      distance: modal.distance,
      feedrate: modal.feedrate,
      program: modal.program,
      spindle: modal.spindle,
      // M7 and M8 may be active at the same time, but a modal group violation might occur when issuing M7 and M8 together on the same line. Using the new line character (\n) to separate lines can avoid this issue.
      coolant: ensureArray(modal.coolant).join('\n'),
    },

    // Tool
    tool: Number(tool) || 0,

    // G-code parameters
    params: parameters,

    // Global objects
    ...globalObjects,
  });
};

export default buildContext;
