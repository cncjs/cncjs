/**
 * Camera screen logic (pure, unit tested): the source configuration shared with the desktop Webcam widget,
 * the per-device override of this tablet, the view transform and the local-camera availability check.
 *
 * Desktop config lives in the shared store under `widgets["webcam"]` (mediaSource, deviceId, url, geometry.*,
 * crosshair). The tablet reads it as the default. Choosing "This tablet" in the settings sheet, or changing
 * rotation/flip/crosshair, is stored in localStorage (`cncjs.tablet.camera`) and never written to the desktop config.
 */
import {
  type KeyValueStorage, readItem, removeItem, writeItem,
} from '../../lib/storage';

export type MediaSource = 'local' | 'stream';
export type SourceOrigin = 'desktop' | 'tablet';

export const CAMERA_KEY = 'cncjs.tablet.camera';
export const DESKTOP_WIDGET_ID = 'webcam';
export const ZOOM_STEPS: readonly number[] = [1, 1.5, 2, 3, 4];

export interface CameraSource {
  mediaSource: MediaSource;
  deviceId: string;
  url: string;
}

export interface CameraView {
  /** Quarter turns clockwise, 0..3. */
  rotation: number;
  flipHorizontally: boolean;
  flipVertically: boolean;
  crosshair: boolean;
}

/** What the desktop widget has stored. `enabled` mirrors the widget's on/off switch. */
export interface DesktopCamera extends CameraSource, CameraView {
  enabled: boolean;
}

/** What this tablet has stored: every field is optional, absent means "follow the desktop". */
export interface TabletSource extends CameraSource {
  origin: 'tablet';
}

export interface StoredCamera extends Partial<CameraView> {
  source?: TabletSource;
}

export interface EffectiveCamera extends CameraView {
  origin: SourceOrigin;
  source: CameraSource;
  /** False when there is nothing to show yet: no URL for a stream, or a switched-off desktop webcam. */
  configured: boolean;
}

type ConfigGetter = (key: string, defaultValue?: unknown) => unknown;

const asString = (value: unknown): string => (typeof value === 'string' ? value : '');
const asBool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

export const normalizeRotation = (value: unknown): number => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? ((n % 4) + 4) % 4 : 0;
};

export const normalizeMediaSource = (value: unknown): MediaSource => (value === 'stream' ? 'stream' : 'local');

/** Reads the desktop widget config through a `WidgetConfig`-like getter. */
export const readDesktopCamera = (get: ConfigGetter): DesktopCamera => ({
  enabled: !asBool(get('disabled', true), true),
  mediaSource: normalizeMediaSource(get('mediaSource')),
  deviceId: asString(get('deviceId', '')),
  url: asString(get('url', '')).trim(),
  rotation: normalizeRotation(get('geometry.rotation', 0)),
  flipHorizontally: asBool(get('geometry.flipHorizontally', false), false),
  flipVertically: asBool(get('geometry.flipVertically', false), false),
  crosshair: asBool(get('crosshair', false), false),
});

export const parseStoredCamera = (raw: string | null): StoredCamera => {
  if (!raw) {
    return {};
  }
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') {
      return {};
    }
    const stored: StoredCamera = {};
    if (data.rotation !== undefined) {
      stored.rotation = normalizeRotation(data.rotation);
    }
    (['flipHorizontally', 'flipVertically', 'crosshair'] as const).forEach((key) => {
      if (typeof data[key] === 'boolean') {
        stored[key] = data[key];
      }
    });
    const s = data.source;
    if (s && typeof s === 'object' && s.origin === 'tablet') {
      stored.source = {
        origin: 'tablet',
        mediaSource: normalizeMediaSource(s.mediaSource),
        deviceId: asString(s.deviceId),
        url: asString(s.url).trim(),
      };
    }
    return stored;
  } catch {
    return {};
  }
};

export const loadStoredCamera = (storage: KeyValueStorage | null): StoredCamera => (
  parseStoredCamera(readItem(storage, CAMERA_KEY))
);

export const saveStoredCamera = (storage: KeyValueStorage | null, stored: StoredCamera): void => {
  if (Object.keys(stored).length === 0) {
    removeItem(storage, CAMERA_KEY);
    return;
  }
  writeItem(storage, CAMERA_KEY, JSON.stringify(stored));
};

/**
 * Desktop values are the default; the tablet's own values win. A switched-off desktop webcam only counts as
 * unconfigured for the local camera (a URL that is set is shown even if the widget is toggled off), because the
 * widget's default is "off, local camera" and must not trigger a permission prompt on a fresh tablet.
 */
export const resolveCamera = (desktop: DesktopCamera, stored: StoredCamera): EffectiveCamera => {
  const own = stored.source;
  const source: CameraSource = own
    ? { mediaSource: own.mediaSource, deviceId: own.deviceId, url: own.url }
    : { mediaSource: desktop.mediaSource, deviceId: desktop.deviceId, url: desktop.url };
  const configured = source.mediaSource === 'stream'
    ? source.url !== ''
    : (own ? true : desktop.enabled);
  return {
    origin: own ? 'tablet' : 'desktop',
    source,
    configured,
    rotation: stored.rotation ?? desktop.rotation,
    flipHorizontally: stored.flipHorizontally ?? desktop.flipHorizontally,
    flipVertically: stored.flipVertically ?? desktop.flipVertically,
    crosshair: stored.crosshair ?? desktop.crosshair,
  };
};

/** `http://0.0.0.0:8080/` style URLs from the Pi config: use the host the tablet reached the app on. */
export const mapMetaAddressToHostname = (url: string, hostname: string): string => (
  String(url).trim().replace(/((?:https?:)?\/\/)?(0\.0\.0\.0)/i, (match, scheme) => [scheme, hostname].join(''))
);

/** Same rule as the desktop widget: a ".mp4" URL is a video, everything else (MJPEG, snapshots) is an image. */
export const isVideoUrl = (url: string): boolean => /\.mp4(\?.*)?$/i.test(url.trim());

export type LocalCameraSupport = 'ok' | 'insecure' | 'unsupported';

/** getUserMedia only exists in secure contexts: plain http on the LAN (not localhost) has no `navigator.mediaDevices`. */
export const localCameraSupport = (env: {
  isSecureContext?: boolean;
  hasGetUserMedia: boolean;
}): LocalCameraSupport => {
  if (env.hasGetUserMedia) {
    return 'ok';
  }
  return env.isSecureContext === false ? 'insecure' : 'unsupported';
};

export const nextRotation = (view: CameraView, direction: 'left' | 'right'): number => {
  // A mirrored image turns the other way, like the desktop widget.
  const mirrored = view.flipHorizontally !== view.flipVertically;
  const step = (direction === 'right') !== mirrored ? 1 : -1;
  return normalizeRotation(view.rotation + step);
};

export const isQuarterTurn = (rotation: number): boolean => normalizeRotation(rotation) % 2 === 1;

/** CSS transform of the media element (applied around its center, same order as the desktop widget). */
export const mediaTransform = (view: CameraView): string => [
  'translate(-50%, -50%)',
  `rotateX(${view.flipVertically ? 180 : 0}deg)`,
  `rotateY(${view.flipHorizontally ? 180 : 0}deg)`,
  `rotate(${normalizeRotation(view.rotation) * 90}deg)`,
].join(' ');

export const stepZoom = (zoom: number, direction: 1 | -1): number => {
  const index = ZOOM_STEPS.findIndex((z) => z >= zoom);
  const current = index < 0 ? ZOOM_STEPS.length - 1 : index;
  return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, current + direction))];
};

export type CameraErrorKind = 'denied' | 'notFound' | 'busy' | 'other';

export const classifyCameraError = (err: unknown): CameraErrorKind => {
  const name = err && typeof err === 'object' ? (err as { name?: string }).name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'denied';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'notFound';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'busy';
  }
  return 'other';
};
