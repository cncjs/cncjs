import _throttle from 'lodash/throttle';
import pubsub from 'pubsub-js';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import config from '@app/store/config';
import { WidgetConfigContext } from '@app/widgets/shared/context';
import { createVisualizerEngine } from './VisualizerEngine';

const readMachineProfile = () => config.get('workspace.machineProfile');

/**
 * Manage a Visualizer engine for a host element and its widget configuration.
 *
 * @param {object} [options]
 * @param {(error: Error) => void} [options.onError] Receives engine creation and asset-loading errors.
 * @param {object} [options.viewState={}] Current display state, including show, colorMode,
 *   visualizerColors, cameraPosition, cameraMode, projection, units, objects,
 *   machinePosition, workPosition, isAgitated and sent (the G-code frame index).
 *   The widget configuration supplies heightmap opacity as a percentage from 0 to 100.
 * @returns {object} Engine controls. Calls made before readiness or after disposal are no-ops
 *   and return undefined. Engine operation errors propagate to the caller.
 * @returns {(node: HTMLElement|null) => void} returns.containerRef Attach to the engine host.
 * @returns {boolean} returns.isReady True while an engine is attached to the host.
 * @returns {() => void} returns.resize Recalculate the canvas and camera for the host size.
 * @returns {object} returns.camera Camera controls.
 * @returns {() => void} returns.camera.lookAtCenter Reset controls and restore the selected camera view.
 * @returns {() => void} returns.camera.panDown Pan down by the configured pan speed.
 * @returns {() => void} returns.camera.panLeft Pan left by the configured pan speed.
 * @returns {() => void} returns.camera.panRight Pan right by the configured pan speed.
 * @returns {() => void} returns.camera.panUp Pan up by the configured pan speed.
 * @returns {() => void} returns.camera.zoomFit Fit the camera to the current viewport.
 * @returns {(delta?: number) => void} returns.camera.zoomIn Zoom in by a dimensionless delta
 *   (default 0.1), scaled by the controls' zoom speed.
 * @returns {(delta?: number) => void} returns.camera.zoomOut Zoom out by a dimensionless delta
 *   (default 0.1), scaled by the controls' zoom speed.
 * @returns {object} returns.gcode G-code rendering controls.
 * @returns {(document: {name: string, content: string}) => ({bbox: object}|undefined)}
 *   returns.gcode.load Render the supplied G-code and return its bounding box.
 * @returns {() => void} returns.gcode.unload Remove the rendered G-code.
 * @returns {object} returns.probe Probe overlay controls.
 * @returns {boolean} returns.probe.heightmapVisible True when the overlay is visible and has a surface.
 * @returns {(data?: {probeData?: Array<object>, config?: object}) => void} returns.probe.show
 *   Show the overlay with the supplied points and configuration. An explicit empty probeData array
 *   clears old points and the surface; omitting probeData leaves them unchanged.
 * @returns {(data?: {probeData?: Array<object>, config?: object}) => void} returns.probe.update
 *   Update the overlay without changing its visibility. Empty or omitted probeData leaves points unchanged.
 * @returns {() => void} returns.probe.hide Synchronously hide the overlay without clearing its data.
 *   On disconnect the widget calls hide before unloading G-code.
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
