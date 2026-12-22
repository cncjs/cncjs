import { typedController } from 'app/lib/controller';
import { answerOf, type SetResult } from './grblEdit';

export const ANSWER_TIMEOUT_MS = 5000;

/**
 * Sends one line through the controller (same path as the Console) and resolves with Grbl's first `ok` or `error:N`.
 * The editor only works while the machine is idle, so no other command is waiting for its answer.
 */
export const sendAndAwaitAnswer = (command: string, timeoutMs: number = ANSWER_TIMEOUT_MS): Promise<SetResult> => (
  new Promise<SetResult>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (result: SetResult) => {
      typedController.removeListener('serialport:read', onRead);
      if (timer) {
        clearTimeout(timer);
      }
      resolve(result);
    };
    function onRead(line: string) {
      const answer = answerOf(String(line));
      if (answer) {
        finish(answer);
      }
    }
    typedController.addListener('serialport:read', onRead);
    timer = setTimeout(() => finish({ ok: false, timeout: true }), timeoutMs);
    typedController.writeln(command);
  })
);

/** Asks for the whole `$$` list again; the machine store picks the values up from the controller. */
export const requestSettingsDump = (): void => {
  typedController.writeln('$$');
};
