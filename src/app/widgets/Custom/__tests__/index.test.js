/* eslint-env jest */
jest.mock('app/lib/controller', () => ({
  port: '',
  type: '',
  state: {},
  workflow: { state: 'idle' },
  addListener: jest.fn(),
  removeListener: jest.fn()
}));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => {
  const Widget = () => null;
  [
    'Header', 'Title', 'Sortable', 'Controls', 'Button',
    'DropdownButton', 'DropdownMenuItem', 'Content'
  ].forEach(name => {
    Widget[name] = `Widget.${name}`;
  });
  return Widget;
});
jest.mock('../Custom', () => 'CustomContent');
jest.mock('../Settings', () => 'Settings');
jest.mock('../index.styl', () => ({ widgetContent: 'widget-content', hidden: 'hidden', fullscreen: 'fullscreen' }));
jest.mock('../../WidgetConfig', () => class WidgetConfig {
  get(key, defaultValue) {
    return defaultValue;
  }
});

const CustomWidget = require('../index').default;

const props = {
  widgetId: 'custom:test',
  onFork: jest.fn(),
  onRemove: jest.fn(),
  sortable: { handleClassName: 'handle', filterClassName: 'filter' }
};

// Walk the element tree returned by render() and return the first element of the given type
const findElement = (element, type) => {
  if (!element || typeof element !== 'object') {
    return null;
  }
  if (Array.isArray(element)) {
    for (const child of element) {
      const found = findElement(child, type);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (element.type === type) {
    return element;
  }
  return findElement(element.props && element.props.children, type);
};

describe('fullscreen', () => {
  test('passes the fullscreen state to the iframe content', () => {
    const widget = new CustomWidget(props);
    widget.setState = changes => {
      widget.state = { ...widget.state, ...changes };
    };

    expect(findElement(widget.render(), 'CustomContent').props.fullscreen).toBe(false);

    widget.action.toggleFullscreen();
    expect(findElement(widget.render(), 'CustomContent').props.fullscreen).toBe(true);

    widget.action.toggleFullscreen();
    expect(findElement(widget.render(), 'CustomContent').props.fullscreen).toBe(false);
  });
});

describe('iframe widget actions', () => {
  test('applies partial state updates and preserves fullscreen invariants', () => {
    const widget = new CustomWidget(props);
    widget.setState = update => {
      const changes = typeof update === 'function' ? update(widget.state, widget.props) : update;
      if (changes) {
        widget.state = { ...widget.state, ...changes };
      }
    };
    const onWidgetAction = findElement(widget.render(), 'CustomContent').props.onWidgetAction;

    onWidgetAction('widget:setState', { expanded: false });
    onWidgetAction('widget:setState', { expanded: false });
    expect(widget.state.minimized).toBe(true);
    onWidgetAction('widget:setState', { expanded: true });
    expect(widget.state.minimized).toBe(false);
    onWidgetAction('widget:setState', { expanded: false, fullscreen: true });
    expect(widget.state).toMatchObject({ minimized: false, isFullscreen: true });
    onWidgetAction('widget:setState', { expanded: false });
    expect(widget.state).toMatchObject({ minimized: false, isFullscreen: true });
    widget.collapse();
    onWidgetAction('widget:setState', { expanded: false });
    expect(widget.state).toMatchObject({ minimized: true, isFullscreen: true });
    onWidgetAction('widget:setState', { fullscreen: true });
    expect(widget.state).toMatchObject({ minimized: false, isFullscreen: true });
    onWidgetAction('widget:setState', { fullscreen: false, expanded: false });
    expect(widget.state).toMatchObject({ minimized: true, isFullscreen: false });
    onWidgetAction('widget:setState', { expanded: 'true', fullscreen: null });
    onWidgetAction('widget:setState', null);
    expect(widget.state).toMatchObject({ minimized: true, isFullscreen: false });
  });
});

describe('enable from the disabled notice', () => {
  test('onChange from the content updates the widget state', () => {
    const widget = new CustomWidget(props);
    widget.setState = update => {
      const changes = typeof update === 'function' ? update(widget.state, widget.props) : update;
      widget.state = { ...widget.state, ...changes };
    };
    widget.state = { ...widget.state, disabled: true, minimized: false };

    findElement(widget.render(), 'CustomContent').props.onChange('disabled', false);

    expect(widget.state.disabled).toBe(false);
    expect(widget.state.minimized).toBe(false);
    expect(findElement(widget.render(), 'CustomContent').props.disabled).toBe(false);
  });
});
