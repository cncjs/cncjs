/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import Table from '..';

jest.mock('../table.css', () => ({}), { virtual: true });

const columns = [
  { title: 'Name', key: 'name', dataKey: 'name' },
  { title: 'Double', key: 'double', width: 80, className: 'text-nowrap', render: (value, row, index) => `${row.id * 2}@${index}` },
];
const data = [{ id: 1, name: 'one' }, { id: 2, name: 'two' }];

const render = (props) => {
  let renderer;
  act(() => {
    renderer = TestRenderer.create(<Table columns={columns} data={data} rowKey="id" {...props} />);
  });
  return renderer;
};
const text = (renderer) => JSON.stringify(renderer.toJSON());

describe('Table', () => {
  it('renders a semantic table with header and body cells', () => {
    const renderer = render();
    expect(renderer.root.findAllByType('th')).toHaveLength(2);
    expect(renderer.root.findAllByType('tr')).toHaveLength(3);
    expect(text(renderer)).toContain('2@0');
    expect(text(renderer)).toContain('4@1');
    expect(renderer.root.findAllByType('th')[1].props.style.width).toBe(80);
    expect(renderer.root.findAllByType('th')[1].props.className).toContain('text-nowrap');
  });

  it('supports rowKey as function, rowClassName and title/footer functions', () => {
    const renderer = render({ rowKey: (r) => `k${r.id}`, rowClassName: (r) => `row-${r.id}`, title: () => 'TITLE', footer: 'FOOT' });
    expect(text(renderer)).toContain('row-1');
    expect(text(renderer)).toContain('TITLE');
    expect(text(renderer)).toContain('FOOT');
  });

  it('shows emptyText when there is no data and a loader when loading', () => {
    expect(text(render({ data: [], emptyText: () => 'Nothing here' }))).toContain('Nothing here');
    const loading = render({ loading: true });
    expect(loading.root.findAll((n) => n.props.role === 'status')).toHaveLength(1);
    expect(loading.root.findByType('table').props['aria-busy']).toBe(true);
  });

  it('makes rows clickable and keyboard operable only with onRowClick', () => {
    const onRowClick = jest.fn();
    const renderer = render({ onRowClick });
    const row = renderer.root.findAllByType('tr')[1];
    expect(row.props.tabIndex).toBe(0);
    act(() => { row.props.onKeyDown({ key: 'Enter', target: 'x', currentTarget: 'x', preventDefault() {} }); });
    expect(onRowClick).toHaveBeenCalledWith(data[0], 0, expect.anything());
    expect(render().root.findAllByType('tr')[1].props.tabIndex).toBeUndefined();
  });

  it('exposes sort state on sortable headers', () => {
    const onClick = jest.fn();
    const renderer = render({ columns: [{ title: 'A', key: 'a', sortable: true, sortOrder: 'asc', onClick }] });
    const th = renderer.root.findByType('th');
    expect(th.props['aria-sort']).toBe('ascending');
    expect(th.props.tabIndex).toBe(0);
    act(() => { th.props.onClick(); });
    expect(onClick).toHaveBeenCalled();
  });

  it('hides the header with showHeader={false}', () => {
    expect(render({ showHeader: false }).root.findAllByType('th')).toHaveLength(0);
  });
});
