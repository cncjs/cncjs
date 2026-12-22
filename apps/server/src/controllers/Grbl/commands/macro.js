import _ from 'lodash';
import logger from '../../../lib/logger';
import config from '../../../services/configstore';
import monitor from '../../../services/monitor';
import { toWireError } from '../../utils/wire-error';
import { rejectWhileRunning } from './program';

const log = logger('controller:Grbl');
const noop = _.noop;

export default {
  'macro:run': (ctrl, args) => {
    let [id, context = {}, callback = noop] = args;
    if (typeof context === 'function') {
      callback = context;
      context = {};
    }

    const macros = config.get('macros');
    const macro = _.find(macros, { id: id });

    if (!macro) {
      log.error(`Cannot find the macro: id=${id}`);
      callback(toWireError({ code: 'ERR_MACRO_NOT_FOUND', message: `Cannot find the macro: id=${id}` }));
      return;
    }

    if (rejectWhileRunning(ctrl, `macro ${macro.name}`, callback)) {
      return;
    }

    ctrl.event.trigger('macro:run');

    ctrl.command('gcode', macro.content, context);
    callback(null);
  },
  'macro:load': (ctrl, args) => {
    let [id, context = {}, callback = noop] = args;
    if (typeof context === 'function') {
      callback = context;
      context = {};
    }

    const macros = config.get('macros');
    const macro = _.find(macros, { id: id });

    if (!macro) {
      log.error(`Cannot find the macro: id=${id}`);
      callback(toWireError({ code: 'ERR_MACRO_NOT_FOUND', message: `Cannot find the macro: id=${id}` }));
      return;
    }

    ctrl.event.trigger('macro:load');

    ctrl.command('gcode:load', macro.name, macro.content, context, callback);
  },
  'watchdir:load': (ctrl, args) => {
    const [file, callback = noop] = args;
    const context = {}; // empty context

    monitor.readFile(file, (err, data) => {
      if (err) {
        callback(err);
        return;
      }

      ctrl.command('gcode:load', file, data, context, callback);
    });
  },
};
