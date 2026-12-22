import type { OpenOptions, PortInfo } from '@cncjs-next/shared/protocol';
import { errorCode } from 'app/lib/serialOpenError';
import {
  type KeyValueStorage,
  getBrowserStorage,
  readItem,
  writeItem,
} from './storage';

export const LAST_PORT_KEY = 'cncjs.tablet.lastPort';
export const LAST_BAUDRATE_KEY = 'cncjs.tablet.lastBaudrate';
export const AUTO_RECONNECT_KEY = 'cncjs.tablet.autoReconnect';

export const DEFAULT_BAUDRATE = 115200;
/** Common baud rates, same set as the desktop Connection widget. */
export const BAUDRATES = [250000, 115200, 76800, 57600, 38400, 19200, 9600, 2400];

/** The part of the shared socket controller this class uses. */
export interface ConnectionController {
  listPorts(callback?: (ports?: PortInfo[]) => void): void;
  openPort(port: string, options: OpenOptions, callback?: (err?: unknown) => void): void;
  closePort(port: string, callback?: (err?: unknown) => void): void;
  addListener(eventName: string, listener: (...args: any[]) => void): boolean;
  removeListener(eventName: string, listener: (...args: any[]) => void): boolean;
}

export interface ConnectionMachine {
  getState(): { connection: { isOpen: boolean; port: string } };
}

export interface ConnectionViewState {
  ports: PortInfo[];
  loading: boolean;
  connecting: boolean;
  /** Path of the port that failed to open; cleared by the next action. */
  error: string | null;
  /** `code` of the open error (`EPORTLOCKED`: held by another program), `null` when the server gave none. */
  errorCode: string | null;
  selectedPort: string;
  baudrate: number;
}

type Listener = (state: ConnectionViewState) => void;

/**
 * Port list, selection and open/close for the tablet connect sheet. It uses the one shared
 * socket controller (no second socket) and mirrors the desktop Connection widget: it re-opens
 * the last port once after the first port list when auto-reconnect is on. The last port,
 * baud rate and the auto-reconnect flag are remembered per device.
 */
export class TabletConnection {
  private state: ConnectionViewState;

  private listeners = new Set<Listener>();

  private started = false;

  private hasAutoReconnected = false;

  private loadingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly controller: ConnectionController,
    private readonly machine: ConnectionMachine,
    private readonly storage: KeyValueStorage | null = getBrowserStorage(),
  ) {
    const baudrate = Number(readItem(storage, LAST_BAUDRATE_KEY));
    this.state = {
      ports: [],
      loading: false,
      connecting: false,
      error: null,
      errorCode: null,
      selectedPort: readItem(storage, LAST_PORT_KEY) || '',
      baudrate: BAUDRATES.includes(baudrate) ? baudrate : DEFAULT_BAUDRATE,
    };
  }

  getState(): ConnectionViewState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.controller.addListener('serialport:list', this.onList);
    this.controller.addListener('serialport:error', this.onError);
    this.controller.addListener('serialport:open', this.onOpen);
    this.controller.addListener('serialport:close', this.onClose);
    this.refresh();
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    this.started = false;
    this.controller.removeListener('serialport:list', this.onList);
    this.controller.removeListener('serialport:error', this.onError);
    this.controller.removeListener('serialport:open', this.onOpen);
    this.controller.removeListener('serialport:close', this.onClose);
    this.clearLoadingTimer();
  }

  refresh(): void {
    this.clearLoadingTimer();
    this.set({ loading: true });
    // Give up the spinner when the server never answers.
    this.loadingTimer = setTimeout(() => this.set({ loading: false }), 5000);
    this.controller.listPorts();
  }

  selectPort(port: string): void {
    this.set({ selectedPort: port, error: null, errorCode: null });
  }

  setBaudrate(baudrate: number): void {
    this.set({ baudrate, error: null, errorCode: null });
  }

  /** User action: opens the selected port as Grbl and turns auto-reconnect on. */
  open(): void {
    const { selectedPort, baudrate } = this.state;
    if (!selectedPort) {
      return;
    }
    writeItem(this.storage, AUTO_RECONNECT_KEY, '1');
    this.hasAutoReconnected = true; // a manual open replaces the automatic one
    this.openPort(selectedPort, baudrate);
  }

  /** User action: closes the current port and turns auto-reconnect off until the next open. */
  close(): void {
    const { isOpen, port } = this.machine.getState().connection;
    if (!isOpen) {
      return;
    }
    writeItem(this.storage, AUTO_RECONNECT_KEY, '0');
    this.controller.closePort(port); // `serialport:close` refreshes the list
  }

  private openPort(port: string, baudrate: number): void {
    this.set({ connecting: true, error: null, errorCode: null });
    this.controller.openPort(port, { controllerType: 'Grbl', baudrate }, (err) => {
      if (err) {
        this.set({ connecting: false, error: port, errorCode: errorCode(err) ?? this.state.errorCode });
      }
    });
  }

  private onList = (ports: PortInfo[] = []): void => {
    this.clearLoadingTimer();
    const { selectedPort } = this.state;
    const known = ports.some((p) => p.port === selectedPort);
    this.set({ ports, loading: false, selectedPort: known || !ports.length ? selectedPort : '' });

    this.tryAutoReconnect();
  };

  /**
   * Re-opens the last port once. A port the server already holds open (`inuse`, e.g. after a page reload or while the
   * desktop UI is attached) is opened too: the server then just attaches this client to the running controller.
   */
  private tryAutoReconnect(): void {
    if (this.hasAutoReconnected || this.machine.getState().connection.isOpen) {
      return;
    }
    if (readItem(this.storage, AUTO_RECONNECT_KEY) !== '1') {
      this.hasAutoReconnected = true;
      return;
    }
    const lastPort = readItem(this.storage, LAST_PORT_KEY);
    const entry = this.state.ports.find((p) => p.port === lastPort);
    if (!entry) {
      // The port is not plugged in (an empty list may just not have arrived yet).
      this.hasAutoReconnected = this.state.ports.length > 0;
      return;
    }
    this.hasAutoReconnected = true;
    this.openPort(entry.port, this.state.baudrate);
  }

  private onError = (options: { port?: string; err?: unknown } = {}): void => {
    this.set({ connecting: false, error: options.port || this.state.selectedPort, errorCode: errorCode(options.err) });
  };

  private onOpen = (options: { port?: string; baudrate?: number } = {}): void => {
    const port = options.port || this.state.selectedPort;
    writeItem(this.storage, LAST_PORT_KEY, port);
    const baudrate = options.baudrate && BAUDRATES.includes(options.baudrate) ? options.baudrate : this.state.baudrate;
    writeItem(this.storage, LAST_BAUDRATE_KEY, String(baudrate));
    this.set({ connecting: false, error: null, errorCode: null, selectedPort: port, baudrate });
  };

  private onClose = (): void => {
    this.set({ connecting: false });
    this.controller.listPorts();
  };

  private clearLoadingTimer(): void {
    if (this.loadingTimer) {
      clearTimeout(this.loadingTimer);
      this.loadingTimer = null;
    }
  }

  private set(patch: Partial<ConnectionViewState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener(this.state));
  }
}
