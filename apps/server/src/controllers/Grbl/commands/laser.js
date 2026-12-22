import { ensurePositiveNumber } from 'ensure-type';

export default {
  'lasertest:on': (ctrl, args) => {
    const [power = 0, duration = 0, maxS = 1000] = args;
    const commands = [
      // https://github.com/gnea/grbl/wiki/Grbl-v1.1-Laser-Mode
      // The laser will only turn on when Grbl is in a G1, G2, or G3 motion mode.
      'G1F1',
      'M3S' + ensurePositiveNumber(Math.round(maxS * (power / 100)))
    ];
    if (duration > 0) {
      commands.push('G4P' + ensurePositiveNumber(duration / 1000));
      commands.push('M5S0');
    }
    ctrl.command('gcode', commands);
  },
  'lasertest:off': (ctrl) => {
    const commands = [
      'M5S0'
    ];
    ctrl.command('gcode', commands);
  },
};
