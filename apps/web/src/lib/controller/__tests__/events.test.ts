import {
  COMMAND_NAMES,
  SERVER_EVENT_NAMES,
  SOCKET_LIFECYCLE_EVENT_NAMES,
  type ServerToClientEvents,
  type SocketLifecycleEvents,
} from '@cncjs-next/shared/protocol';
import Controller from '../Controller';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const assertType = <T extends true>() => {};

// Type level: the name tables cover every key of the event maps, in both directions.
assertType<Equal<typeof SERVER_EVENT_NAMES[number], keyof ServerToClientEvents>>();
assertType<Equal<typeof SOCKET_LIFECYCLE_EVENT_NAMES[number], keyof SocketLifecycleEvents>>();

describe('Controller.js event list matches the protocol', () => {
  test('listener keys equal ServerToClientEvents + socket lifecycle events', () => {
    const controller = new Controller(() => {});
    const actual = Object.keys(controller.listeners).sort();
    const expected = [...SERVER_EVENT_NAMES, ...SOCKET_LIFECYCLE_EVENT_NAMES].sort();
    expect(actual).toEqual(expected);
  });

  test('command names are unique', () => {
    expect(new Set(COMMAND_NAMES).size).toBe(COMMAND_NAMES.length);
  });
});
