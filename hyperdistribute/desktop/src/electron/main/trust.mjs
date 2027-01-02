// desktop/src/electron/main/trust.mjs
//
// Decides which senders may use the IPC bridge.
//
// A renderer that was hijacked - a remote page that was loaded into the
// window, a frame with a foreign origin - must not be able to start or stop
// channels, read files or delete content. Every call over the bridge is
// therefore checked: it has to come from the window of the application and
// from a page that belongs to the application.
//
// The file has the extension ".mjs" so that Node can load it directly - the
// unit tests run against this file and not against a copy of it.

import { join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';

// The origin of the dev server of the renderer.
//
// The dev build loads the renderer from the local Vite server. Only that
// exact origin is trusted: a page of any other local process - another port,
// another path, a file:// page - must not get access to the IPC bridge.
// A trusted sender may create and delete channels and delete files, so the
// check is done on the whole origin and not only on the host name.
export const DEV_APP_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

// The URLs the application itself uses.
//
// In the development build the renderer comes from the local dev server, in
// the packaged build from the dist folder of the app.
export function isAppUrl(url, options) {
  const { isDev, appPath, devOrigins } = options || {};
  if (typeof url !== 'string' || !url) return false;

  if (isDev) {
    const allowed = Array.isArray(devOrigins) && devOrigins.length > 0
      ? devOrigins
      : DEV_APP_ORIGINS;
    try {
      const parsed = new URL(url);
      return allowed.includes(parsed.origin);
    } catch (_) {
      return false;
    }
  }

  try {
    const distDir = resolve(join(appPath, 'dist'));
    const target = resolve(fileURLToPath(url));
    return target === distDir || target.startsWith(distDir + sep);
  } catch (_) {
    return false;
  }
}

// Only the window of the application itself may talk to the main process.
export function isTrustedSender(event, options) {
  const { mainWindow } = options || {};
  if (!mainWindow) return false;
  if (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed()) return false;
  const contents = mainWindow.webContents;
  if (!event || event.sender !== contents) return false;
  const frame = event.senderFrame;
  if (!frame) return false;
  // Only the main frame of the window may talk to the main process. A frame
  // that was added to the page must not get access to the bridge, not even
  // when it shows a page of the application itself.
  if (contents.mainFrame && frame !== contents.mainFrame) return false;
  return isAppUrl(frame.url, options);
}
