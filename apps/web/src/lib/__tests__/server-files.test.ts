/* eslint-env jest */
import { filterFiles, ServerFileError, uploadToServer } from '../server-files';

const conflict = { status: 409, body: { exists: true, suggestedName: 'a (1).nc' } };

describe('uploadToServer', () => {
  test('saves and reports the server-side name', async () => {
    const save = jest.fn().mockResolvedValue({ status: 200, body: { file: 'a.nc' } });
    const onDuplicate = jest.fn();
    await expect(uploadToServer(save, 'a.nc', 'G0', onDuplicate)).resolves.toEqual({ saved: true, name: 'a.nc' });
    expect(save).toHaveBeenCalledWith({ name: 'a.nc', content: 'G0' });
    expect(onDuplicate).not.toHaveBeenCalled();
  });

  test('goes on without storing when the server has no watch directory', async () => {
    const save = jest.fn().mockRejectedValue({ status: 400, body: { code: 'ENOTCONFIGURED' } });
    await expect(uploadToServer(save, 'a.nc', 'G0', jest.fn())).resolves.toEqual({ saved: true, name: 'a.nc' });
    expect(save).toHaveBeenCalledTimes(1);
  });

  test('duplicate + overwrite retries with overwrite', async () => {
    const save = jest.fn().mockRejectedValueOnce(conflict).mockResolvedValueOnce({ body: { file: 'a.nc' } });
    const onDuplicate = jest.fn().mockResolvedValue('overwrite');
    await expect(uploadToServer(save, 'a.nc', 'G0', onDuplicate)).resolves.toEqual({ saved: true, name: 'a.nc' });
    expect(onDuplicate).toHaveBeenCalledWith('a.nc', 'a (1).nc');
    expect(save).toHaveBeenLastCalledWith({ name: 'a.nc', content: 'G0', overwrite: true });
  });

  test('duplicate + keep both uses the name the server picked', async () => {
    const save = jest.fn().mockRejectedValueOnce(conflict).mockResolvedValueOnce({ body: { file: 'a (1).nc' } });
    const result = await uploadToServer(save, 'a.nc', 'G0', jest.fn().mockResolvedValue('rename'));
    expect(result).toEqual({ saved: true, name: 'a (1).nc' });
    expect(save).toHaveBeenLastCalledWith({ name: 'a.nc', content: 'G0', rename: true });
  });

  test('duplicate + cancel saves nothing more', async () => {
    const save = jest.fn().mockRejectedValue(conflict);
    await expect(uploadToServer(save, 'a.nc', 'G0', jest.fn().mockResolvedValue('cancel'))).resolves.toEqual({ saved: false });
    expect(save).toHaveBeenCalledTimes(1);
  });

  test.each([
    [400, 'name'], [415, 'type'], [413, 'size'], [507, 'storage'], [500, 'unknown']
  ])('maps status %i to kind %s', async (status, kind) => {
    const save = jest.fn().mockRejectedValue({ status, body: { msg: 'boom' } });
    await expect(uploadToServer(save, 'a.nc', 'G0', jest.fn())).rejects.toMatchObject({ kind, message: 'boom' });
  });

  test('a network error (no response) is an unknown ServerFileError', async () => {
    const save = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(uploadToServer(save, 'a.nc', 'G0', jest.fn())).rejects.toBeInstanceOf(ServerFileError);
  });
});

describe('filterFiles', () => {
  const files = [{ name: 'Part.nc' }, { name: 'lid.gcode' }];
  test('matches case-insensitively as a substring', () => {
    expect(filterFiles(files, 'PART')).toEqual([files[0]]);
    expect(filterFiles(files, '.')).toEqual(files);
  });
  test('blank query keeps all', () => {
    expect(filterFiles(files, '  ')).toBe(files);
  });
});
