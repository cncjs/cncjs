import { createCommands } from '../commands';

const setup = () => {
  const calls: unknown[][] = [];
  const commands = createCommands({
    command: (...args: unknown[]) => calls.push(args) && undefined,
  });
  return { calls, commands };
};
const ack = () => {};

describe('createCommands emits the same command calls as the widgets', () => {
  test('gcode sender', () => {
    const { calls, commands } = setup();
    commands.gcodeLoad('a.nc', 'G0X0');
    commands.gcodeLoad('a.nc', 'G0X0', { xmin: 0 }, ack);
    commands.gcodeUnload();
    commands.gcodeStart();
    commands.gcodeStop({ force: true });
    commands.gcodeStop();
    commands.gcodePause();
    commands.gcodeResume();
    expect(calls).toEqual([
      ['gcode:load', 'a.nc', 'G0X0'],
      ['gcode:load', 'a.nc', 'G0X0', { xmin: 0 }, ack],
      ['gcode:unload'],
      ['gcode:start'],
      ['gcode:stop', { force: true }],
      ['gcode:stop'],
      ['gcode:pause'],
      ['gcode:resume'],
    ]);
  });

  test('feeder and realtime commands', () => {
    const { calls, commands } = setup();
    commands.feederStart();
    commands.feederStop();
    commands.feedhold();
    commands.cyclestart();
    commands.homing();
    commands.sleep();
    commands.unlock();
    commands.reset();
    commands.energizeMotorsOn();
    commands.energizeMotorsOff();
    expect(calls).toEqual([
      ['feeder:start'], ['feeder:stop'], ['feedhold'], ['cyclestart'], ['homing'],
      ['sleep'], ['unlock'], ['reset'], ['energizeMotors:on'], ['energizeMotors:off'],
    ]);
  });

  test('overrides keep value 0 and laser test passes all three arguments', () => {
    const { calls, commands } = setup();
    commands.feedOverride(0);
    commands.feedOverride(-10);
    commands.spindleOverride(1);
    commands.rapidOverride(25);
    commands.lasertestOn(50, 100, 1000);
    commands.lasertestOff();
    expect(calls).toEqual([
      ['feedOverride', 0], ['feedOverride', -10], ['spindleOverride', 1], ['rapidOverride', 25],
      ['lasertest:on', 50, 100, 1000], ['lasertest:off'],
    ]);
  });

  test('gcode, jog and move', () => {
    const { calls, commands } = setup();
    commands.gcode('G21');
    commands.jog({ x: 1, y: -0.5 });
    commands.move({ z: 5 });
    expect(calls).toEqual([
      ['gcode', 'G21'],
      ['gcode', 'G91'],
      ['gcode', 'G0 X1 Y-0.5'],
      ['gcode', 'G90'],
      ['gcode', 'G0 Z5'],
    ]);
  });

  test('jog dead-man: start with ack, heartbeat and cancel by id', () => {
    const { calls, commands } = setup();
    const params = { axes: { y: 1 as const }, feedrate: 1000 };
    commands.jogStart(params, ack);
    commands.jogStart({ ...params, units: 'in' });
    commands.jogHeartbeat('abc');
    commands.jogCancelSession('abc');
    commands.jogCancelSession('abc', ack);
    commands.jogCancel();
    expect(calls).toEqual([
      ['jog:start', params, ack],
      ['jog:start', { ...params, units: 'in' }],
      ['jog:heartbeat', { id: 'abc' }],
      ['jog:cancel', { id: 'abc' }],
      ['jog:cancel', { id: 'abc' }, ack],
      ['jogCancel'],
    ]);
  });

  test('macros, watchdir, autolevel', () => {
    const { calls, commands } = setup();
    const context = { xmin: 0 };
    commands.macroRun('id1', context, ack);
    commands.macroLoad('id2', context, ack);
    commands.macroRun('id3', undefined, ack);
    commands.watchdirLoad('f.nc', ack);
    commands.autolevelStart({ mode: 'test', clearanceZ: 1 });
    commands.autolevelStop();
    commands.autolevelGetProbeState(ack);
    commands.autolevelApplyProbeCompensation({ gcode: 'G0', probeData: [] }, ack);
    expect(calls).toEqual([
      ['macro:run', 'id1', context, ack],
      ['macro:load', 'id2', context, ack],
      ['macro:run', 'id3', ack],
      ['watchdir:load', 'f.nc', ack],
      ['autolevel:start', { mode: 'test', clearanceZ: 1 }],
      ['autolevel:stop'],
      ['autolevel:getProbeState', null, ack],
      ['autolevel:applyProbeCompensation', { gcode: 'G0', probeData: [] }, ack],
    ]);
  });
});
