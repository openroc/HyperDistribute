// desktop/src/electron/main/electron.js
// Electron main process: the lifecycle of the application and the window.
//
// The IPC bridge itself lives in ipc-handlers.js, the checks of the payload
// in ipc-validation.js and the paths of the application in app-paths.js.
// This file is the glue: it starts the service, opens the window and closes
// everything again when the application goes away.

const { app, BrowserWindow } = require('electron');
import { isAppUrl, isTrustedSender } from './trust.js';
import { ensureHomeSkeleton, resolveAppIconPath, resolveChannelServicePath } from './app-paths.js';
import { setupIpcHandlers } from './ipc-handlers.js';
const { join } = require('path');

const isDev = !app.isPackaged;

// Windows groups the taskbar entry and the notification icon by the AppUserModelID.
// electron-builder already stamps the executable with com.hyperdistribute.app;
// setting it here as well makes the dev build use the same identity.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.hyperdistribute.app');
}

ensureHomeSkeleton();

// The URLs the application itself uses.
//
// A renderer that was hijacked - a remote page that was loaded into the
// window, a frame with a foreign origin - must not be able to use the IPC
// bridge. The rules live in trust.js (they are covered by the unit tests).
function isTrustedAppUrl(url) {
  return isAppUrl(url, { isDev, appPath: app.getAppPath() });
}

// Only the window of the application itself may talk to the main process.
function isTrustedIpcSender(event) {
  return isTrustedSender(event, { isDev, appPath: app.getAppPath(), mainWindow });
}

let mainWindow = null;
// The service and the way to close it - it lives in ipc-handlers.js.
let serviceHandle = null;

const channelServicePath = resolveChannelServicePath({
  isDev,
  appPath: app.getAppPath(),
  resourcesPath: process.resourcesPath,
});

function createWindow() {
  const preloadPath = join(__dirname, '../dist-electron/preload/index.js');

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    frame: false,
    icon: resolveAppIconPath({
      isDev,
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      bundleDir: __dirname,
    }) || undefined,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173').catch((err) => {
      console.error('[electron.js] Failed to load dev server:', err.message);
    });
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html')).catch((err) => {
      console.error('[electron.js] Failed to load production build:', err.message);
    });
  }

  // The window only ever shows the application itself: a link to another page
  // must not replace it and a second window must not be opened.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url)) {
      event.preventDefault();
      console.error(`[electron.js] Blocked a navigation to ${url}`);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Starts the backend service and registers the IPC bridge.
async function setupService() {
  serviceHandle = await setupIpcHandlers({
    getMainWindow: () => mainWindow,
    isTrustedIpcSender,
    channelServicePath,
  });
}

app.whenReady().then(async () => {
  await setupService();
  createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      // The service is kept alive while the app runs, but it may be gone if
      // the start failed before. Re-create it together with its handlers.
      if (!serviceHandle) await setupService();
      createWindow();
    }
  });
});

app.on('window-all-closed', async () => {
  if (process.platform === 'darwin') {
    // macOS keeps the app (and its running channels) alive when the window is
    // closed; the window can be reopened from the Dock.
    return;
  }
  if (serviceHandle) await serviceHandle.closeService();
  app.quit();
});

// The service is closed before the app goes away - no matter which way the
// application is left. The quit is delayed until the service is closed: the
// storage of a running channel is locked while the channel runs, so it has to
// be released before the process ends.
app.on('before-quit', (event) => {
  if (!serviceHandle || !serviceHandle.channelService) return;
  if (serviceHandle.isClosing()) return;
  event.preventDefault();
  serviceHandle.closeService().finally(() => app.quit());
});
