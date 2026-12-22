// Adapter for the Electron shell (apps/desktop/src/preload.js).
// The preload script exposes `window.cncjsDesktop`; in a regular browser it does not exist.

export const getDesktopBridge = () => {
  const bridge = typeof window !== 'undefined' ? window.cncjsDesktop : undefined;
  if (bridge && typeof bridge.readUserConfig === 'function' && typeof bridge.writeUserConfig === 'function') {
    return bridge;
  }
  return null;
};

export const isDesktop = () => getDesktopBridge() !== null;
