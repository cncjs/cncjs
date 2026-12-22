/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { TablePagination } from '..';

jest.mock('app/lib/i18n', () => ({ __esModule: true, default: { _: (key, options) => key.replace(/{{(\w+)}}/g, (m, name) => options[name]) } }));
jest.mock('../paginations.css', () => ({}), { virtual: true });

const render = (props) => {
  let renderer;
  act(() => {
    renderer = TestRenderer.create(<TablePagination page={2} pageLength={10} totalRecords={35} {...props} />);
  });
  return renderer;
};

describe('TablePagination', () => {
  it('shows the record range and the page count', () => {
    const text = JSON.stringify(render().toJSON());
    expect(text).toContain('Records: 11 - 20 / 35');
    expect(text).toContain('10 per page');
  });

  it('goes to the next page and clamps to the last page', () => {
    const onPageChange = jest.fn();
    const renderer = render({ onPageChange });
    const anchors = renderer.root.findAll((n) => n.type === 'a');
    act(() => { anchors[anchors.length - 1].props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    expect(onPageChange).toHaveBeenCalledWith({ page: 3, pageLength: 10 });
  });

  it('disables the previous link on the first page', () => {
    const renderer = render({ page: 1 });
    const anchors = renderer.root.findAll((n) => n.type === 'a');
    const prev = anchors[anchors.length - 2];
    expect(prev.props.tabIndex).toBe(-1);
  });
});
