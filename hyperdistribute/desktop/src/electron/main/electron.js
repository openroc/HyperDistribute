// desktop/src/electron/main/electron.js
// Electron main process with IPC handlers bridging to ChannelService

const { app, ipcMain, BrowserWindow, dialog, shell } = require('electron');
// The channel names are shared with the preload bridge and the renderer.
// The file is bundled into the main process, so the values are inlined.
import channels from '../../../../shared/channels.json';
import { isAppUrl, isTrustedSender } from './trust.js';
const { join, isAbsolute } = require('path');
const fs = require('fs');

// Chromium derives its roaming app-data directory from the user's home
// directory. When HOME/USERPROFILE point at a directory that does not contain
// AppData\Roaming yet (fresh profile folders, CI sandboxes, isolated test
// profiles), Chromium aborts with a CHECK failure (0x80000003) while it
// initialises its profile - before the window is ever shown. Creating the
// directory skeleton up front makes the app start in any environment.
function ensureHomeSkeleton() {
  const homes = [process.env.HOME, process.env.USERPROFILE].filter(Boolean);
  for (const home of homes) {
    // Only absolute paths are meaningful here: a POSIX-style HOME would be
    // resolved against the current drive and create the folder in the wrong
    // place.
    if (!isAbsolute(home)) continue;
    for (const rel of ['AppData/Roaming', 'AppData/Local']) {
      try {
        fs.mkdirSync(join(home, rel), { recursive: true });
      } catch (err) {
        console.error(`[electron.js] Could not create ${join(home, rel)}: ${err.message}`);
      }
    }
  }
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

const isDev = !app.isPackaged;

// Windows groups the taskbar entry and the notification icon by the AppUserModelID.
// electron-builder already stamps the executable with com.hyperdistribute.app;
// setting it here as well makes the dev build use the same identity.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.hyperdistribute.app');
}

// Resolves the application icon used by the window / taskbar.
//
// Development: <desktop>/build/icon.png (produced by scripts/generate-icons.js)
// Production:  resources/icon.png - electron-builder copies it there through
//   extraResources, because the native image loader does not reliably read
//   from inside app.asar. The in-archive copy is kept as a fallback.
function resolveAppIconPath() {
  const candidates = isDev
    ? [
        join(app.getAppPath(), 'build', 'icon.png'),
        join(__dirname, '..', '..', 'build', 'icon.png'),
      ]
    : [
        join(process.resourcesPath, 'icon.png'),
        join(app.getAppPath(), 'build', 'icon.png'),
      ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (err) {
      console.error(`[electron.js] Could not stat ${candidate}: ${err.message}`);
    }
  }
  console.error('[electron.js] Application icon not found, window will use the default icon');
  return null;
}

// Reads the manifest of the application. The About page shows the version and
// the metadata of this build - in the packaged application the manifest lives
// inside the archive, which the file system of Electron reads transparently.
function readAppManifest() {
  try {
    const file = join(app.getAppPath(), 'package.json');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error('[electron.js] Could not read the manifest of the application:', err.message);
    return {};
  }
}

// Maximum size of a file that may be added through the IPC bridge.
const MAX_FILE_CONTENT_BYTES = 10 * 1024 * 1024;

// Maximum length of the description of a channel - a short note that helps
// the user to tell several channels apart.
const MAX_CHANNEL_DESCRIPTION_LENGTH = 500;

const { IPC_CHANNELS, WINDOW_CHANNELS, LOG_CHANNEL } = channels;

// Only text and binary payloads are accepted. Objects (or anything else) used
// to be written as the literal string "{}" and silently corrupted the file.
function isValidFileContent(content) {
  if (typeof content === 'string') {
    return Buffer.byteLength(content, 'utf8') <= MAX_FILE_CONTENT_BYTES;
  }
  if (Buffer.isBuffer(content)) return content.length <= MAX_FILE_CONTENT_BYTES;
  if (content instanceof ArrayBuffer) return content.byteLength <= MAX_FILE_CONTENT_BYTES;
  if (ArrayBuffer.isView(content)) return content.byteLength <= MAX_FILE_CONTENT_BYTES;
  return false;
}

// Backend service path.
// - development: <repo>/desktop -> <repo>/backend/src/lib/channel.js
// - production:  the backend is vendored into the app (see
//   desktop/scripts/prepare-backend.js) as <app>/vendor/backend/src/lib/channel.js
function resolveChannelServicePath() {
  const appPath = app.getAppPath();
  const candidates = isDev
    ? [
      join(appPath, '..', 'backend', 'src', 'lib', 'channel.js'),
      join(appPath, 'vendor', 'backend', 'src', 'lib', 'channel.js'),
    ]
    : [
      join(appPath, 'vendor', 'backend', 'src', 'lib', 'channel.js'),
      join(process.resourcesPath, 'vendor', 'backend', 'src', 'lib', 'channel.js'),
      join(appPath, '..', 'backend', 'src', 'lib', 'channel.js'),
    ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

const channelServicePath = resolveChannelServicePath();

let mainWindow = null;
let channelService = null;
// The promise of the shutdown - it makes sure that the service is closed
// exactly once, even when several exit paths run at the same time.
let closingPromise = null;

// Closes the channel service. A failing close() must not keep the app
// alive: the channels are stopped anyway, the error is only reported.
async function closeService() {
  if (!channelService) return;
  if (!closingPromise) {
    closingPromise = (async () => {
      try {
        await channelService.close();
      } catch (err) {
        console.error('[electron.js] Closing the channel service failed:', err && err.message ? err.message : err);
      }
    })();
  }
  return closingPromise;
}

// Registering the same channel twice throws, so every registration first
// removes a possibly existing handler/listener. This keeps setupIpcHandlers()
// re-runnable (needed when the app is revived on macOS).
//
// Every call is checked: only the window of the application itself may use
// the bridge (see isTrustedIpcSender).
function handle(channel, fn) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedIpcSender(event)) {
      throw new Error(`Rejected an IPC call on "${channel}" from an unknown sender.`);
    }
    return fn(event, ...args);
  });
}

function listen(channel, fn) {
  ipcMain.removeAllListeners(channel);
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event)) return;
    fn(event, ...args);
  });
}

function createWindow() {
  const preloadPath = join(__dirname, '../dist-electron/preload/index.js');

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    frame: false,
    icon: resolveAppIconPath() || undefined,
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

async function setupIpcHandlers() {
  try {
    const { ChannelService } = require(channelServicePath);
    channelService = new ChannelService();
    await channelService.initialize();
    channelService.setLogger((...args) => {
      console.log('[ChannelService]', ...args);
    });

    channelService.on('status', (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.CHANNEL_STATUS, data);
      }
    });

    channelService.on(IPC_CHANNELS.PEER_CONNECTED, (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.PEER_CONNECTED, data);
      }
    });

    handle(IPC_CHANNELS.CHANNEL_LIST, async () => channelService.getStatusSnapshot());

    // The description of a channel is optional. It is checked here as well,
    // so the user gets a precise message instead of a generic failure.
    function validateChannelDescription(description) {
      if (description === undefined || description === null || description === '') return null;
      if (typeof description !== 'string') return 'The description must be a string';
      if (description.length > MAX_CHANNEL_DESCRIPTION_LENGTH) {
        return `The description must not be longer than ${MAX_CHANNEL_DESCRIPTION_LENGTH} characters`;
      }
      return null;
    }

    function validateChannelPayload(payload, requiredFields) {
      if (!payload || typeof payload !== 'object') return 'Invalid payload';
      for (const field of requiredFields) {
        if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
          return `Missing required field: ${field}`;
        }
      }
      // Basic string length limit
      for (const [key, value] of Object.entries(payload)) {
        if (typeof value === 'string' && value.length > 10000) {
          return `Field ${key} exceeds maximum length`;
        }
      }
      return null;
    }

    handle(IPC_CHANNELS.CHANNEL_CREATE, async (event, { name, localDataFolder, description }) => {
      const validationError = validateChannelPayload({ name, localDataFolder }, ['name']);
      if (validationError) throw new Error(validationError);
      const descriptionError = validateChannelDescription(description);
      if (descriptionError) throw new Error(descriptionError);
      // The backend reports why a channel could not be created - the error
      // must reach the user instead of being swallowed.
      const result = await channelService.createChannel(name, localDataFolder, description);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not create channel "${name}"`);
      }
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_JOIN, async (event, { id, localDataFolder, description }) => {
      const validationError = validateChannelPayload({ id, localDataFolder }, ['id', 'localDataFolder']);
      if (validationError) throw new Error(validationError);
      const descriptionError = validateChannelDescription(description);
      if (descriptionError) throw new Error(descriptionError);
      const joined = await channelService.joinChannel(id, localDataFolder, description);
      if (!joined) throw new Error(`Could not join channel "${id}"`);
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_LEAVE, async (event, { id, deleteLocalData }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      // Leaving removes the channel from this machine. The user decides in
      // the UI whether the local copy of the content is deleted as well.
      const result = await channelService.leaveChannelNow(id, !!deleteLocalData);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not leave channel "${id}"`);
      }
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_DELETE, async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.deleteChannel(id);
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_START, async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const started = await channelService.startChannel(id);
      if (!started) throw new Error(`Could not start channel "${id}"`);
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_STOP, async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.stopChannel(id);
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_INFO, async (event, { id, limit }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      return channelService.getChannelInfo(id, { limit });
    });

    // Opens one of the folders that belong to a channel in the file manager.
    // The renderer never passes a path: it only selects which of the two
    // known folders of the channel should be opened, so it cannot use this
    // bridge to reach an arbitrary location of the file system.
    handle(IPC_CHANNELS.CHANNEL_OPEN_FOLDER, async (event, { id, target }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      let folder = null;
      if (target === 'storage') {
        folder = channelService.getStoragePath(id);
      } else {
        folder = channelService.getLocalPath(id);
      }
      if (!folder) throw new Error('Channel not found');
      if (!fs.existsSync(folder)) throw new Error(`Folder does not exist: ${folder}`);
      const error = await shell.openPath(folder);
      if (error) throw new Error(error);
      return true;
    });

    // Sets the description of a channel. Both roles support it - a writer
    // publishes content and a reader only receives it, but both need a note
    // that tells several channels apart. An empty description clears it.
    handle(IPC_CHANNELS.CHANNEL_SET_DESCRIPTION, async (event, { id, description }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const descriptionError = validateChannelDescription(description);
      if (descriptionError) throw new Error(descriptionError);
      const result = channelService.setChannelDescription(id, description || '');
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not set the description of "${id}"`);
      }
      return channelService.getStatusSnapshot();
    });

    // Sets the name of a channel. The name is only a label: the id of the
    // channel, its storage and its local folder do not change. The backend
    // knows the rules for a name (no path characters, no reserved device
    // names, no second channel with the same name) - it reports why a name
    // was refused.
    handle(IPC_CHANNELS.CHANNEL_SET_NAME, async (event, { id, name }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error('The name must not be empty');
      }
      const result = channelService.setChannelName(id, name);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not set the name of "${id}"`);
      }
      return channelService.getStatusSnapshot();
    });

    handle(IPC_CHANNELS.CHANNEL_CLEAR, async (event, { id, clearType }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.clearChannelData(id, clearType);
    });

    handle(IPC_CHANNELS.CHANNEL_ADD_FILE, async (event, { id, fileName, content }) => {
      const validationError = validateChannelPayload({ id, fileName }, ['id', 'fileName']);
      if (validationError) throw new Error(validationError);
      if (!isValidFileContent(content)) throw new Error('Invalid file content');
      // fileName already sanitized in channel.js addFile
      return channelService.addFile(id, fileName, content);
    });

    // Restores the local copy of the channel content from the channel drive.
    // Only a reader has a drive to restore from - the backend rejects every
    // other role.
    handle(IPC_CHANNELS.CHANNEL_RESTORE, async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      return channelService.restoreFromDrive(id);
    });

    handle(IPC_CHANNELS.CHANNEL_GET_LOCAL_PATH, async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      return channelService.getLocalPath(id);
    });

    handle(IPC_CHANNELS.DIALOG_SELECT_FOLDER, async () => {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select Local Data Folder',
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    });

    handle(IPC_CHANNELS.FILE_DELETE, async (event, { channelId, filePath }) => {
      const validationError = validateChannelPayload({ channelId, filePath }, ['channelId', 'filePath']);
      if (validationError) throw new Error(validationError);
      // The backend knows the local folder of the channel and checks the path
      // twice: lexically and with the real path (a link that points outside
      // of the folder is rejected).
      const result = channelService.deleteLocalFile(channelId, filePath);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not delete "${filePath}"`);
      }
      return true;
    });

    // The information about this build: the About page shows the version
    // of the application and the runtime it is built on.
    handle(IPC_CHANNELS.APP_VERSION, async () => {
      const manifest = readAppManifest();
      return {
        version: app.getVersion(),
        description: manifest.description || '',
        license: manifest.license || '',
        author: manifest.author || '',
        electron: process.versions.electron || '',
        chrome: process.versions.chrome || '',
        node: process.versions.node || '',
        platform: process.platform || '',
        arch: process.arch || '',
      };
    });

    handle(IPC_CHANNELS.APP_QUIT, async () => {
      await closeService();
      app.quit();
    });

    listen(LOG_CHANNEL, (event, { level, args }) => {
      console.log(`[Renderer] [${level}]`, ...args);
    });

    listen(WINDOW_CHANNELS.MINIMIZE, () => {
      if (mainWindow) mainWindow.minimize();
    });

    listen(WINDOW_CHANNELS.MAXIMIZE, () => {
      if (mainWindow) {
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
      }
    });

    listen(WINDOW_CHANNELS.CLOSE, () => {
      if (mainWindow) mainWindow.close();
    });
  } catch (err) {
    console.error('Failed to setup IPC handlers:', err);
    throw err;
  }
}

app.whenReady().then(async () => {
  await setupIpcHandlers();
  createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      // The service is kept alive while the app runs, but it may be gone if
      // the start failed before. Re-create it together with its handlers.
      if (!channelService) await setupIpcHandlers();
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
  await closeService();
  app.quit();
});

// The service is closed before the app goes away - no matter which way the
// application is left. The quit is delayed until the service is closed: the
// storage of a running channel is locked while the channel runs, so it has to
// be released before the process ends.
app.on('before-quit', (event) => {
  if (!channelService || closingPromise) return;
  event.preventDefault();
  closeService().finally(() => app.quit());
});
