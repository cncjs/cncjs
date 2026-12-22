// Client side of the server file library: every G-code file the user uploads is
// stored on the server (in its file folder) before it is loaded. Shared by the
// Visualizer upload button, the Workspace drag & drop and the tablet Run screen.

export type DuplicateChoice = 'overwrite' | 'rename' | 'cancel';

export type ServerFileErrorKind = 'name' | 'type' | 'size' | 'storage' | 'unknown';

export interface ServerFileEntry {
  name: string;
  size: number;
  mtime: string;
}

interface SaveResponse {
  status?: number;
  body?: { file?: string; code?: string; message?: string; msg?: string; exists?: boolean; suggestedName?: string };
}

export type SaveFile = (options: {
  name: string;
  content: string;
  overwrite?: boolean;
  rename?: boolean;
}) => Promise<SaveResponse>;

export type OnDuplicate = (name: string, suggestedName: string) => Promise<DuplicateChoice>;

export class ServerFileError extends Error {
  kind: ServerFileErrorKind;

  status?: number;

  constructor(kind: ServerFileErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'ServerFileError';
    this.kind = kind;
    this.status = status;
  }
}

const KIND_BY_STATUS: Record<number, ServerFileErrorKind> = {
  400: 'name',
  415: 'type',
  413: 'size',
  507: 'storage'
};

const toError = (res: SaveResponse | undefined): ServerFileError => {
  const status = res && res.status;
  const code = res && res.body && res.body.code;
  // A 400 is a name problem only when the server says so; validation errors (e.g. EVALIDATION) are not
  const kind = (status === 400 && code && code !== 'EINVALIDNAME') ? 'unknown' : ((status && KIND_BY_STATUS[status]) || 'unknown');
  return new ServerFileError(kind, (res && res.body && (res.body.message || res.body.msg)) || 'Failed to save the file', status);
};

export type UploadResult = { saved: true; name: string } | { saved: false };

// Saves `content` as `name` on the server. When the name is taken, `onDuplicate`
// decides: overwrite, keep both (the server numbers the new file) or cancel.
// Without a watch directory on the server nothing is stored and the upload goes on.
// Resolves `{ saved: false }` on cancel; rejects with ServerFileError otherwise.
export const uploadToServer = async (
  saveFile: SaveFile,
  name: string,
  content: string,
  onDuplicate: OnDuplicate
): Promise<UploadResult> => {
  let options: { overwrite?: boolean; rename?: boolean } = {};

  for (let attempt = 0; attempt < 2; ++attempt) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const res = await saveFile({ name, content, ...options });
      return { saved: true, name: (res.body && res.body.file) || name };
    } catch (res) {
      const failed = res as SaveResponse | undefined;
      if (failed?.body?.code === 'ENOTCONFIGURED') {
        // The server has no watch directory: the program is loaded without being stored
        return { saved: true, name };
      }
      if (attempt > 0 || !failed || failed.status !== 409 || !failed.body || !failed.body.exists) {
        throw toError(failed);
      }
      // eslint-disable-next-line no-await-in-loop
      const choice = await onDuplicate(name, failed.body.suggestedName || name);
      if (choice === 'cancel') {
        return { saved: false };
      }
      options = choice === 'overwrite' ? { overwrite: true } : { rename: true };
    }
  }
  throw new ServerFileError('unknown', 'Failed to save the file');
};

// Case-insensitive substring match on the file name; blank query keeps everything.
export const filterFiles = <T extends { name: string }>(files: T[], query: string): T[] => {
  const needle = query.trim().toLowerCase();
  return needle ? files.filter((file) => file.name.toLowerCase().includes(needle)) : files;
};
