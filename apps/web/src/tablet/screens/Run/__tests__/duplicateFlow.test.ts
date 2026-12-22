/* eslint-env jest */
import { ServerFileError, uploadToServer, type SaveFile } from 'app/lib/server-files';
import { DuplicateAsker, uploadErrorKey, type DuplicatePrompt } from '../lib/duplicateFlow';

const conflict = (suggestedName: string) => ({ status: 409, body: { exists: true, suggestedName } });

describe('DuplicateAsker', () => {
  it('publishes the prompt and resolves with the chosen option', async () => {
    const seen: Array<DuplicatePrompt | null> = [];
    const asker = new DuplicateAsker((p) => seen.push(p));
    const answer = asker.ask('a.nc', 'a-1.nc');
    expect(seen).toEqual([{ name: 'a.nc', suggestedName: 'a-1.nc' }]);
    asker.choose('rename');
    await expect(answer).resolves.toBe('rename');
    expect(seen[seen.length - 1]).toBeNull();
  });

  it('dismiss and a second ask cancel the open prompt', async () => {
    const asker = new DuplicateAsker(() => {});
    const first = asker.ask('a.nc', 'a-1.nc');
    const second = asker.ask('b.nc', 'b-1.nc');
    await expect(first).resolves.toBe('cancel');
    asker.dismiss();
    await expect(second).resolves.toBe('cancel');
  });

  it('ignores a choice when nothing is pending', () => {
    const onChange = jest.fn();
    new DuplicateAsker(onChange).choose('overwrite');
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ['overwrite', { overwrite: true }],
    ['rename', { rename: true }],
  ] as const)('drives uploadToServer: %s retries with the matching flag', async (choice, flag) => {
    const asker = new DuplicateAsker(() => {});
    const save: SaveFile = jest.fn()
      .mockRejectedValueOnce(conflict('sq-1.nc'))
      .mockResolvedValueOnce({ status: 200, body: { file: choice === 'rename' ? 'sq-1.nc' : 'sq.nc' } });
    const done = uploadToServer(save, 'sq.nc', 'G0', asker.ask);
    await new Promise((resolve) => {
 setTimeout(resolve, 0);
});
    asker.choose(choice);
    await expect(done).resolves.toEqual({ saved: true, name: choice === 'rename' ? 'sq-1.nc' : 'sq.nc' });
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining(flag));
  });

  it('cancel saves nothing', async () => {
    const asker = new DuplicateAsker(() => {});
    const save: SaveFile = jest.fn().mockRejectedValueOnce(conflict('sq-1.nc'));
    const done = uploadToServer(save, 'sq.nc', 'G0', asker.ask);
    await new Promise((resolve) => {
 setTimeout(resolve, 0);
});
    asker.choose('cancel');
    await expect(done).resolves.toEqual({ saved: false });
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('uploadErrorKey', () => {
  it('maps server file errors and falls back to unknown', () => {
    expect(uploadErrorKey(new ServerFileError('type', 'x', 415))).toBe('type');
    expect(uploadErrorKey(new ServerFileError('storage', 'x', 507))).toBe('storage');
    expect(uploadErrorKey(new Error('boom'))).toBe('unknown');
    expect(uploadErrorKey(null)).toBe('unknown');
  });
});
