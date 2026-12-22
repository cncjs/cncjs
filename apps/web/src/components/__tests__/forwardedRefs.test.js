/* eslint-env jest */
// findDOMNode replacements: the wrappers hand their DOM element to the ref.
const React = require('react');
const TestRenderer = require('react-test-renderer');
const Iframe = require('../Iframe').default;
const Image = require('../../widgets/Webcam/Image').default;
const OverflowTooltip = require('../OverflowTooltip').default;
const { Form, Textarea } = require('../Validation');

const render = (element, nodes = {}) => {
  let renderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(element, { createNodeMock: el => nodes[el.type] || { type: el.type } });
  });
  return renderer;
};

describe('forwarded DOM refs', () => {
  test('Iframe forwards its ref to the <iframe> element', () => {
    const ref = React.createRef();
    render(React.createElement(Iframe, { ref, src: 'about:blank', sandbox: { allowScripts: true } }));
    expect(ref.current).toEqual({ type: 'iframe' });
  });

  test('Iframe maps the sandbox flags and keeps the border reset', () => {
    const renderer = render(React.createElement(Iframe, { src: 'x', sandbox: { allowScripts: true, allowForms: true }, style: { color: 'red' } }));
    const { props } = renderer.root.findByType('iframe');
    expect(props.sandbox).toBe('allow-scripts allow-forms');
    expect(props.style).toEqual({ borderWidth: 0, color: 'red' });
  });

  test('Image forwards its ref to the <img> element', () => {
    const ref = React.createRef();
    render(React.createElement(Image, { ref, src: 'a.png' }));
    expect(ref.current).toEqual({ type: 'img' });
  });

  test('OverflowTooltip titles the element only when its content overflows', () => {
    const node = { clientWidth: 10, scrollWidth: 50 };
    const renderer = render(React.createElement(OverflowTooltip, { title: 'full text' }, 'text'), { div: node });
    expect(renderer.root.findByType('div').props.title).toBe('full text');
  });

  test('a Validation control exposes its wrapper element', () => {
    const ref = React.createRef();
    render(React.createElement(Form, null, React.createElement(Textarea, { ref, name: 'content', value: 'x' })));
    expect(ref.current.element).toEqual({ type: 'div' });
  });
});
