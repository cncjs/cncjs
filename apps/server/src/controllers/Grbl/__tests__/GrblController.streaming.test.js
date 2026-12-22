/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// Characterization tests (plan 2.6.0): sender + workflow. Load, start, ok-paced
// character-counting streaming, pause/resume/stop, errors mid-run and completion.
import {
  advance,
  createHarness,
  destroyHarness,
  expectGolden,
  startClock,
  stopClock,
  toGoldenEvents,
  visible,
} from './helpers/grblHarness';

jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));

const IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';
const RUN = '<Run|MPos:1.000,0.000,0.000|FS:500,0>';
const DWELL = '%wait ; Wait for the planner to empty';

// Seven 22-character lines: with the 120 byte window (127 - 8 reserved... see
// GrblController.js:344) five lines (5 * 23 = 115 bytes) fit before the sender blocks.
const line = (n) => `G1 X${n}.000 Y${n}.000 F1000`;
const PROGRAM = [1, 2, 3, 4, 5, 6, 7].map(line).join('\n');

let h;

beforeEach(() => {
  startClock();
});

afterEach(() => {
  destroyHarness(h);
  h = null;
  jest.restoreAllMocks();
  stopClock();
});

const start = async (gcode = PROGRAM, options) => {
  h = await createHarness({ ready: true, ...options });
  h.receive(IDLE);
  await h.tick(1);
  h.takeWire();
  h.socket.clear();
  h.controller.command('gcode:load', 'job.nc', gcode);
  h.socket.clear();
  return h;
};

describe('load', () => {
  it('appends the planner-empty dwell, emits gcode:load and returns the sender status', async () => {
    await start();
    h.socket.clear();
    const callback = jest.fn();
    h.controller.command('gcode:load', 'job.nc', PROGRAM, { xmax: 10 }, callback);

    expect(h.socket.events).toEqual([
      ['gcode:load', 'job.nc', PROGRAM + '\n' + DWELL, { xmax: 10 }],
    ]);
    expect(h.triggers).toContain('gcode:load');
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0]).toBeNull();
    expect(callback.mock.calls[0][1]).toMatchObject({ name: 'job.nc', total: 8, sent: 0, received: 0 });
    expect(h.wire).toEqual([]);
    expect(h.controller.workflow.state).toBe('idle');
  });

  it('accepts the context argument as the callback (overload)', async () => {
    await start();
    const callback = jest.fn();
    h.controller.command('gcode:load', 'job.nc', PROGRAM, callback);
    expect(callback).toHaveBeenCalledWith(null, expect.objectContaining({ name: 'job.nc' }));
  });

  it('reloading while running stops the workflow first', async () => {
    await start();
    h.controller.command('gcode:start');
    h.socket.clear();
    h.controller.command('gcode:load', 'other.nc', 'G0 X1');
    expect(h.socket.names()).toEqual(['gcode:load', 'workflow:state']);
    expect(h.controller.workflow.state).toBe('idle');
  });

  it('unload stops the workflow, clears the sender and announces gcode:unload', async () => {
    await start();
    h.controller.command('gcode:start');
    h.socket.clear();
    h.controller.command('gcode:unload');
    expect(h.socket.names()).toEqual(['workflow:state', 'gcode:unload']);
    expect(h.controller.sender.state.gcode).toBe('');
  });
});

describe('start and ok-paced streaming', () => {
  it('emits workflow:state then fills the 120 byte window with five lines', async () => {
    await start();
    h.controller.command('gcode:start');
    expect(h.socket.names()).toEqual(['workflow:state']);
    expect(h.socket.events[0]).toEqual(['workflow:state', 'running']);
    expect(h.triggers).toContain('gcode:start');
    expect(h.takeWire()).toEqual([1, 2, 3, 4, 5].map(n => line(n) + '\n'));
    expect(h.controller.sender.state).toMatchObject({ sent: 5, received: 0, startTime: Date.now() });
    expect(h.controller.sender.sp.dataLength).toBe(115);
  });

  it('each ok frees one line and releases exactly the next one, in order', async () => {
    await start();
    h.controller.command('gcode:start');
    h.takeWire();
    h.receive('ok');
    expect(h.takeWire()).toEqual([line(6) + '\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual([line(7) + '\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual([]); // `%wait` dwell is held back: hold + G4 sent
  });

  it('ok replies while running are not echoed as serialport:read', async () => {
    await start();
    h.controller.command('gcode:start');
    h.socket.clear();
    h.receive('ok', 'ok');
    expect(h.socket.only('serialport:read')).toEqual([]);
  });

  it('%wait turns into a held `G4 P0.5` that blocks until its ok', async () => {
    await start('G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    expect(h.takeWire()).toEqual(['G0 X1\n', 'G0 X2\n', 'G4 P0.5\n']);
    expect(h.controller.sender.state.hold).toBe(true);
    expect(h.controller.sender.state.holdReason).toEqual({ data: '%wait', msg: DWELL });
    h.receive('ok', 'ok');
    expect(h.controller.sender.state.hold).toBe(true);
    h.receive('ok'); // dwell completed
    expect(h.controller.sender.state.hold).toBe(false);
    expect(h.controller.sender.state).toMatchObject({ sent: 3, received: 3 });
  });

  it('sender data while the workflow is idle is dropped', async () => {
    await start();
    h.controller.sender.emit('data', 'G0 X9\n', {});
    expect(h.wire).toEqual([]);
  });
});

describe('completion', () => {
  const finishProgram = async () => {
    await start('G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.receive('ok', 'ok', 'ok');
  };

  it('records the finish time and stops the workflow once the machine has been idle for > 500 ms', async () => {
    await finishProgram();
    expect(h.controller.actionTime.senderFinishTime).toBe(Date.now());
    h.socket.clear();

    h.receive(IDLE);
    await h.tick(2); // 500 ms: not yet "> 500"
    expect(h.controller.workflow.state).toBe('running');
    h.receive(IDLE);
    await h.tick(1);
    expect(h.controller.workflow.state).toBe('idle');
    expect(h.socket.only('workflow:state')).toEqual([['workflow:state', 'idle']]);
    expect(h.triggers).toContain('gcode:stop');
    expect(h.controller.actionTime.senderFinishTime).toBe(0);
  });

  it('keeps extending the finish time while the machine is still moving', async () => {
    await finishProgram();
    for (let i = 0; i < 8; i++) {
      h.receive(RUN);
      await h.tick(1);
    }
    expect(h.controller.workflow.state).toBe('running');
    h.receive(IDLE);
    await h.tick(2);
    expect(h.controller.workflow.state).toBe('running');
    h.receive(IDLE);
    await h.tick(2);
    expect(h.controller.workflow.state).toBe('idle');
  });

  it('start clears a stale finish time', async () => {
    await start();
    h.controller.actionTime.senderFinishTime = 42;
    h.controller.command('gcode:start');
    expect(h.controller.actionTime.senderFinishTime).toBe(0);
  });
});

describe('pause / resume / stop', () => {
  it('pause writes `!`, enters paused and keeps acknowledging without sending', async () => {
    await start();
    h.controller.command('gcode:start');
    h.takeWire();
    h.socket.clear();

    h.controller.command('gcode:pause');
    expect(h.takeWire()).toEqual(['!']);
    expect(h.socket.events).toEqual([
      ['workflow:state', 'paused'],
      ['serialport:write', '!', { source: 'client' }],
    ]);
    expect(h.triggers).toContain('gcode:pause');
    expect(h.controller.sender.state.hold).toBe(true);

    h.receive('ok', 'ok');
    expect(h.wire).toEqual([]);
    expect(h.controller.sender.state).toMatchObject({ sent: 5, received: 2 });
  });

  it('resume writes `~` first, then resumes and sends the next lines', async () => {
    await start();
    h.controller.command('gcode:start');
    h.controller.command('gcode:pause');
    h.receive('ok', 'ok');
    h.takeWire();
    h.socket.clear();

    h.controller.command('gcode:resume');
    expect(h.takeWire()).toEqual(['~', line(6) + '\n', line(7) + '\n', 'G4 P0.5\n']);
    expect(h.socket.names()).toEqual(['serialport:write', 'workflow:state']);
    expect(h.triggers).toContain('gcode:resume');
    expect(h.controller.workflow.state).toBe('running');
  });

  it('resume resets the feeder queue', async () => {
    await start();
    h.controller.command('gcode:start');
    h.controller.command('gcode:pause');
    h.controller.feeder.feed(['G0 X1']);
    h.controller.command('gcode:resume');
    expect(h.controller.feeder.size()).toBe(0);
  });

  it('stop rewinds the sender and writes nothing', async () => {
    await start();
    h.controller.command('gcode:start');
    h.takeWire();
    h.socket.clear();
    h.controller.command('gcode:stop');
    expect(h.socket.events).toEqual([['workflow:state', 'idle']]);
    expect(h.wire).toEqual([]);
    expect(h.controller.sender.state).toMatchObject({ sent: 0, received: 0 });
    expect(h.triggers).toContain('gcode:stop');
  });

  it('force stop while Run feeds hold, waits 500 ms, then resets only if Hold was reached', async () => {
    await start();
    h.controller.command('gcode:start');
    h.receive(RUN);
    await h.tick(1);
    h.takeWire();

    h.controller.command('gcode:stop', { force: true });
    expect(h.takeWire()).toEqual(['!']);
    h.receive('<Hold:0|MPos:1.000,0.000,0.000|FS:0,0>');
    await h.tick(1); // state propagates to the controller on the tick
    await advance(250);
    expect(h.takeWire().filter(w => w !== '?' && w !== '$G\n')).toEqual(['\x18']);
  });

  it('force stop sends `!` again and then ^X if the machine stays in Run (B15)', async () => {
    await start();
    h.controller.command('gcode:start');
    h.receive(RUN);
    await h.tick(1);
    h.takeWire();
    h.controller.command('gcode:stop', { force: true });
    await advance(600);
    expect(h.takeWire().filter(w => w !== '?' && w !== '$G\n')).toEqual(['!']); // still polling
    await advance(700);
    expect(h.takeWire().filter(w => w !== '?' && w !== '$G\n')).toEqual(['!', '\x18']);
  });

  it('force stop while already in Hold sends ^X immediately (B15)', async () => {
    await start();
    h.controller.command('gcode:start');
    h.receive('<Hold:0|MPos:1.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    h.takeWire();
    h.controller.command('gcode:stop', { force: true });
    expect(h.takeWire().filter(w => w !== '?' && w !== '$G\n')).toEqual(['\x18']);
  });

  it('force stop while Idle sends nothing (B15)', async () => {
    await start();
    h.takeWire();
    h.controller.command('gcode:stop', { force: true });
    await advance(1500);
    expect(h.takeWire().filter(w => w !== '?' && w !== '$G\n')).toEqual([]);
  });
});

describe('errors mid-run', () => {
  it('pauses the workflow and reports the failing line (default)', async () => {
    await start();
    h.controller.command('gcode:start');
    h.receive('ok');
    h.takeWire();
    h.socket.clear();

    h.receive('error:20');

    // B6: line 2 fails (ln=2) and line 2 is echoed (it used to echo line 1).
    expect(h.socket.events).toEqual([
      ['serialport:read', `> ${line(2)} (ln=2)`],
      ['serialport:read', 'error:20 (Unsupported command)'],
      ['workflow:state', 'paused'],
    ]);
    expect(h.controller.workflow.state).toBe('paused');
    expect(h.controller.sender.state.holdReason).toEqual({ err: true, msg: 'error:20 (Unsupported command)' });
  });

  it('B6: an error on the very first line echoes that line', async () => {
    await start();
    h.controller.command('gcode:start');
    h.socket.clear();
    h.receive('error:20');
    expect(h.socket.events[0]).toEqual(['serialport:read', `> ${line(1)} (ln=1)`]);
  });

  it('with state.controller.exception.ignoreErrors the program keeps running', async () => {
    await start(PROGRAM, { configValues: { 'state.controller.exception.ignoreErrors': true } });
    h.controller.command('gcode:start');
    h.takeWire();
    h.socket.clear();
    h.receive('error:20');
    expect(h.controller.workflow.state).toBe('running');
    expect(h.socket.names()).toEqual(['serialport:read', 'serialport:read']);
    expect(h.takeWire()).toEqual([line(6) + '\n']);
  });

  it('v0.9 error text is echoed raw and pauses with the raw message', async () => {
    await start();
    h.controller.command('gcode:start');
    h.receive('error: Bad number format');
    expect(h.controller.sender.state.holdReason).toEqual({ err: true, msg: 'error: Bad number format' });
  });
});

describe('program flow words (sender dataFilter)', () => {
  it('M0 pauses the workflow with the line as message but still sends the line', async () => {
    await start('G0 X1\nM0\nG0 X2');
    h.controller.command('gcode:start');
    expect(h.takeWire()).toEqual(['G0 X1\n', 'M0\n']);
    expect(h.controller.workflow.state).toBe('paused');
    expect(h.controller.sender.state.holdReason).toEqual({ data: 'M0', msg: 'M0' });
    expect(h.triggers).toContain('gcode:pause');
  });

  it('(%msg) text becomes the pause message of the next M0', async () => {
    await start('%msg Change the bit\nM0\nG0 X2');
    h.controller.command('gcode:start');
    expect(h.takeWire()).toEqual(['M0\n']);
    expect(h.controller.sender.state.holdReason).toEqual({ data: 'M0', msg: 'Change the bit' });
  });

  it('expressions are evaluated per line with the live machine position', async () => {
    h = await createHarness({ ready: true });
    h.receive('<Idle|MPos:10.000,0.000,0.000|FS:0,0>');
    h.controller.command('gcode:load', 'expr.nc', 'G0 X[posx + 1]');
    h.controller.command('gcode:start');
    expect(h.takeWire().filter(w => w.startsWith('G0'))).toEqual(['G0 X11\n']);
  });
});

describe('golden: complete job', () => {
  it('load, start, pace with oks, pause, resume, finish: socket events and bytes in order', async () => {
    const steps = [];
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    await h.tick(1);
    h.takeWire();
    h.socket.clear();

    const snap = (label) => {
      steps.push({
        step: label,
        events: toGoldenEvents(h.socket.events.splice(0).filter(e => !['controller:state', 'Grbl:state', 'controller:settings', 'Grbl:settings'].includes(e[0]))),
        wire: h.takeWire().map(visible),
      });
    };

    h.controller.command('gcode:load', 'job.nc', [1, 2, 3, 4, 5, 6, 7].map(line).join('\n'));
    snap('load');
    h.controller.command('gcode:start');
    snap('start');
    await h.tick(1);
    snap('tick after start');
    h.receive('ok', 'ok');
    snap('two oks');
    h.controller.command('gcode:pause');
    snap('pause');
    h.receive('ok');
    snap('ok while paused');
    h.controller.command('gcode:resume');
    snap('resume');
    h.receive('ok', 'ok', 'ok', 'ok');
    snap('four oks (program lines and dwell sent)');
    h.receive('ok', 'ok', 'ok');
    snap('remaining oks, job complete');
    h.receive(IDLE);
    await h.tick(3);
    snap('idle for >500 ms: auto stop');

    expectGolden('streaming-complete-job', steps);
  });
});
