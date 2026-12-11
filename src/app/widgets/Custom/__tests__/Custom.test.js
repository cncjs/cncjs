/* eslint-env jest */
jest.mock('app/config/settings', () => ({ version: '1.2.3' }));
jest.mock('app/store', () => ({
  get: jest.fn(key => (key === 'session.token' ? 'test-token' : undefined))
}));
jest.mock('app/lib/ResizeObserver', () => jest.fn());
jest.mock('app/lib/controller', () => ({ port: '/dev/ttyUSB0', type: 'Grbl' }));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/log', () => ({ error: jest.fn(), warn: jest.fn() }));
jest.mock('../index.styl', () => ({
  inactiveContent: 'inactive-content',
  disabledContent: 'disabled-content',
  enableLink: 'enable-link'
}));

const { renderToStaticMarkup } = require('react-dom/server');
const controller = require('app/lib/controller');
const Custom = require('../Custom').default;

const defaultProps = {
  config: {},
  disabled: false,
  expanded: true,
  fullscreen: false,
  url: 'http://localhost:8000/widget/',
  port: '/dev/ttyUSB0'
};

const mounted = [];
let previousWindow;

beforeEach(() => {
  previousWindow = global.window;
  global.window = new EventTarget();
});

const dispatch = (type, payload, token = 'test-token', source = mounted[0] && mounted[0].iframe && mounted[0].iframe.contentWindow) => {
  const event = new MessageEvent('message', { data: { token, action: { type, payload } } });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
};

const unmount = instance => {
  instance.componentWillUnmount();
  mounted.splice(mounted.indexOf(instance), 1);
};

// Create the component without rendering it and give it a fake iframe window.
const mount = (props = {}) => {
  const instance = new Custom({ ...defaultProps, ...props });
  const postMessage = jest.fn();
  instance.iframe = { contentWindow: { postMessage } };
  instance.componentDidMount();
  mounted.push(instance);
  return { instance, postMessage };
};

// Same order React uses: componentWillReceiveProps sees the old props on this.props
const updateProps = (instance, changes) => {
  const nextProps = { ...instance.props, ...changes };
  instance.componentWillReceiveProps(nextProps);
  instance.props = nextProps;
};

const sent = postMessage => postMessage.mock.calls.map(([message]) => message);
const actions = postMessage => sent(postMessage).map(message => message.action);
const fullscreenValues = postMessage => actions(postMessage)
  .filter(action => action.type === 'widget:state')
  .map(action => action.payload.fullscreen);

afterEach(() => {
  mounted.splice(0).forEach(instance => instance.componentWillUnmount());
  controller.port = '/dev/ttyUSB0';
  controller.type = 'Grbl';
  global.window = previousWindow;
});

describe('widget notifications', () => {
  test('entering full screen sends a widget:state event without a port change', () => {
    const { instance, postMessage } = mount();

    updateProps(instance, { fullscreen: true });

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({
      token: 'test-token',
      version: '1.2.3',
      action: {
        type: 'widget:state',
        payload: { fullscreen: true, expanded: true }
      }
    }, '*');
  });

  test('sends one message per full screen change', () => {
    const { instance, postMessage } = mount();

    updateProps(instance, { fullscreen: true });
    updateProps(instance, { fullscreen: false });
    updateProps(instance, { fullscreen: true });

    expect(fullscreenValues(postMessage)).toEqual([true, false, true]);
  });

  test('reports expanded changes and combines simultaneous state updates', () => {
    const { instance, postMessage } = mount();
    updateProps(instance, { expanded: false });
    updateProps(instance, { expanded: true, fullscreen: true });
    expect(actions(postMessage)).toEqual([
      { type: 'widget:state', payload: { fullscreen: false, expanded: false } },
      { type: 'widget:state', payload: { fullscreen: true, expanded: true } }
    ]);
  });

  test('still notifies the iframe when the port changes', () => {
    const { instance, postMessage } = mount({ port: '' });
    controller.port = '/dev/ttyACM0';

    updateProps(instance, { port: '/dev/ttyACM0' });

    expect(sent(postMessage)).toHaveLength(1);
    expect(sent(postMessage)[0].action).toEqual({
      type: 'change',
      payload: { port: '/dev/ttyACM0', controller: 'Grbl' }
    });
  });

  test('sends separate events when the port and full screen change together', () => {
    const { instance, postMessage } = mount({ port: '' });

    updateProps(instance, { port: '/dev/ttyUSB0', fullscreen: true });

    expect(actions(postMessage)).toEqual(expect.arrayContaining([
      { type: 'change', payload: { port: '/dev/ttyUSB0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen: true, expanded: true } }
    ]));
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  test('sends nothing when no relevant prop changes', () => {
    const { instance, postMessage } = mount();

    updateProps(instance, { config: { other: true } });
    updateProps(instance, { fullscreen: false });

    expect(postMessage).not.toHaveBeenCalled();
  });

  test('sends nothing when full screen only changes between equivalent values', () => {
    const { instance, postMessage } = mount({ fullscreen: undefined });

    updateProps(instance, { fullscreen: false });

    expect(postMessage).not.toHaveBeenCalled();
  });

  test('sends full screen as a boolean', () => {
    const { instance, postMessage } = mount({ fullscreen: undefined });

    updateProps(instance, { fullscreen: 1 });

    expect(fullscreenValues(postMessage)).toEqual([true]);
  });

  test('does not send a full screen update when disabling removes the iframe', () => {
    const { instance, postMessage } = mount({ fullscreen: true });

    updateProps(instance, { disabled: true, fullscreen: false });

    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe('iframe messages', () => {
  test.each([false, true])('connect reports fullscreen=%s', fullscreen => {
    const { postMessage } = mount({ fullscreen });
    dispatch('connect');
    expect(actions(postMessage)).toEqual([
      { type: 'change', payload: { port: '/dev/ttyUSB0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen, expanded: true } }
    ]);
  });

  test('connect reports the current expanded state', () => {
    const { postMessage } = mount({ expanded: false });
    dispatch('connect');
    expect(actions(postMessage)).toEqual([
      { type: 'change', payload: { port: '/dev/ttyUSB0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen: false, expanded: false } }
    ]);
  });

  test('reconnect repeats independent snapshots', () => {
    const { postMessage } = mount({ fullscreen: true });
    dispatch('connect');
    dispatch('connect');
    expect(actions(postMessage)).toEqual([
      { type: 'change', payload: { port: '/dev/ttyUSB0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen: true, expanded: true } },
      { type: 'change', payload: { port: '/dev/ttyUSB0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen: true, expanded: true } }
    ]);
  });

  test('connect uses the state when the message is received', () => {
    const { instance, postMessage } = mount();
    updateProps(instance, { fullscreen: true });
    postMessage.mockClear();
    controller.port = '/dev/ttyACM0';
    dispatch('connect');
    updateProps(instance, { fullscreen: false });
    expect(actions(postMessage)).toEqual([
      { type: 'change', payload: { port: '/dev/ttyACM0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen: true, expanded: true } },
      { type: 'widget:state', payload: { fullscreen: false, expanded: true } }
    ]);
  });

  test('connect and resize affect only the sending widget', () => {
    const first = mount();
    const second = mount({ fullscreen: true });
    first.instance.iframe.style = {};
    second.instance.iframe.style = {};
    const firstWindow = first.instance.iframe.contentWindow;
    const secondWindow = second.instance.iframe.contentWindow;
    dispatch('connect', undefined, 'test-token', secondWindow);
    dispatch('resize', { scrollHeight: 200 }, 'test-token', secondWindow);
    expect(first.postMessage).not.toHaveBeenCalled();
    expect(first.instance.iframe.style.height).toBeUndefined();
    expect(fullscreenValues(second.postMessage)).toEqual([true]);
    expect(second.postMessage).toHaveBeenCalledTimes(2);
    expect(second.instance.iframe.style.height).toBe('200px');
    dispatch('connect', undefined, 'test-token', firstWindow);
    dispatch('resize', { scrollHeight: 250 }, 'test-token', firstWindow);
    expect(fullscreenValues(first.postMessage)).toEqual([false]);
    expect(first.postMessage).toHaveBeenCalledTimes(2);
    expect(first.instance.iframe.style.height).toBe('250px');
    expect(second.postMessage).toHaveBeenCalledTimes(2);
    expect(second.instance.iframe.style.height).toBe('200px');
  });

  test('forwards state changes only from the authenticated iframe', () => {
    const first = mount({ onWidgetAction: jest.fn() });
    const second = mount({ onWidgetAction: jest.fn() });
    const source = second.instance.iframe.contentWindow;
    dispatch('widget:setState', { expanded: false }, 'wrong-token', source);
    dispatch('widget:setState', { expanded: true }, 'test-token', {});
    expect(first.instance.props.onWidgetAction).not.toHaveBeenCalled();
    expect(second.instance.props.onWidgetAction).not.toHaveBeenCalled();
    dispatch('widget:setState', { expanded: false, fullscreen: false }, 'test-token', source);
    expect(first.instance.props.onWidgetAction).not.toHaveBeenCalled();
    expect(second.instance.props.onWidgetAction).toHaveBeenCalledWith(
      'widget:setState', { expanded: false, fullscreen: false }
    );
  });

  test('ignores messages from an unknown or absent source', () => {
    const { instance, postMessage } = mount();
    instance.iframe.style = {};
    dispatch('connect', undefined, 'test-token', {});
    dispatch('resize', { scrollHeight: 200 }, 'test-token', null);
    expect(postMessage).not.toHaveBeenCalled();
    expect(instance.iframe.style.height).toBeUndefined();
  });

  test.each([undefined, null, {}, { scrollHeight: 0 }, { scrollHeight: 'invalid' }])(
    'uses the readable iframe document height for resize payload %p',
    payload => {
      const { instance } = mount();
      instance.iframe.style = {};
      instance.iframe.contentDocument = { body: { scrollHeight: 315 } };
      dispatch('resize', payload);
      expect(instance.iframe.style.height).toBe('315px');
    }
  );

  test('retains the existing height when a cross-origin document cannot be read', () => {
    const { instance } = mount();
    instance.iframe.style = { height: '120px' };
    Object.defineProperty(instance.iframe, 'contentDocument', {
      get: () => {
        throw new Error('Cross-origin document');
      }
    });
    dispatch('resize', {});
    expect(instance.iframe.style.height).toBe('120px');
  });

  test('continues delivering resize when another widget has no iframe', () => {
    const first = mount();
    const second = mount();
    first.instance.iframe = null;
    second.instance.iframe.style = {};
    dispatch('resize', { scrollHeight: 200 }, 'test-token', second.instance.iframe.contentWindow);
    expect(second.instance.iframe.style.height).toBe('200px');
  });

  test('resizes when the iframe document observer reports a change', () => {
    const ResizeObserver = require('app/lib/ResizeObserver');
    const findDOMNode = jest.spyOn(require('react-dom'), 'findDOMNode');
    const { instance } = mount();
    const body = { scrollHeight: 375 };
    const iframe = {
      style: {},
      contentDocument: { body },
      addEventListener: jest.fn()
    };
    const observer = { observe: jest.fn(), disconnect: jest.fn() };
    let onResize;
    ResizeObserver.mockImplementation(callback => {
      onResize = callback;
      return observer;
    });
    findDOMNode.mockReturnValue(iframe);
    try {
      const ref = instance.render().ref;
      ref({});
      iframe.addEventListener.mock.calls.find(([type]) => type === 'load')[1]();
      expect(observer.observe).toHaveBeenCalledWith(body);
      onResize();
      expect(iframe.style.height).toBe('375px');
      ref(null);
      expect(observer.disconnect).toHaveBeenCalledTimes(1);
    } finally {
      findDOMNode.mockRestore();
      ResizeObserver.mockReset();
    }
  });

  test('ignores invalid tokens and unknown types', () => {
    const { instance, postMessage } = mount();
    instance.iframe.style = {};
    dispatch('connect', undefined, 'wrong-token');
    dispatch('resize', { scrollHeight: 200 }, 'wrong-token');
    dispatch('unknown', { scrollHeight: 200 });
    expect(postMessage).not.toHaveBeenCalled();
    expect(instance.iframe.style.height).toBeUndefined();
    expect(require('app/lib/log').warn).toHaveBeenCalledWith('Received a message with an unauthorized token.');
  });

  test('does not handle messages after the sending widget unmounts', () => {
    const first = mount();
    const second = mount();
    const source = first.instance.iframe.contentWindow;
    unmount(first.instance);
    dispatch('connect', undefined, 'test-token', source);
    expect(first.postMessage).not.toHaveBeenCalled();
    expect(second.postMessage).not.toHaveBeenCalled();
  });

  test('does not retain messages while no widget is mounted', () => {
    const first = mount();
    unmount(first.instance);
    dispatch('connect');
    const second = mount();
    expect(first.postMessage).not.toHaveBeenCalled();
    expect(second.postMessage).not.toHaveBeenCalled();
    dispatch('connect', undefined, 'test-token', second.instance.iframe.contentWindow);
    expect(actions(second.postMessage)).toEqual([
      { type: 'change', payload: { port: '/dev/ttyUSB0', controller: 'Grbl' } },
      { type: 'widget:state', payload: { fullscreen: false, expanded: true } }
    ]);
  });
});

describe('iframe sandbox', () => {
  test('allows popups to escape the sandbox while preserving existing permissions', () => {
    const instance = new Custom(defaultProps);
    const markup = renderToStaticMarkup(instance.render());

    const sandbox = [
      'allow-forms',
      'allow-modals',
      'allow-popups',
      'allow-popups-to-escape-sandbox',
      'allow-same-origin',
      'allow-scripts'
    ].join(' ');

    expect(markup).toContain(`sandbox="${sandbox}"`);
  });
});

describe('disabled widget', () => {
  // Find the first element in a render() tree that matches a test
  const findElement = (element, match) => {
    if (!element || typeof element !== 'object') {
      return null;
    }
    if (Array.isArray(element)) {
      for (const child of element) {
        const found = findElement(child, match);
        if (found) {
          return found;
        }
      }
      return null;
    }
    if (match(element)) {
      return element;
    }
    return findElement(element.props && element.props.children, match);
  };
  const isButton = element => element.type === 'button';

  test('shows an Enable widget button', () => {
    const instance = new Custom({ ...defaultProps, disabled: true });

    const markup = renderToStaticMarkup(instance.render());

    expect(markup).toContain('Enable widget');
    expect(markup).not.toContain('<iframe');
  });

  test('the button uses the link style', () => {
    const instance = new Custom({ ...defaultProps, disabled: true });

    const button = findElement(instance.render(), isButton);

    expect(button.props.type).toBe('button');
    expect(button.props.className.split(' ')).toEqual(expect.arrayContaining(['btn', 'btn-link', 'btn-sm', 'enable-link']));
  });

  test('the button asks the widget to enable itself', () => {
    const onChange = jest.fn();
    const instance = new Custom({ ...defaultProps, disabled: true, onChange });

    findElement(instance.render(), isButton).props.onClick();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('disabled', false);
  });

  test('a widget without a URL shows only the URL message, with no button', () => {
    const instance = new Custom({ ...defaultProps, disabled: true, url: '' });

    const markup = renderToStaticMarkup(instance.render());

    expect(markup).toContain('URL not configured');
    expect(markup).not.toContain('Enable widget');
  });

  test('an enabled widget shows the iframe and no button', () => {
    const instance = new Custom(defaultProps);

    const markup = renderToStaticMarkup(instance.render());

    expect(markup).toContain('<iframe');
    expect(markup).not.toContain('Enable widget');
  });
});
