/* eslint-env jest */
import { renderToStaticMarkup } from 'react-dom/server';
import controller from 'app/lib/controller';
import { getMeasurementResults, planProbeOperation } from '../../../../server/lib/probe/operations';
import ProbeDialog from '../ProbeDialog';
import { createProfile } from '../wizardHelpers';

jest.mock('app/lib/i18n', () => ({
  _: (text, values = {}) => text.replace(/{{(\w+)}}/g, (_match, name) => values[name])
}));
jest.mock('app/lib/controller', () => ({ command: jest.fn() }));
jest.mock('../index.styl', () => ({}));
jest.mock('app/components/Buttons', () => ({
  Button: ({ btnStyle, ...props }) => require('react').createElement('button', props)
}));
jest.mock('app/components/Modal', () => {
  const React = require('react');
  const Part = ({ children }) => React.createElement('div', null, children);
  const Modal = ({ children, showCloseButton }) => React.createElement('div', { 'data-closable': String(showCloseButton) }, children);
  return Object.assign(Modal, { Header: Part, Title: Part, Body: Part, Footer: Part });
});

const profile = { ...createProfile('3d-probe'), id: '1', name: 'Test' };
const request = {
  operation: 'bore',
  profileId: '1',
  params: { axes: 'xy', diameter: 20, workPositionX: 0, workPositionY: 0, isMeasureOnly: false }
};
const { steps, measurements } = planProbeOperation(request.operation, profile, request.params);
const lines = ['; Bore', 'G91', 'G38.2 X-25 F100'];
const preview = { profile, wcs: 'G54', steps, lines };
const runningState = { ...preview, request, status: 'running', finishedSteps: 0, finishedLines: 0, contacts: [], results: [], message: '' };

// Mounts the dialog without a DOM, which the tests of this repository do not have
const mount = (props) => {
  const dialog = new ProbeDialog({
    request, units: 'mm', canRun: true, onRun: jest.fn(), onStop: jest.fn(), onClose: jest.fn(), ...props
  });
  dialog.setState = (state) => Object.assign(dialog.state, state);
  dialog.componentDidMount();
  return dialog;
};
const getHtml = (dialog) => renderToStaticMarkup(dialog.render());
const count = (html, pattern) => (html.match(pattern) || []).length;
const getText = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const getButtons = (html) => (html.match(/<button[^>]*>.*?<\/button>/g) || [])
  .filter(button => !button.includes('aria-expanded'))
  .map(button => `${getText(button).trim()}${/ disabled/.test(button) ? ' (disabled)' : ''}`);
const isClosable = (html) => html.includes('data-closable="true"');

beforeEach(() => {
  controller.command.mockReset();
});

test('before the run, shows the preview from the server and then allows the start', () => {
  const dialog = mount({ run: { status: 'idle' } });
  expect(getButtons(getHtml(dialog))).toEqual(['Cancel', 'Run Probe (disabled)']);

  const [command, previewRequest, callback] = controller.command.mock.calls[0];
  expect([command, previewRequest]).toEqual(['probe:preview', request]);
  callback(null, preview);

  const html = getHtml(dialog);
  expect(getButtons(html)).toEqual(['Cancel', 'Run Probe']);
  expect(count(html, /<li[ >]/g)).toBe(steps.length);
  expect(html).toContain('<svg');
  expect(html).toContain('Start anywhere inside the bore');
});

test('shows why there is no preview', () => {
  const dialog = mount({ run: { status: 'idle' } });
  controller.command.mock.calls[0][2]({ message: 'The probe profile was not found.' });

  const html = getHtml(dialog);
  expect(html).toMatch(/alert-danger[^>]*>The probe profile was not found\./);
  expect(getButtons(html)).toEqual(['Cancel', 'Run Probe (disabled)']);
});

test('keeps the preview until the server sends the first state of the run', () => {
  const dialog = mount({ run: { status: 'idle' } });
  controller.command.mock.calls[0][2](null, preview);
  dialog.props = { ...dialog.props, run: { status: 'running', request } };

  const html = getHtml(dialog);
  expect(getButtons(html)).toEqual(['Stop']);
  expect(count(html, /<li[ >]/g)).toBe(steps.length);
});

test('during the run, shows the touch and the step, and can only be stopped', () => {
  const contacts = [1, 2, 3].map(x => ({ x }));
  const html = getHtml(mount({ run: { ...runningState, finishedSteps: 5, contacts } }));

  expect(getText(html)).toContain('Touch 2 of 4');
  expect(count(html, /fa-check/g)).toBe(5);
  expect(html.split('<li ').findIndex(item => item.includes('aria-current="step"'))).toBe(6);
  expect(isClosable(html)).toBe(false);
  expect(getButtons(html)).toEqual(['Stop']);

  const stoppingHtml = getHtml(mount({ run: { ...runningState, status: 'stopping' } }));
  expect(getButtons(stoppingHtml)).toEqual(['Stop (disabled)']);
  expect(isClosable(stoppingHtml)).toBe(false);
});

test('after the run, shows the results or the message, and can be dismissed', () => {
  const results = getMeasurementResults(measurements, { x1: 10, x2: 28, y1: 5, y2: 23 });
  const html = getHtml(mount({ run: { ...runningState, status: 'succeeded', finishedSteps: steps.length, results } }));

  expect(html).toContain('alert-success');
  expect(count(html, /<tr/g)).toBe(results.length);
  expect(getButtons(html)).toEqual(['Dismiss']);
  expect(isClosable(html)).toBe(true);

  const stoppedHtml = getHtml(mount({ run: { ...runningState, status: 'stopped', message: 'No position was set.' } }));
  expect(stoppedHtml).toContain('alert-warning');
  expect(getText(stoppedHtml)).toContain('Probing was stopped. No position was set.');
  expect(stoppedHtml).not.toContain('<table');
});

test('shows the progress of manual lines in the lines themselves', () => {
  const manualRequest = { operation: 'manual', lines };
  const run = { ...runningState, request: manualRequest, profile: null, steps: [], finishedLines: 2 };
  const html = getHtml(mount({ request: manualRequest, run }));

  expect(html).not.toContain('<svg');
  expect(lines.every(line => html.includes(line))).toBe(true);
  expect(controller.command).not.toHaveBeenCalled();
});
