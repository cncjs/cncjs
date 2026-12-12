import isElectron from 'is-electron';
import { ensureArray } from 'ensure-type';
import debounce from 'lodash/debounce';
import difference from 'lodash/difference';
import get from 'lodash/get';
import set from 'lodash/set';
import merge from 'lodash/merge';
import uniq from 'lodash/uniq';
import semver from 'semver';
import settings from '../config/settings';
import ImmutableStore from '../lib/immutable-store';
import log from '../lib/log';
import defaultState from './defaultState';

const cnc = {
  version: settings.version,
  state: {}
};

const store = new ImmutableStore(defaultState);

// Embedded browsers can report an Electron user agent without exposing Node.js.
// Use desktop IPC only when the renderer can require Electron; otherwise use localStorage.
const useElectronConfig = isElectron() && typeof window.require === 'function';

const getConfig = async () => {
  let content = '';

  if (useElectronConfig) {
    const electron = window.require('electron');
    content = await electron.ipcRenderer.invoke('read-user-config');
  } else {
    content = localStorage.getItem('cnc') || '{}';
  }

  return content;
};

const persist = async (data) => {
  const { version, state } = { ...data };

  data = {
    version: version || settings.version,
    state: {
      ...store.state,
      ...state
    }
  };

  try {
    const value = JSON.stringify(data, null, 2);

    if (useElectronConfig) {
      const electron = window.require('electron');
      await electron.ipcRenderer.invoke('write-user-config', value);
    } else {
      localStorage.setItem('cnc', value);
    }
  } catch (e) {
    log.error(e);
  }
};

const normalizeState = (state) => {
  //
  // Normalize workspace widgets
  //

  // Keep default widgets unchanged
  const defaultList = get(defaultState, 'workspace.container.default.widgets');
  set(state, 'workspace.container.default.widgets', defaultList);

  // Update primary widgets
  let primaryList = get(cnc.state, 'workspace.container.primary.widgets');
  if (primaryList) {
    set(state, 'workspace.container.primary.widgets', primaryList);
  } else {
    primaryList = get(state, 'workspace.container.primary.widgets');
  }

  // Update secondary widgets
  let secondaryList = get(cnc.state, 'workspace.container.secondary.widgets');
  if (secondaryList) {
    set(state, 'workspace.container.secondary.widgets', secondaryList);
  } else {
    secondaryList = get(state, 'workspace.container.secondary.widgets');
  }

  primaryList = uniq(ensureArray(primaryList)).filter(widgetId => typeof widgetId === 'string' && !widgetId.startsWith('axes:')); // Use the same order in primaryList
  primaryList = difference(primaryList, defaultList); // Exclude defaultList

  secondaryList = uniq(ensureArray(secondaryList)).filter(widgetId => typeof widgetId === 'string' && !widgetId.startsWith('axes:')); // Use the same order in secondaryList
  secondaryList = difference(secondaryList, primaryList); // Exclude primaryList
  secondaryList = difference(secondaryList, defaultList); // Exclude defaultList

  set(state, 'workspace.container.primary.widgets', primaryList);
  set(state, 'workspace.container.secondary.widgets', secondaryList);

  //
  // Remember configured axes (#416)
  //
  const configuredAxes = ensureArray(get(cnc.state, 'widgets.axes.axes'));
  const defaultAxes = ensureArray(get(defaultState, 'widgets.axes.axes'));
  if (configuredAxes.length > 0) {
    set(state, 'widgets.axes.axes', configuredAxes);
  } else {
    set(state, 'widgets.axes.axes', defaultAxes);
  }

  return state;
};

//
// Migration
//
const migrateStore = () => {
  if (!cnc.version) {
    return;
  }

  // 1.9.0
  // * Renamed "widgets.probe.tlo" to "widgets.probe.touchPlateHeight"
  // * Removed "widgets.webcam.scale"
  if (semver.lt(cnc.version, '1.9.0')) {
    // Probe widget
    const tlo = store.get('widgets.probe.tlo');
    if (tlo !== undefined) {
      store.set('widgets.probe.touchPlateHeight', Number(tlo));
      store.unset('widgets.probe.tlo');
    }

    // Webcam widget
    store.unset('widgets.webcam.scale');
  }

  // 1.9.13
  // Removed "widgets.axes.wzero"
  // Removed "widgets.axes.mzero"
  // Removed "widgets.axes.jog.customDistance"
  // Removed "widgets.axes.jog.selectedDistance"
  if (semver.lt(cnc.version, '1.9.13')) {
    // Axes widget
    store.unset('widgets.axes.wzero');
    store.unset('widgets.axes.mzero');
    store.unset('widgets.axes.jog.customDistance');
    store.unset('widgets.axes.jog.selectedDistance');
  }

  // 1.9.16
  // Removed "widgets.axes.wzero"
  // Removed "widgets.axes.mzero"
  // Removed "widgets.axes.jog.customDistance"
  // Removed "widgets.axes.jog.selectedDistance"
  if (semver.lt(cnc.version, '1.9.16')) {
    store.unset('widgets.axes.jog.step');
  }

  // 1.10.0
  // Changed the value of "widgets.webcam.mediaSource" from "mjpeg" to "stream"
  if (semver.lt(cnc.version, '1.10.0')) {
    const originalMediaSource = store.get('widgets.webcam.mediaSource');
    if (originalMediaSource === 'mjpeg') {
      store.set('widgets.webcam.mediaSource', 'stream');
    }
  }

  // 1.15.0: Update widget settings and remove obsolete Console color settings.
  if (semver.lt(cnc.version, '1.15.0')) {
    for (const [widgetId, config] of Object.entries(get(cnc.state, 'widgets', {}))) {
      if (widgetId === 'axes' || widgetId.startsWith('axes:')) {
        for (const key of ['machinePositionColor', 'workPositionColor']) {
          if (get(config, ['appearance', key]) === 'default') {
            store.set(['widgets', widgetId, 'appearance', key], null);
          }
        }
        const disabled = get(config, 'mdi.disabled');
        if (typeof disabled === 'boolean') {
          if (get(config, 'mdi.enabled') === undefined) {
            store.set(['widgets', widgetId, 'mdi', 'enabled'], !disabled);
          }
          store.unset(['widgets', widgetId, 'mdi', 'disabled']);
        }
      } else if (widgetId === 'console' || widgetId.startsWith('console:')) {
        const commandInput = get(config, 'commandInput');
        if (typeof commandInput === 'boolean') {
          store.set(['widgets', widgetId, 'commandInput', 'enabled'], commandInput);
        }
        for (const [oldKey, newKey] of [['terminalCols', 'cols'], ['terminalRows', 'rows']]) {
          if (get(config, oldKey) !== undefined && get(config, ['terminal', newKey]) === undefined) {
            store.set(['widgets', widgetId, 'terminal', newKey], get(config, oldKey));
          }
          store.unset(['widgets', widgetId, oldKey]);
        }
        const oldAppearance = get(config, 'appearance');
        const newAppearance = get(config, 'terminal.appearance');
        const fontSize = get(config, 'fontSize');
        const appearance = merge({}, fontSize === undefined ? {} : { fontSize }, oldAppearance, newAppearance);
        if (appearance.colorPreset !== undefined) {
          const custom = appearance.colorPreset === 'custom' ? appearance.custom : {};
          if (appearance.backgroundColor === undefined) {
            appearance.backgroundColor = get(custom, 'backgroundColor', null);
          }
          if (appearance.textColor === undefined) {
            appearance.textColor = get(custom, 'textColor', null);
          }
          delete appearance.colorPreset;
          delete appearance.custom;
          store.unset(['widgets', widgetId, 'terminal', 'appearance', 'colorPreset']);
          store.unset(['widgets', widgetId, 'terminal', 'appearance', 'custom']);
        }
        if (oldAppearance || newAppearance || fontSize !== undefined) {
          store.set(['widgets', widgetId, 'terminal', 'appearance'], appearance);
        }
        store.unset(['widgets', widgetId, 'appearance']);
        store.unset(['widgets', widgetId, 'fontSize']);
      }
    }

    store.unset('widgets.console.terminalBackground');
    store.unset('widgets.console.terminalTextColor');
    store.unset('widgets.console.terminalCursorColor');
  }
};

(async () => {
  // Debouncing enforces that a function not be called again until a certain amount of time (e.g. 100ms) has passed without it being called.
  store.on('change', debounce(async (state) => {
    await persist({ state: state });
  }, 100));

  try {
    const text = await getConfig();
    const data = JSON.parse(text);
    cnc.version = get(data, 'version', settings.version);
    cnc.state = get(data, 'state', {});
  } catch (e) {
    set(settings, 'error.corruptedWorkspaceSettings', true);
    log.error(e);
  }

  store.state = normalizeState(merge({}, defaultState, cnc.state || {}));

  try {
    migrateStore();
  } catch (err) {
    log.error(err);
  }
})();

store.getConfig = getConfig;
store.persist = persist;

export default store;
