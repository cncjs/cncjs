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
// Keep widget config in memory so tests can seed it and check what was saved
jest.mock('../../WidgetConfig', () => {
  const values = {};
  return class WidgetConfig {
    static values = values;

    get(key, defaultValue) {
      return key in values ? values[key] : defaultValue;
    }

    set(key, value) {
      values[key] = value;
    }
  };
});

const WidgetConfig = require('../../WidgetConfig');
const CustomWidget = require('../index').default;
const { MODAL_SETTINGS } = require('../constants');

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
    widget.setState = update => {
      const changes = typeof update === 'function' ? update(widget.state, widget.props) : update;
      widget.state = { ...widget.state, ...changes };
    };

    expect(findElement(widget.render(), 'CustomContent').props.fullscreen).toBe(false);

    widget.action.toggleFullscreen();
    expect(findElement(widget.render(), 'CustomContent').props.fullscreen).toBe(true);

    widget.action.toggleFullscreen();
    expect(findElement(widget.render(), 'CustomContent').props.fullscreen).toBe(false);
  });
});

// Create the widget without rendering it, with the given saved config. setState applies the update the way
// React does (object or updater function) and then runs componentDidUpdate, which saves to config.
const mount = (initialConfig = {}) => {
  Object.keys(WidgetConfig.values).forEach(key => delete WidgetConfig.values[key]);
  Object.assign(WidgetConfig.values, { url: 'http://localhost:8000/widget/', ...initialConfig });

  const widget = new CustomWidget(props);
  widget.setState = (update) => {
    const prevState = widget.state;
    const changes = typeof update === 'function' ? update(prevState, widget.props) : update;
    widget.state = { ...prevState, ...changes };
    widget.componentDidUpdate(widget.props, prevState);
  };
  return widget;
};

const state = ({ state: { disabled, minimized, isFullscreen } }) => ({ disabled: !!disabled, minimized, isFullscreen });

// The same, with the widget's "link enable with expand" setting turned on
const mountLinked = (initialConfig = {}) => mount({ linkEnableWithExpand: true, ...initialConfig });


// With the setting off (the default), each control changes only its own state, as before this setting existed
describe('setting off (default)', () => {
  test('the setting defaults to off', () => {
    const widget = mount();

    expect(widget.state.linkEnableWithExpand).toBe(false);
  });

  test('enabling a collapsed widget keeps it collapsed', () => {
    const widget = mount({ disabled: true, minimized: true });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: false, minimized: true, isFullscreen: false });
  });

  test('disabling an open widget keeps it open', () => {
    const widget = mount({ disabled: false, minimized: false });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
  });

  test('disabling a full screen widget keeps it full screen', () => {
    const widget = mount({ disabled: false, minimized: false });
    widget.action.toggleFullscreen();

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: true });
  });

  test('expanding a disabled widget does not enable it', () => {
    const widget = mount({ disabled: true, minimized: true });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
  });

  test('collapsing an enabled widget does not disable it', () => {
    const widget = mount({ disabled: false, minimized: false });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: false, minimized: true, isFullscreen: false });
  });

  test('entering full screen on a disabled widget expands it but does not enable it', () => {
    const widget = mount({ disabled: true, minimized: true });

    widget.action.toggleFullscreen();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: true });
  });

  test('leaving full screen keeps the widget expanded', () => {
    const widget = mount({ disabled: false, minimized: true });
    widget.action.toggleFullscreen();

    widget.action.toggleFullscreen();

    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('expand() opens a disabled widget without enabling it', () => {
    const widget = mount({ disabled: true, minimized: true });

    widget.expand();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
  });
});

describe('the setting', () => {
  test('is read from the saved widget config', () => {
    const widget = mount({ linkEnableWithExpand: true });

    expect(widget.state.linkEnableWithExpand).toBe(true);
  });

  test('takes effect after it is saved in the Settings dialog, without a reload', () => {
    const widget = mount({ disabled: true, minimized: true });
    widget.action.openModal(MODAL_SETTINGS);
    const settings = findElement(widget.render(), 'Settings');

    // The dialog writes the config itself, then calls onSave
    WidgetConfig.values.linkEnableWithExpand = true;
    settings.props.onSave();

    expect(widget.state.linkEnableWithExpand).toBe(true);
    widget.action.toggleMinimized();
    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('turning it off again restores the unlinked behavior', () => {
    const widget = mount({ linkEnableWithExpand: true, disabled: false, minimized: false });
    widget.action.openModal(MODAL_SETTINGS);
    const settings = findElement(widget.render(), 'Settings');

    WidgetConfig.values.linkEnableWithExpand = false;
    settings.props.onSave();
    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
  });

  test('stays in the config when other widget state is saved', () => {
    const widget = mount({ linkEnableWithExpand: true, disabled: true, minimized: true });

    widget.action.toggleMinimized();

    expect(WidgetConfig.values.linkEnableWithExpand).toBe(true);
  });
});

describe('enable switch, linked', () => {
  test('enabling a collapsed widget only switches it on, it stays collapsed', () => {
    const widget = mountLinked({ disabled: true, minimized: true });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: false, minimized: true, isFullscreen: false });
  });

  test('enabling an expanded, disabled widget (after Expand All) keeps it expanded', () => {
    const widget = mountLinked({ disabled: true, minimized: false });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('disabling an open widget collapses it', () => {
    const widget = mountLinked({ disabled: false, minimized: false });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: true, isFullscreen: false });
  });

  test('disabling a collapsed widget keeps it collapsed', () => {
    const widget = mountLinked({ disabled: false, minimized: true });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: true, isFullscreen: false });
  });

  test('disabling a full screen widget leaves full screen and collapses it', () => {
    const widget = mountLinked({ disabled: false, minimized: false });
    widget.action.toggleFullscreen();

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: true, isFullscreen: false });
    expect(findElement(widget.render(), 'CustomContent').props).toMatchObject({ disabled: true, fullscreen: false });
  });

  test('enabling again after that does not bring back full screen or expand', () => {
    const widget = mountLinked({ disabled: false, minimized: false });
    widget.action.toggleFullscreen();
    widget.action.toggleDisabled();

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: false, minimized: true, isFullscreen: false });
  });

  test('treats a widget with no saved disabled value as enabled', () => {
    const widget = mountLinked({ minimized: false });

    widget.action.toggleDisabled();

    expect(state(widget)).toEqual({ disabled: true, minimized: true, isFullscreen: false });
  });
});

describe('collapse / expand button, linked', () => {
  test('expanding a disabled widget also enables it', () => {
    const widget = mountLinked({ disabled: true, minimized: true });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('expanding a disabled widget with no URL only expands it', () => {
    const widget = mountLinked({ disabled: true, minimized: true, url: '' });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
  });

  test('collapsing an enabled widget does not disable it', () => {
    const widget = mountLinked({ disabled: false, minimized: false });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: false, minimized: true, isFullscreen: false });
  });

  test('expanding a collapsed, enabled widget leaves it enabled', () => {
    const widget = mountLinked({ disabled: false, minimized: true });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('collapsing a disabled widget that was opened by Expand All keeps it disabled', () => {
    const widget = mountLinked({ disabled: true, minimized: false });

    widget.action.toggleMinimized();

    expect(state(widget)).toEqual({ disabled: true, minimized: true, isFullscreen: false });
  });
});

describe('Expand All / Collapse All (public expand() and collapse()), linked', () => {
  test('expand() opens a disabled widget without enabling it', () => {
    const widget = mountLinked({ disabled: true, minimized: true });

    widget.expand();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
    expect(findElement(widget.render(), 'CustomContent').props.disabled).toBe(true);
  });

  test('expand() and collapse() leave an enabled widget enabled', () => {
    const widget = mountLinked({ disabled: false, minimized: false });

    widget.collapse();
    expect(state(widget)).toEqual({ disabled: false, minimized: true, isFullscreen: false });

    widget.expand();
    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('collapse() keeps a disabled widget disabled', () => {
    const widget = mountLinked({ disabled: true, minimized: false });

    widget.collapse();

    expect(state(widget)).toEqual({ disabled: true, minimized: true, isFullscreen: false });
  });
});

describe('full screen and enable, linked', () => {
  test('entering full screen expands a collapsed widget, leaving keeps it expanded', () => {
    const widget = mountLinked({ disabled: false, minimized: true });

    widget.action.toggleFullscreen();
    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: true });

    widget.action.toggleFullscreen();
    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: false });
  });

  test('entering full screen on a disabled widget also enables it', () => {
    const widget = mountLinked({ disabled: true, minimized: true });

    widget.action.toggleFullscreen();

    expect(state(widget)).toEqual({ disabled: false, minimized: false, isFullscreen: true });
    expect(findElement(widget.render(), 'CustomContent').props).toMatchObject({ disabled: false, fullscreen: true });
  });

  test('entering full screen on a disabled widget with no URL does not enable it', () => {
    const widget = mountLinked({ disabled: true, minimized: true, url: '' });

    widget.action.toggleFullscreen();

    expect(state(widget)).toEqual({ disabled: true, minimized: false, isFullscreen: true });
  });
});

describe('saved settings, linked', () => {
  test('saves disabled and minimized after each change', () => {
    const widget = mountLinked({ disabled: false, minimized: false });

    widget.action.toggleDisabled();
    expect(WidgetConfig.values).toMatchObject({ disabled: true, minimized: true });

    widget.action.toggleMinimized();
    expect(WidgetConfig.values).toMatchObject({ disabled: false, minimized: false });

    widget.action.toggleMinimized();
    expect(WidgetConfig.values).toMatchObject({ disabled: false, minimized: true });
  });

  test('a disabled widget opened by Expand All is still open after a reload', () => {
    const before = mountLinked({ disabled: true, minimized: true });
    before.expand();
    const saved = { ...WidgetConfig.values };

    const after = mountLinked(saved);

    expect(state(after)).toEqual({ disabled: true, minimized: false, isFullscreen: false });
  });
});
