/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import Dropdown, { MenuItem } from '..';

jest.mock('../dropdown.css', () => ({}), { virtual: true });
jest.mock('../../Buttons/buttons.css', () => ({}), { virtual: true });

const listeners = {};

beforeAll(() => {
  global.document = {
    activeElement: null,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; }
  };
});

afterAll(() => {
  delete global.document;
});

const render = (props = {}) => {
  let renderer;
  act(() => {
    renderer = TestRenderer.create(
      <Dropdown {...props}>
        <Dropdown.Toggle>Menu</Dropdown.Toggle>
        <Dropdown.Menu>
          <MenuItem header>Header</MenuItem>
          <MenuItem eventKey="a" onSelect={props.itemSelect}>A</MenuItem>
          <MenuItem eventKey="b" disabled>B</MenuItem>
        </Dropdown.Menu>
      </Dropdown>,
      { createNodeMock: () => ({ contains: () => false, querySelector: () => null, querySelectorAll: () => [] }) }
    );
  });
  return renderer;
};

const isOpen = (renderer) => renderer.root.findAll((n) => n.type === 'div' && /btn-group/.test(n.props.className || ''))[0].props.className.includes('---open---');

describe('Dropdown', () => {
  it('opens on toggle click and exposes aria-expanded', () => {
    const renderer = render();
    expect(isOpen(renderer)).toBe(false);
    const toggle = renderer.root.findByType('button');
    act(() => { toggle.props.onClick({}); });
    expect(isOpen(renderer)).toBe(true);
    expect(renderer.root.findByType('button').props['aria-expanded']).toBe(true);
  });

  it('closes on Escape and on a click outside', () => {
    const renderer = render();
    act(() => { renderer.root.findByType('button').props.onClick({}); });
    act(() => { listeners.keydown({ key: 'Escape' }); });
    expect(isOpen(renderer)).toBe(false);

    act(() => { renderer.root.findByType('button').props.onClick({}); });
    act(() => { listeners.click({ button: 0, target: {} }); });
    expect(isOpen(renderer)).toBe(false);
  });

  it('selects an enabled item with its event key and closes; disabled items do nothing', () => {
    const onSelect = jest.fn();
    const renderer = render({ onSelect });
    act(() => { renderer.root.findByType('button').props.onClick({}); });
    const items = renderer.root.findAll((n) => n.props.role === 'menuitem');
    act(() => { items[1].props.onClick({ preventDefault() {} }); });
    expect(onSelect).not.toHaveBeenCalled();
    act(() => { items[0].props.onClick({ preventDefault() {} }); });
    expect(onSelect).toHaveBeenCalledWith('a', expect.anything());
    expect(isOpen(renderer)).toBe(false);
  });

  it('does not open when disabled', () => {
    const renderer = render({ disabled: true });
    act(() => { renderer.root.findByType('button').props.onClick({}); });
    expect(isOpen(renderer)).toBe(false);
  });
});
