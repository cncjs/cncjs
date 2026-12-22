import i18n from 'app/lib/i18n';
import controller, { typedController } from 'app/lib/controller';
import machine from 'app/lib/machine';
import {
  appendEntries,
  emptyLog,
  entryForRead,
  entryForWrite,
  type LogEntry,
  type LogState,
} from './logModel';

type Listener = () => void;

/** Notifications are coalesced to this interval, so a burst such as `$$` re-renders once. */
const FLUSH_MS = 60;

/**
 * Collects the controller's console traffic (`serialport:read` / `serialport:write`) for the Console screen.
 * It lives outside the component so output is kept from app start, also before the screen was first
 * opened and while its tab is hidden. Line text is only copied here; rendering is the screen's business.
 */
export class ConsoleLogStore {
  private state: LogState = emptyLog();

  private pending: LogEntry[] = [];

  private listeners = new Set<Listener>();

  private timer: ReturnType<typeof setTimeout> | null = null;

  private started = false;

  private isProgramRunning = () => machine.getState().workflow.state === 'running';

  /** Idempotent: attaches the socket listeners once. */
  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    typedController.addListener('serialport:read', this.handleRead);
    typedController.addListener('serialport:write', this.handleWrite);
    controller.addListener('serialport:open', this.handleOpen);
    controller.addListener('serialport:close', this.handleClose);
  }

  stop() {
    if (!this.started) {
      return;
    }
    this.started = false;
    typedController.removeListener('serialport:read', this.handleRead);
    typedController.removeListener('serialport:write', this.handleWrite);
    controller.removeListener('serialport:open', this.handleOpen);
    controller.removeListener('serialport:close', this.handleClose);
  }

  getState = (): LogState => {
    this.flush();
    return this.state;
  };

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  push(entry: LogEntry | null) {
    if (!entry) {
      return;
    }
    this.pending.push(entry);
    if (this.timer === null) {
      this.timer = setTimeout(this.notify, FLUSH_MS);
    }
  }

  clear() {
    this.pending = [];
    this.state = emptyLog();
    this.notify();
  }

  private flush() {
    if (this.pending.length > 0) {
      this.state = appendEntries(this.state, this.pending);
      this.pending = [];
    }
  }

  private notify = () => {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.flush();
    this.listeners.forEach((listener) => listener());
  };

  private handleRead = (data: string) => {
    this.push(entryForRead(data, this.isProgramRunning()));
  };

  private handleWrite = (data: string, context?: { source?: string }) => {
    this.push(entryForWrite({ data, source: context && context.source }, this.isProgramRunning()));
  };

  private handleOpen = (options: { port?: string; baudrate?: number }) => {
    this.push({ kind: 'system', text: i18n._('Connected to {{-port}} with a baud rate of {{- baudrate}}', { port: options && options.port, baudrate: options && options.baudrate }) });
  };

  private handleClose = () => {
    this.push({ kind: 'system', text: i18n._('Disconnected') });
  };
}

export const consoleLog = new ConsoleLogStore();
