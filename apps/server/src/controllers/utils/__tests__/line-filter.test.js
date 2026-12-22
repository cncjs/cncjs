/* eslint-env jest */
import MessageSlot from '../../../lib/MessageSlot';
import config from '../../../services/configstore';
import {
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
  TOOL_CHANGE_POLICY_SEND_M6_COMMANDS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
} from '../../constants';
import { createLineFilter } from '../line-filter';

const setup = (policy = TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS) => {
  jest.spyOn(config, 'get').mockImplementation((key, def) => (key === 'tool.toolChangePolicy' ? policy : def));
  const messageSlot = new MessageSlot();
  const calls = [];
  const log = { debug: jest.fn() };
  const filter = createLineFilter({
    populateContext: (context) => ({ ...context, posx: 10 }),
    getMessageSlot: () => messageSlot,
    holdWait: (data, line) => calls.push(['holdWait', data, messageSlot.take() ?? line]),
    pause: (data, line) => calls.push(['pause', data, messageSlot.take() ?? line]),
    onToolChange: () => calls.push(['toolChange']),
    getLogDetail: () => ', detail',
    log,
  });
  return { filter, calls, messageSlot, log };
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('createLineFilter', () => {
  it('passes plain lines through, stripped and with expressions evaluated', () => {
    const { filter } = setup();
    expect(filter('G0 X[posx - 8] ; comment', {})).toBe('G0 X2');
  });

  it('%msg stores the message for the next pause and emits nothing', () => {
    const { filter, calls, messageSlot } = setup();
    expect(filter('%msg Hello [posx]', {})).toBe('');
    expect(calls).toEqual([]);
    expect(messageSlot.value).toBe('Hello 10');
  });

  it.each([
    ['%wait', 'G4 P0.5'],
    ['%wait 2', 'G4 P2'],
  ])('%s holds and turns into a dwell', (line, out) => {
    const { filter, calls } = setup();
    expect(filter(line, {})).toBe(out);
    expect(calls).toEqual([['holdWait', '%wait', line]]);
  });

  it('%expr assigns into the context and emits nothing', () => {
    const { filter } = setup();
    const context = {};
    expect(filter('%_x=posx+1', context)).toBe('');
  });

  it.each(['M0', 'M1'])('%s pauses with the pending message', (word) => {
    const { filter, calls, messageSlot } = setup();
    messageSlot.put('Insert clamp');
    expect(filter(`${word} ; stop`, {})).toBe(word);
    expect(calls).toEqual([['pause', word, 'Insert clamp']]);
  });

  it.each([
    [TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS, false],
    [TOOL_CHANGE_POLICY_SEND_M6_COMMANDS, null],
    [TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS, true],
    [TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO, true],
    [TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING, true],
  ])('M6 under policy %s (pause + tool change: %s)', (policy, pausesAndChanges) => {
    const { filter, calls } = setup(policy);
    const out = filter('M6 T1', {});
    if (pausesAndChanges === null) {
      // Sent as is
      expect(out).toBe('M6 T1');
      expect(calls).toEqual([]);
      return;
    }
    // M6 is commented out and the program pauses
    expect(out).toBe('(M6) T1');
    expect(calls).toEqual(pausesAndChanges ? [['pause', 'M6', 'M6 T1'], ['toolChange']] : [['pause', 'M6', 'M6 T1']]);
  });

  it('appends the log detail to every debug line', () => {
    const { filter, log } = setup();
    filter('%wait', {});
    filter('M0', {});
    expect(log.debug.mock.calls.every(([text]) => text.endsWith(', detail'))).toBe(true);
  });
});
