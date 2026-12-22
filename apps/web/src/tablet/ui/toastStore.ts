export type MessageTone = 'info' | 'ok' | 'warn' | 'danger';

export interface ToastItem {
  id: number;
  message: string;
  tone: MessageTone;
}

type Listener = (toasts: ToastItem[]) => void;

const DEFAULT_DURATION_MS = 4000;

/**
 * App-wide toast queue. Screens call `showToast(...)`; the shell renders the ToastHost.
 * Plain module state so it works from class components, event handlers and socket callbacks alike.
 */
class ToastStore {
  private items: ToastItem[] = [];

  private listeners = new Set<Listener>();

  private nextId = 1;

  show(message: string, tone: MessageTone = 'info', durationMs: number = DEFAULT_DURATION_MS): number {
    const id = this.nextId++;
    this.items = [...this.items.slice(-2), { id, message, tone }]; // at most three at a time
    this.emit();
    if (durationMs > 0) {
      setTimeout(() => this.dismiss(id), durationMs);
    }
    return id;
  }

  dismiss(id: number): void {
    const next = this.items.filter((item) => item.id !== id);
    if (next.length !== this.items.length) {
      this.items = next;
      this.emit();
    }
  }

  getToasts(): ToastItem[] {
    return this.items;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener(this.items));
  }
}

export const toasts = new ToastStore();

/** Shows a toast. Returns its id (for `dismissToast`). */
export const showToast = (message: string, tone: MessageTone = 'info', durationMs?: number): number => (
  toasts.show(message, tone, durationMs)
);

export const dismissToast = (id: number): void => toasts.dismiss(id);
