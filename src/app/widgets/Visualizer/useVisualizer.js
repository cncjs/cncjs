import _throttle from 'lodash/throttle';
import pubsub from 'pubsub-js';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import config from '@app/store/config';
import { WidgetConfigContext } from '@app/widgets/shared/context';
import { createVisualizerEngine } from './VisualizerEngine';

const readMachineProfile = () => config.get('workspace.machineProfile');

/**
 * @param {{
 *   onError?: (error: Error) => void,
 *   viewState?: object,
 * }} options
 * @returns {{
 *   camera: object,
 *   gcode: object,
 *   probe: object,
 *   containerRef: (node: HTMLElement | null) => void,
 *   isReady: boolean,
 *   resize: () => void,
 * }}
 */
function useVisualizer({ onError, viewState = {} } = {}) {
  const widgetId = useContext(WidgetConfigContext);
  const readHeightmapOpacity = useCallback(() => config.get(['widgets', widgetId, 'probe', 'heightmapOpacity'], 50), [widgetId]);
  const [container, setContainer] = useState(null);
  const [isReady, setIsReady] = useState(false);
  const [heightmapVisible, setHeightmapVisible] = useState(false);
  const engineRef = useRef(null);
  const onErrorRef = useRef(onError);
  const viewStateRef = useRef(viewState);

  onErrorRef.current = onError;
  viewStateRef.current = viewState;

  const containerRef = useCallback(node => {
    setContainer(node);
  }, []);

  const callEngine = useCallback((method, ...args) => {
    const engine = engineRef.current;
    if (!engine || typeof engine[method] !== 'function') {
      return undefined;
    }
    return engine[method](...args);
  }, []);

  const resize = useCallback(() => callEngine('resize'), [callEngine]);
  const probeActions = useMemo(() => ({
    show: data => callEngine('showProbe', data),
    update: data => callEngine('updateProbe', data),
    hide: () => callEngine('hideProbe'),
  }), [callEngine]);
  const probe = useMemo(() => ({ heightmapVisible, ...probeActions }), [heightmapVisible, probeActions]);
  const gcode = useMemo(() => ({
    load: document => callEngine('load', document),
    unload: () => callEngine('unload'),
  }), [callEngine]);
  const camera = useMemo(() => ({
    lookAtCenter: () => callEngine('lookAtCenter'),
    panDown: () => callEngine('panDown'),
    panLeft: () => callEngine('panLeft'),
    panRight: () => callEngine('panRight'),
    panUp: () => callEngine('panUp'),
    zoomFit: () => callEngine('zoomFit'),
    zoomIn: delta => callEngine('zoomIn', delta),
    zoomOut: delta => callEngine('zoomOut', delta),
  }), [callEngine]);

  useEffect(() => {
    if (!container) {
      return undefined;
    }

    let engine;
    try {
      engine = createVisualizerEngine({
        container,
        onHeightmapVisibilityChange: setHeightmapVisible,
        onError: error => {
          if (typeof onErrorRef.current === 'function') {
            onErrorRef.current(error);
          }
        },
        viewState: {
          ...viewStateRef.current,
          heightmapOpacity: readHeightmapOpacity(),
          machineProfile: readMachineProfile(),
        },
      });
    } catch (error) {
      if (typeof onErrorRef.current === 'function') {
        onErrorRef.current(error);
      }
      return undefined;
    }

    engineRef.current = engine;
    setIsReady(true);

    return () => {
      if (engineRef.current === engine) {
        engineRef.current = null;
        setIsReady(false);
        setHeightmapVisible(false);
      }
      if (engine && typeof engine.dispose === 'function') {
        engine.dispose();
      }
    };
  }, [container, readHeightmapOpacity]);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.update({
        ...viewState,
        machineProfile: readMachineProfile(),
      });
    }
  }, [viewState]);

  useEffect(() => {
    const onConfigChange = () => {
      if (engineRef.current) {
        engineRef.current.update({
          heightmapOpacity: readHeightmapOpacity(),
          machineProfile: readMachineProfile(),
        });
      }
    };
    const resizeOnWindowChange = _throttle(() => {
      if (engineRef.current) {
        engineRef.current.resize();
      }
    }, 32);

    const subscriptions = [
      pubsub.subscribe('resize', resize),
      pubsub.subscribe('autolevel:showProbeVisualization', (_message, data) => probeActions.show(data)),
      pubsub.subscribe('autolevel:hideProbeVisualization', probeActions.hide),
      pubsub.subscribe('autolevel:updateProbeVisualization', (_message, data) => probeActions.update(data)),
    ];

    config.on('change', onConfigChange);
    window.addEventListener('resize', resizeOnWindowChange);

    return () => {
      config.removeListener('change', onConfigChange);
      subscriptions.forEach(token => pubsub.unsubscribe(token));
      window.removeEventListener('resize', resizeOnWindowChange);
      resizeOnWindowChange.cancel();
    };
  }, [probeActions, readHeightmapOpacity, resize]);

  return { containerRef, isReady, resize, camera, gcode, probe };
}

export default useVisualizer;
