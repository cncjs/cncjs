import i18n from 'app/lib/i18n';

/** Code the server gives a failed `open` when another program holds the serial port (docs/protocol.md). */
export const PORT_LOCKED = 'EPORTLOCKED';

/** The `code` of a `ProtocolError` (or of an older server's string/`{}`), `null` when there is none. */
export const errorCode = (err: unknown): string | null => {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : null;
};

/** The user-facing text of a failed `open`: names the cause when the port is held by another program. */
export const openErrorMessage = (port: string, code: string | null): string => {
  if (code === PORT_LOCKED) {
    return i18n._('The serial port \'{{- port}}\' is already in use by another program (for example another CNCjs instance).', { port });
  }
  return i18n._('Error opening serial port \'{{- port}}\'', { port });
};
