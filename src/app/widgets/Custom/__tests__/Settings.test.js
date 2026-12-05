/* eslint-env jest */
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/components/Modal', () => {
  const Modal = () => null;
  ['Header', 'Title', 'Body', 'Footer'].forEach(name => {
    Modal[name] = `Modal.${name}`;
  });
  return Modal;
});

const Settings = require('../Settings').default;

/**
 * @brief Creates an in-memory stand-in for the widget config.
 * @param values - the saved settings to start with
 * @return an object with get() and set() like WidgetConfig, and the values it holds
 */
const createConfig = (values = {}) => ({
  values,
  get(key, defaultValue) {
    return key in this.values ? this.values[key] : defaultValue;
  },
  set(key, value) {
    this.values[key] = value;
  }
});

/**
 * @brief Finds the first element in a rendered tree that matches a test.
 * @param element - the element (or array of elements) returned by render()
 * @param match - a function that returns true for the element to find
 * @return the matching element, or null if there is none
 */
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

const isCheckbox = element => element.type === 'input' && element.props.type === 'checkbox';

describe('link enable with expand setting', () => {
  test('the checkbox is unchecked when the setting has never been saved', () => {
    const settings = new Settings({ config: createConfig() });

    const checkbox = findElement(settings.render(), isCheckbox);

    expect(checkbox.props.defaultChecked).toBe(false);
  });

  test('the checkbox shows the saved setting', () => {
    const settings = new Settings({ config: createConfig({ linkEnableWithExpand: true }) });

    const checkbox = findElement(settings.render(), isCheckbox);

    expect(checkbox.props.defaultChecked).toBe(true);
  });

  test('saving stores the checkbox state with the title and URL', () => {
    const config = createConfig({ title: 'Old', url: '/old/' });
    const settings = new Settings({ config });
    settings.fields = {
      title: { value: 'Handwheel' },
      url: { value: '/handwheel/' },
      linkEnableWithExpand: { checked: true }
    };

    settings.save();

    expect(config.values).toEqual({
      title: 'Handwheel',
      url: '/handwheel/',
      linkEnableWithExpand: true
    });
  });

  test('saving an unchecked box turns the setting off', () => {
    const config = createConfig({ linkEnableWithExpand: true });
    const settings = new Settings({ config });
    settings.fields = {
      title: { value: '' },
      url: { value: '/widget/' },
      linkEnableWithExpand: { checked: false }
    };

    settings.save();

    expect(config.values.linkEnableWithExpand).toBe(false);
  });
});
