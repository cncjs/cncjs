import type { DuplicateChoice, OnDuplicate, ServerFileError } from 'app/lib/server-files';

export interface DuplicatePrompt {
  name: string;
  suggestedName: string;
}

/**
 * Bridges the promise based `OnDuplicate` hook of `uploadToServer` to a dialog rendered by the screen:
 * `ask` publishes a prompt and resolves with the choice once `choose` is called. Cancel is the safe default
 * for everything that is not an explicit choice: a second `ask` while one is open, `dismiss` and unmount.
 */
export class DuplicateAsker {
  private pending: ((choice: DuplicateChoice) => void) | null = null;

  private readonly onChange: (prompt: DuplicatePrompt | null) => void;

  constructor(onChange: (prompt: DuplicatePrompt | null) => void) {
    this.onChange = onChange;
  }

  ask: OnDuplicate = (name, suggestedName) => {
    this.settle('cancel');
    return new Promise<DuplicateChoice>((resolve) => {
      this.pending = resolve;
      this.onChange({ name, suggestedName });
    });
  };

  choose(choice: DuplicateChoice): void {
    this.settle(choice);
  }

  dismiss(): void {
    this.settle('cancel');
  }

  private settle(choice: DuplicateChoice): void {
    const resolve = this.pending;
    this.pending = null;
    if (resolve) {
      this.onChange(null);
      resolve(choice);
    }
  }
}

/** Message key of an upload failure; the screen translates it (literals stay in the component for the i18n scanner). */
export type UploadErrorKey = 'name' | 'type' | 'size' | 'storage' | 'unknown';

export const uploadErrorKey = (err: unknown): UploadErrorKey => {
  const kind = err && typeof err === 'object' ? (err as ServerFileError).kind : undefined;
  return kind === 'name' || kind === 'type' || kind === 'size' || kind === 'storage' ? kind : 'unknown';
};

/** Accepted file extensions (the server allowlist, see F1.2). */
export const UPLOAD_EXTENSIONS = ['.nc', '.gcode', '.ngc', '.cnc', '.tap', '.txt', '.gc', '.ncc', '.tp', '.eia'];
