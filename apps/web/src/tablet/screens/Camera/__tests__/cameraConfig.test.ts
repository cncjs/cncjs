import {
  CAMERA_KEY, ZOOM_STEPS, classifyCameraError, isQuarterTurn, isVideoUrl, loadStoredCamera, localCameraSupport,
  mapMetaAddressToHostname, mediaTransform, nextRotation, parseStoredCamera, readDesktopCamera, resolveCamera,
  saveStoredCamera, stepZoom,
} from '../cameraConfig';

const getter = (data: Record<string, unknown>) => (key: string, fallback?: unknown) => (key in data ? data[key] : fallback);
const memory = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
};

describe('readDesktopCamera', () => {
  it('uses the widget defaults when nothing is stored (webcam off, local camera)', () => {
    expect(readDesktopCamera(getter({}))).toEqual({
      enabled: false, mediaSource: 'local', deviceId: '', url: '', rotation: 0, flipHorizontally: false, flipVertically: false, crosshair: false,
    });
  });

  it('reads the widget keys incl. geometry.*', () => {
    const d = readDesktopCamera(getter({
      disabled: false, mediaSource: 'stream', url: ' http://pi:8080/?action=stream ', 'geometry.rotation': 5, 'geometry.flipHorizontally': true, crosshair: true,
    }));
    expect(d).toMatchObject({ enabled: true, mediaSource: 'stream', url: 'http://pi:8080/?action=stream', rotation: 1, flipHorizontally: true, crosshair: true });
  });

  it('ignores garbage', () => {
    const d = readDesktopCamera(getter({ mediaSource: 'rtsp', url: 5, 'geometry.rotation': 'x' }));
    expect(d.mediaSource).toBe('local');
    expect(d.url).toBe('');
    expect(d.rotation).toBe(0);
  });
});

describe('resolveCamera', () => {
  const stream = readDesktopCamera(getter({ mediaSource: 'stream', url: 'http://pi/s', 'geometry.rotation': 1 }));
  const off = readDesktopCamera(getter({}));

  it('follows the desktop when the tablet stores nothing', () => {
    expect(resolveCamera(stream, {})).toMatchObject({ origin: 'desktop', configured: true, rotation: 1, source: { mediaSource: 'stream', url: 'http://pi/s' } });
  });

  it('a stream URL counts even when the desktop widget is switched off; the local camera does not', () => {
    expect(resolveCamera(off, {}).configured).toBe(false);
    expect(resolveCamera(readDesktopCamera(getter({ mediaSource: 'stream' })), {}).configured).toBe(false);
    expect(resolveCamera(readDesktopCamera(getter({ mediaSource: 'local', disabled: false })), {}).configured).toBe(true);
  });

  it('the tablet override replaces the source, view fields override one by one', () => {
    const r = resolveCamera(stream, {
      source: { origin: 'tablet', mediaSource: 'local', deviceId: 'abc', url: '' }, rotation: 3, crosshair: true,
    });
    expect(r).toMatchObject({
      origin: 'tablet', configured: true, rotation: 3, crosshair: true, flipHorizontally: false, source: { mediaSource: 'local', deviceId: 'abc' },
    });
  });
});

describe('stored camera', () => {
  it('round-trips and drops invalid parts', () => {
    const storage = memory();
    saveStoredCamera(storage, { rotation: 2, flipVertically: true, source: { origin: 'tablet', mediaSource: 'stream', deviceId: '', url: 'http://x/' } });
    expect(loadStoredCamera(storage)).toEqual({ rotation: 2, flipVertically: true, source: { origin: 'tablet', mediaSource: 'stream', deviceId: '', url: 'http://x/' } });
    expect(parseStoredCamera('{"rotation":"x","crosshair":"yes","source":{"origin":"desktop"}}')).toEqual({ rotation: 0 });
    expect(parseStoredCamera('not json')).toEqual({});
    expect(parseStoredCamera(null)).toEqual({});
  });

  it('removes the key when nothing is left (follow the desktop again)', () => {
    const storage = memory();
    saveStoredCamera(storage, { crosshair: true });
    expect(storage.map.has(CAMERA_KEY)).toBe(true);
    saveStoredCamera(storage, {});
    expect(storage.map.has(CAMERA_KEY)).toBe(false);
  });

  it('works without storage', () => {
    expect(loadStoredCamera(null)).toEqual({});
    expect(() => saveStoredCamera(null, { crosshair: true })).not.toThrow();
  });
});

describe('urls', () => {
  it('maps the 0.0.0.0 meta address to the page host', () => {
    expect(mapMetaAddressToHostname('http://0.0.0.0:8080/?action=stream', 'pi.local')).toBe('http://pi.local:8080/?action=stream');
    expect(mapMetaAddressToHostname('//0.0.0.0/x', 'pi')).toBe('//pi/x');
    expect(mapMetaAddressToHostname(' http://cam/x ', 'pi')).toBe('http://cam/x');
  });

  it('detects mp4 videos', () => {
    expect(isVideoUrl('http://a/b.mp4')).toBe(true);
    expect(isVideoUrl('http://a/b.MP4?x=1')).toBe(true);
    expect(isVideoUrl('http://a/?action=stream')).toBe(false);
  });
});

describe('localCameraSupport', () => {
  it('distinguishes plain http from missing support', () => {
    expect(localCameraSupport({ isSecureContext: true, hasGetUserMedia: true })).toBe('ok');
    expect(localCameraSupport({ isSecureContext: false, hasGetUserMedia: false })).toBe('insecure');
    expect(localCameraSupport({ isSecureContext: true, hasGetUserMedia: false })).toBe('unsupported');
  });
});

describe('view transform', () => {
  const view = { rotation: 0, flipHorizontally: false, flipVertically: false, crosshair: false };

  it('rotates in quarter turns and reverses for a mirrored image', () => {
    expect(nextRotation(view, 'right')).toBe(1);
    expect(nextRotation(view, 'left')).toBe(3);
    expect(nextRotation({ ...view, rotation: 3 }, 'right')).toBe(0);
    expect(nextRotation({ ...view, flipHorizontally: true }, 'right')).toBe(3);
    expect(nextRotation({ ...view, flipHorizontally: true, flipVertically: true }, 'right')).toBe(1);
  });

  it('builds the transform and knows quarter turns', () => {
    expect(mediaTransform({ ...view, rotation: 1, flipHorizontally: true })).toBe('translate(-50%, -50%) rotateX(0deg) rotateY(180deg) rotate(90deg)');
    expect(isQuarterTurn(1)).toBe(true);
    expect(isQuarterTurn(2)).toBe(false);
  });

  it('steps the zoom inside its limits', () => {
    expect(stepZoom(1, -1)).toBe(1);
    expect(stepZoom(1, 1)).toBe(ZOOM_STEPS[1]);
    expect(stepZoom(4, 1)).toBe(4);
    expect(stepZoom(2, -1)).toBe(1.5);
  });
});

describe('classifyCameraError', () => {
  it('maps DOMException names', () => {
    expect(classifyCameraError({ name: 'NotAllowedError' })).toBe('denied');
    expect(classifyCameraError({ name: 'NotFoundError' })).toBe('notFound');
    expect(classifyCameraError({ name: 'NotReadableError' })).toBe('busy');
    expect(classifyCameraError(new Error('x'))).toBe('other');
    expect(classifyCameraError(null)).toBe('other');
  });
});
