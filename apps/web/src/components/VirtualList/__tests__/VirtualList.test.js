/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import VirtualList from '..';

const renderItem = ({ index, style }) => <div key={index} style={style}>{`row ${index}`}</div>;

const render = (props) => {
  let renderer;
  act(() => {
    renderer = TestRenderer.create(
      <VirtualList width="100%" height={100} itemSize={20} itemCount={10000} renderItem={renderItem} {...props} />,
      { createNodeMock: () => ({ scrollTop: 0 }) }
    );
  });
  return renderer;
};

describe('VirtualList', () => {
  it('mounts only the visible rows plus the overscan', () => {
    const renderer = render({});
    // 100px / 20px = 5 visible rows, +3 overscan below
    expect(renderer.root.findAll(n => n.type === 'div' && n.props.style && n.props.style.position === 'absolute')).toHaveLength(8);
  });

  it('sizes the content for all rows and positions rows absolutely', () => {
    const renderer = render({});
    const rows = renderer.root.findAll(n => n.type === 'div' && n.props.style && n.props.style.position === 'absolute');
    expect(rows[2].props.style).toMatchObject({ top: 40, height: 20 });
    const inner = renderer.root.findAll(n => n.type === 'div' && n.props.style && n.props.style.height === 200000);
    expect(inner.length).toBeGreaterThan(0);
  });

  it('renders the window around scrollToIndex', () => {
    const renderer = render({ scrollToIndex: 500 });
    const texts = renderer.root.findAll(n => n.type === 'div' && typeof n.props.children === 'string').map(n => n.props.children);
    expect(texts).toContain('row 500');
    expect(texts).not.toContain('row 0');
  });

  it('renders nothing for an empty list', () => {
    const renderer = render({ itemCount: 0 });
    expect(renderer.root.findAll(n => n.type === 'div' && n.props.style && n.props.style.position === 'absolute')).toHaveLength(0);
  });
});
