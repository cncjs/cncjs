/* eslint-env jest */
jest.mock('app/lib/log', () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../index.styl', () => ({ terminalContainer: 'terminal-container' }));
jest.mock('@xterm/xterm', () => ({ Terminal: jest.fn() }));
jest.mock('@xterm/addon-fit', () => ({ FitAddon: jest.fn() }));

const TerminalWrapper = require('../Terminal').default;

// Runs in Jest's node environment: the component is constructed and attached to fakes, nothing is mounted
const make = ({ props, term, proposed = { cols: 120, rows: 20 }, visible = true } = {}) => {
  const wrapper = new TerminalWrapper({ ...TerminalWrapper.defaultProps, ...props });
  wrapper.term = {
    cols: 80,
    rows: 15,
    element: {},
    options: {},
    write: jest.fn(),
    resize: jest.fn(),
    selectAll: jest.fn(),
    clearSelection: jest.fn(),
    hasSelection: jest.fn(() => false),
    ...term
  };
  wrapper.fitAddon = { proposeDimensions: jest.fn(() => proposed) };
  wrapper.container = { style: {}, offsetWidth: visible ? 500 : 0, offsetHeight: visible ? 300 : 0 };
  return wrapper;
};

describe('Terminal output', () => {
  test('the first line replaces the empty row, later lines start new rows', () => {
    const wrapper = make();
    wrapper.writeln('one');
    wrapper.writeln('two');

    expect(wrapper.term.write.mock.calls).toEqual([['\x1b[2K\rone'], ['\r\ntwo']]);
  });

  test('clear erases screen and scrollback and starts over', () => {
    const wrapper = make();
    wrapper.writeln('one');
    wrapper.clear();
    wrapper.writeln('two');

    expect(wrapper.term.write.mock.calls[1]).toEqual(['\x1b[2J\x1b[3J\x1b[H']);
    expect(wrapper.term.write.mock.calls[2]).toEqual(['\x1b[2K\rtwo']);
  });

  test('does nothing once the terminal is disposed', () => {
    const wrapper = make();
    wrapper.term = null;
    expect(() => {
      wrapper.writeln('x');
      wrapper.clear();
      wrapper.selectAll();
      wrapper.clearSelection();
      wrapper.resize();
    }).not.toThrow();
    expect(wrapper.hasSelection()).toBe(false);
  });

  test('selection goes through the public API', () => {
    const wrapper = make();
    wrapper.selectAll();
    wrapper.clearSelection();
    expect(wrapper.term.selectAll).toHaveBeenCalled();
    expect(wrapper.term.clearSelection).toHaveBeenCalled();
  });
});

describe('Terminal size', () => {
  test('auto columns and rows follow the container', () => {
    const wrapper = make({ props: { cols: 'auto', rows: 'auto' } });
    wrapper.resize();
    expect(wrapper.term.resize).toHaveBeenCalledWith(120, 20);
  });

  test('fixed columns and rows are kept, within the limits', () => {
    const wrapper = make({ props: { cols: 256, rows: 15 } });
    wrapper.resize();
    expect(wrapper.term.resize).toHaveBeenCalledWith(256, 15);

    wrapper.resize(100000, 1);
    expect(wrapper.term.resize).toHaveBeenLastCalledWith(500, 5);
  });

  test('does not resize to the size it has, or while hidden', () => {
    const same = make({ props: { cols: 80, rows: 15 } });
    same.resize();
    expect(same.term.resize).not.toHaveBeenCalled();

    const hidden = make({ visible: false });
    hidden.resize();
    expect(hidden.term.resize).not.toHaveBeenCalled();
  });

  test('keeps the size when the container cannot be measured', () => {
    const wrapper = make({ proposed: null });
    wrapper.resize();
    expect(wrapper.term.resize).not.toHaveBeenCalled();
  });
});

describe('Terminal options', () => {
  test('applies changed props and refits when the font size changes', () => {
    const previous = { ...TerminalWrapper.defaultProps };
    const wrapper = make();
    wrapper.props = { ...previous, fontSize: 16, background: 'white', scrollback: 50 };
    wrapper.componentDidUpdate(previous);

    expect(wrapper.term.options.fontSize).toBe(16);
    expect(wrapper.term.options.scrollback).toBe(50);
    expect(wrapper.term.options.theme.background).toBe('#ffffff');
    expect(wrapper.container.style.backgroundColor).toBe('#ffffff');
    expect(wrapper.fitAddon.proposeDimensions).toHaveBeenCalled();
  });

  test('a click without a selection activates, selecting text does not', () => {
    const onActivate = jest.fn();
    const wrapper = make({ props: { onActivate } });
    wrapper.handleMouseUp();
    expect(onActivate).toHaveBeenCalledTimes(1);

    wrapper.term.hasSelection.mockReturnValue(true);
    wrapper.handleMouseUp();
    expect(onActivate).toHaveBeenCalledTimes(1);
  });
});
