/* eslint jsx-a11y/media-has-caption: 0 */
import React from 'react';
import i18n from 'app/lib/i18n';
import WidgetConfig from 'app/widgets/WidgetConfig';
import classNames from '../../lib/cx';
import { getBrowserStorage } from '../../lib/storage';
import { Icon, InlineMessage, TouchButton } from '../../ui';
import type { ScreenProps } from '../types';
import CameraSettingsSheet from './CameraSettingsSheet';
import Glyph, { type GlyphName } from './glyphs';
import {
  type CameraErrorKind, type CameraSource, type DesktopCamera, type StoredCamera,
  DESKTOP_WIDGET_ID, classifyCameraError, isQuarterTurn, isVideoUrl, loadStoredCamera, localCameraSupport,
  mapMetaAddressToHostname, mediaTransform, nextRotation, readDesktopCamera, resolveCamera, saveStoredCamera,
  stepZoom,
} from './cameraConfig';
import styles from './index.styl';

const readDesktop = (): DesktopCamera => {
  const config = new WidgetConfig(DESKTOP_WIDGET_ID);
  return readDesktopCamera((key, fallback) => config.get(key, fallback));
};

export const hasLocalCameraApi = (): boolean => (
  typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function'
);

export const currentSupport = () => localCameraSupport({
  isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : undefined,
  hasGetUserMedia: hasLocalCameraApi(),
});

type Status = 'loading' | 'live' | 'error';
type FullscreenMode = 'none' | 'native' | 'fallback';

const errorText = (kind: CameraErrorKind): string => {
  switch (kind) {
  case 'denied': return i18n._('Camera access was denied. Allow it in the browser\'s site settings.');
  case 'notFound': return i18n._('No camera found.');
  case 'busy': return i18n._('The camera is in use by another app.');
  default: return i18n._('Could not open the camera.');
  }
};

interface MediaProps {
  source: CameraSource;
  /** Changes on every retry: remounts the element so the stream is requested again. */
  attempt: number;
  transform: string;
  width: number;
  height: number;
  onStatus: (status: Status, kind?: CameraErrorKind) => void;
}

/** The picture itself: an MJPEG/snapshot `<img>`, an `.mp4` `<video>` or the local camera as a `<video>` with a MediaStream. */
const CameraMedia = ({ source, attempt, transform, width, height, onStatus }: MediaProps) => {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const isLocal = source.mediaSource === 'local';
  const style: React.CSSProperties = { width, height, transform };

  React.useEffect(() => {
    if (!isLocal) {
      onStatus('loading');
      return undefined;
    }
    onStatus('loading');
    let cancelled = false;
    let stream: MediaStream | null = null;
    const constraints: MediaStreamConstraints = {
      audio: false,
      video: source.deviceId ? { deviceId: { exact: source.deviceId } } : true,
    };
    navigator.mediaDevices.getUserMedia(constraints)
      .catch((err) => {
        // A saved device that is gone: fall back to the default camera like the desktop widget.
        if (source.deviceId && classifyCameraError(err) === 'notFound') {
          return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }
        throw err;
      })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
        }
        onStatus('live');
      })
      .catch((err) => {
        if (!cancelled) {
          onStatus('error', classifyCameraError(err));
        }
      });
    return () => {
      cancelled = true;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
    // onStatus is stable (useCallback in the parent).
  }, [isLocal, source.deviceId, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLocal) {
    return (
      <video
        ref={videoRef} className={styles.media} style={style} autoPlay muted playsInline
        data-testid="tablet-camera-media"
      />
    );
  }
  const url = mapMetaAddressToHostname(source.url, window.location.hostname);
  if (isVideoUrl(url)) {
    return (
      <video
        key={attempt} className={styles.media} style={style} src={url} autoPlay muted playsInline loop
        data-testid="tablet-camera-media"
        onPlaying={() => onStatus('live')}
        onError={() => onStatus('error', 'other')}
      />
    );
  }
  return (
    <img
      key={attempt} className={styles.media} style={style} src={url} alt={i18n._('Camera')}
      data-testid="tablet-camera-media"
      onLoad={() => onStatus('live')}
      onError={() => onStatus('error', 'other')}
    />
  );
};

interface ToolProps {
  glyph?: GlyphName;
  label: string;
  testId: string;
  pressed?: boolean;
  disabled?: boolean;
  children?: React.ReactNode;
  onClick: () => void;
}

const Tool = ({ glyph, label, testId, pressed, disabled, children, onClick }: ToolProps) => (
  <button
    type="button"
    className={classNames(styles.tool, { [styles.on]: pressed })}
    aria-label={label}
    aria-pressed={pressed}
    aria-disabled={disabled || undefined}
    data-testid={testId}
    onClick={() => { if (!disabled) { onClick(); } }}
  >
    {glyph ? <Glyph name={glyph} /> : children}
  </button>
);

const CameraScreen = ({ isActive }: ScreenProps) => {
  const storage = React.useMemo(() => getBrowserStorage(), []);
  const [desktop, setDesktop] = React.useState<DesktopCamera>(readDesktop);
  const [stored, setStored] = React.useState<StoredCamera>(() => loadStoredCamera(storage));
  const [status, setStatus] = React.useState<Status>('loading');
  const [errorKind, setErrorKind] = React.useState<CameraErrorKind>('other');
  const [attempt, setAttempt] = React.useState(0);
  const [zoom, setZoom] = React.useState(1);
  const [pan, setPan] = React.useState({ x: 0, y: 0 });
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [fullscreen, setFullscreen] = React.useState<FullscreenMode>('none');
  const [box, setBox] = React.useState({ width: 0, height: 0 });
  const rootRef = React.useRef<HTMLDivElement>(null);
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ id: number; x: number; y: number; panX: number; panY: number } | null>(null);

  // The desktop config can change while the tablet screen stays mounted: re-read it whenever the tab is shown.
  React.useEffect(() => {
    if (isActive) {
      setDesktop(readDesktop());
    }
  }, [isActive]);

  const camera = resolveCamera(desktop, stored);
  const support = currentSupport();
  const needsLocal = camera.configured && camera.source.mediaSource === 'local';
  const localBlocked = needsLocal && support !== 'ok';
  const showMedia = isActive && camera.configured && !localBlocked;

  // Measure the viewport: a quarter-turned picture is laid out with swapped sides so it still "contains" in the box.
  React.useEffect(() => {
    const el = viewportRef.current;
    if (!el) {
      return undefined;
    }
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [camera.configured, localBlocked]);

  React.useEffect(() => {
    const onChange = () => {
      setFullscreen((mode) => (mode === 'native' && document.fullscreenElement !== rootRef.current ? 'none' : mode));
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement && document.fullscreenElement === rootRef.current) {
        document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  // Leaving the tab (e.g. the shell switches) must not leave the fallback overlay behind.
  React.useEffect(() => {
    if (!isActive && fullscreen !== 'none') {
      setFullscreen('none');
      if (document.fullscreenElement === rootRef.current) {
        document.exitFullscreen().catch(() => undefined);
      }
    }
  }, [isActive, fullscreen]);

  const handleStatus = React.useCallback((next: Status, kind: CameraErrorKind = 'other') => {
    setStatus(next);
    setErrorKind(kind);
  }, []);

  const updateStored = (patch: Partial<StoredCamera>) => {
    const next = { ...stored, ...patch };
    setStored(next);
    saveStoredCamera(storage, next);
  };

  const retry = () => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  };

  const changeZoom = (direction: 1 | -1) => {
    const next = stepZoom(zoom, direction);
    setZoom(next);
    if (next === 1) {
      setPan({ x: 0, y: 0 });
    }
  };

  const clampPan = (x: number, y: number) => {
    const maxX = ((zoom - 1) * box.width) / 2;
    const maxY = ((zoom - 1) * box.height) / 2;
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= 1) {
      return;
    }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d && d.id === event.pointerId) {
      setPan(clampPan(d.panX + event.clientX - d.x, d.panY + event.clientY - d.y));
    }
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current && drag.current.id === event.pointerId) {
      drag.current = null;
    }
  };

  const toggleFullscreen = () => {
    if (fullscreen !== 'none') {
      setFullscreen('none');
      if (document.fullscreenElement === rootRef.current) {
        document.exitFullscreen().catch(() => undefined);
      }
      return;
    }
    const el = rootRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      setFullscreen('native');
      el.requestFullscreen().catch(() => setFullscreen('fallback'));
    } else {
      // No Fullscreen API (older WebViews): cover the shell chrome with a fixed overlay instead.
      setFullscreen('fallback');
    }
  };

  const saveSettings = (source: StoredCamera['source']) => {
    const next = { ...stored };
    if (source) {
      next.source = source;
    } else {
      delete next.source;
    }
    setStored(next);
    saveStoredCamera(storage, next);
    setSettingsOpen(false);
    setDesktop(readDesktop());
    retry();
  };

  const quarter = isQuarterTurn(camera.rotation);
  const mediaWidth = quarter ? box.height : box.width;
  const mediaHeight = quarter ? box.width : box.height;
  const isFull = fullscreen !== 'none';
  const hasPicture = showMedia && status !== 'error';

  const settingsButton = (
    <TouchButton
      icon="settings" data-testid="tablet-camera-settings"
      onClick={() => setSettingsOpen(true)}
    >
      {i18n._('Camera settings')}
    </TouchButton>
  );

  let message: React.ReactNode = null;
  if (!camera.configured) {
    message = (
      <InlineMessage
        tone="info" title={i18n._('No camera set up')} data-testid="tablet-camera-empty"
        actions={settingsButton}
      >
        {i18n._('Choose a camera source in the settings. A webcam set up in the desktop UI is used automatically.')}
      </InlineMessage>
    );
  } else if (localBlocked) {
    message = (
      <InlineMessage
        tone="warn" title={i18n._('The camera of this device is not available')} data-testid="tablet-camera-insecure"
        actions={settingsButton}
      >
        {support === 'insecure'
          ? i18n._('The browser only allows its camera on secure pages (https or localhost). This page is served over plain http, so use a stream URL instead, for example from the camera on the Raspberry Pi.')
          : i18n._('This browser cannot access a camera. Use a stream URL instead.')}
      </InlineMessage>
    );
  } else if (isActive && status === 'error') {
    message = (
      <InlineMessage
        tone="danger" title={i18n._('The camera picture could not be loaded')} data-testid="tablet-camera-error"
        actions={(
          <>
            <TouchButton icon="refresh" variant="primary" data-testid="tablet-camera-retry" onClick={retry}>{i18n._('Retry')}</TouchButton>
            {!isFull && settingsButton}
          </>
        )}
      >
        {camera.source.mediaSource === 'local'
          ? errorText(errorKind)
          : i18n._('Check the stream address and that the camera is running.')}
      </InlineMessage>
    );
  }

  const transform = mediaTransform(camera);

  return (
    <div
      ref={rootRef}
      className={classNames(styles.root, { [styles.fallback]: fullscreen === 'fallback' })}
      data-testid="tablet-camera"
      data-fullscreen={isFull ? 'true' : 'false'}
      data-status={showMedia ? status : 'none'}
    >
      <div
        ref={viewportRef}
        className={styles.viewport}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {showMedia && (
          <div
            className={classNames(styles.stage, { [styles.hidden]: status === 'error' })}
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            <CameraMedia
              source={camera.source} attempt={attempt} transform={transform}
              width={mediaWidth} height={mediaHeight} onStatus={handleStatus}
            />
          </div>
        )}
        {hasPicture && camera.crosshair && (
          <div className={styles.crosshair} data-testid="tablet-camera-crosshair" aria-hidden="true">
            <span className={styles.lineH} />
            <span className={styles.lineV} />
            <span className={styles.ringS} />
            <span className={styles.ringL} />
          </div>
        )}
        {showMedia && status === 'loading' && (
          <div className={styles.loading} role="status" data-testid="tablet-camera-loading">
            {i18n._('Connecting to the camera')}
          </div>
        )}
        {message && <div className={styles.message}>{message}</div>}
      </div>

      {isFull && (
        <button
          type="button" className={styles.exit} data-testid="tablet-camera-exit"
          onClick={toggleFullscreen}
        >
          <Icon name="close" size={22} />
          <span>{i18n._('Exit full screen')}</span>
        </button>
      )}

      {camera.configured && !localBlocked && (
        <div className={styles.toolbar} role="toolbar" aria-label={i18n._('Camera controls')} data-testid="tablet-camera-toolbar">
          <Tool
            glyph="rotate" label={i18n._('Rotate 90°')} testId="tablet-camera-rotate"
            onClick={() => updateStored({ rotation: nextRotation(camera, 'right') })}
          />
          <Tool
            glyph="flipH" label={i18n._('Flip horizontally')} testId="tablet-camera-flip-h" pressed={camera.flipHorizontally}
            onClick={() => updateStored({ flipHorizontally: !camera.flipHorizontally })}
          />
          <Tool
            glyph="flipV" label={i18n._('Flip vertically')} testId="tablet-camera-flip-v" pressed={camera.flipVertically}
            onClick={() => updateStored({ flipVertically: !camera.flipVertically })}
          />
          <Tool
            glyph="crosshair" label={i18n._('Crosshair')} testId="tablet-camera-crosshair-toggle" pressed={camera.crosshair}
            onClick={() => updateStored({ crosshair: !camera.crosshair })}
          />
          <Tool
            glyph="zoomOut" label={i18n._('Zoom out')} testId="tablet-camera-zoom-out" disabled={zoom <= 1}
            onClick={() => changeZoom(-1)}
          />
          <span className={styles.zoom} data-testid="tablet-camera-zoom" aria-live="polite">{`${zoom}x`}</span>
          <Tool
            glyph="zoomIn" label={i18n._('Zoom in')} testId="tablet-camera-zoom-in" disabled={zoom >= 4}
            onClick={() => changeZoom(1)}
          />
          <Tool label={i18n._('Refresh')} testId="tablet-camera-refresh" onClick={retry}>
            <Icon name="refresh" />
          </Tool>
          {!isFull && (
            <>
              <Tool
                glyph="expand" label={i18n._('Full screen')} testId="tablet-camera-fullscreen"
                onClick={toggleFullscreen}
              />
              <Tool
                label={i18n._('Camera settings')} testId="tablet-camera-settings-open"
                onClick={() => setSettingsOpen(true)}
              >
                <Icon name="settings" />
              </Tool>
            </>
          )}
        </div>
      )}

      <CameraSettingsSheet
        open={settingsOpen}
        desktop={desktop}
        tabletSource={stored.source}
        support={support}
        onClose={() => setSettingsOpen(false)}
        onSave={saveSettings}
      />
    </div>
  );
};

export default CameraScreen;
