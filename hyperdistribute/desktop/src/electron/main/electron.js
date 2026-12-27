// desktop/src/electron/main/electron.js
// Electron main process with IPC handlers bridging to ChannelService

const { app, ipcMain, BrowserWindow, dialog, shell } = require('electron');
const { join, resolve, isAbsolute } = require('path');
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

// Checks that targetPath is really inside basePath (a plain startsWith check
// would also accept "C:\data-other" for the base "C:\data").
function isPathInside(basePath, targetPath) {
  const resolvedBase = resolve(basePath);
  const resolvedTarget = resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + require('path').sep);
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

// Maximum size of a file that may be added through the IPC bridge.
const MAX_FILE_CONTENT_BYTES = 10 * 1024 * 1024;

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

// Registering the same channel twice throws, so every registration first
// removes a possibly existing handler/listener. This keeps setupIpcHandlers()
// re-runnable (needed when the app is revived on macOS).
function handle(channel, fn) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, fn);
}

function listen(channel, fn) {
  ipcMain.removeAllListeners(channel);
  ipcMain.on(channel, fn);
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
        mainWindow.webContents.send('channel:status', data);
      }
    });

    channelService.on('peer:connected', (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('peer:connected', data);
      }
    });

    // Leaving a reader channel: the user decides what happens with the data.
    channelService.on('leave:confirm', async (data) => {
      try {
        const { response } = await dialog.showMessageBox(mainWindow, {
          type: 'question',
          buttons: ['Leave, keep local data', 'Leave and delete local data', 'Cancel'],
          defaultId: 0,
          cancelId: 2,
          title: 'Leave channel',
          message: `Leave channel "${data.name}"?`,
          detail: `Storage: ${data.storage}\nLocal data: ${data.localDataFolder}`,
        });

        if (response === 2) return;

        // Stop first: the storage is locked while the channel is running.
        await channelService.stopChannel(data.id);
        if (response === 1) {
          await channelService.clearChannelData(data.id, 'local');
        }
      } catch (err) {
        console.error('[electron.js] leave failed:', err.message);
      }
    });

    handle('channel:list', async () => channelService.getStatusSnapshot());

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

    handle('channel:create', async (event, { name, localDataFolder }) => {
      const validationError = validateChannelPayload({ name, localDataFolder }, ['name']);
      if (validationError) throw new Error(validationError);
      await channelService.createChannel(name, localDataFolder);
      return channelService.getStatusSnapshot();
    });

    handle('channel:join', async (event, { id, localDataFolder }) => {
      const validationError = validateChannelPayload({ id, localDataFolder }, ['id', 'localDataFolder']);
      if (validationError) throw new Error(validationError);
      const joined = await channelService.joinChannel(id, localDataFolder);
      if (!joined) throw new Error(`Could not join channel "${id}"`);
      return channelService.getStatusSnapshot();
    });

    handle('channel:leave', async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.leaveChannel(id);
      return channelService.getStatusSnapshot();
    });

    handle('channel:delete', async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.deleteChannel(id);
      return channelService.getStatusSnapshot();
    });

    handle('channel:start', async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const started = await channelService.startChannel(id);
      if (!started) throw new Error(`Could not start channel "${id}"`);
      return channelService.getStatusSnapshot();
    });

    handle('channel:stop', async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.stopChannel(id);
      return channelService.getStatusSnapshot();
    });

    handle('channel:info', async (event, { id, limit }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      return channelService.getChannelInfo(id, { limit });
    });

    // Opens one of the folders that belong to a channel in the file manager.
    // The renderer never passes a path: it only selects which of the two
    // known folders of the channel should be opened, so it cannot use this
    // bridge to reach an arbitrary location of the file system.
    handle('channel:openFolder', async (event, { id, target }) => {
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

    handle('channel:clear', async (event, { id, clearType }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      await channelService.clearChannelData(id, clearType);
    });

    handle('channel:addFile', async (event, { id, fileName, content }) => {
      const validationError = validateChannelPayload({ id, fileName }, ['id', 'fileName']);
      if (validationError) throw new Error(validationError);
      if (!isValidFileContent(content)) throw new Error('Invalid file content');
      // fileName already sanitized in channel.js addFile
      return channelService.addFile(id, fileName, content);
    });

    // Restores the local copy of the channel content from the channel drive.
    // Only a reader has a drive to restore from - the backend rejects every
    // other role.
    handle('channel:restore', async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      return channelService.restoreFromDrive(id);
    });

    handle('channel:getLocalPath', async (event, { id }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      return channelService.getLocalPath(id);
    });

    handle('dialog:selectFolder', async () => {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select Local Data Folder',
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    });

    handle('file:delete', async (event, { channelId, filePath }) => {
      const validationError = validateChannelPayload({ channelId, filePath }, ['channelId', 'filePath']);
      if (validationError) throw new Error(validationError);
      const localPath = channelService.getLocalPath(channelId);
      if (!localPath) throw new Error('Channel not found');
      const fullPath = resolve(localPath, filePath);
      if (!isPathInside(localPath, fullPath)) {
        throw new Error('Invalid path');
      }
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        fs.rmSync(fullPath, { recursive: true, force: true });
      } else {
        fs.unlinkSync(fullPath);
      }
      return true;
    });

    handle('app:quit', async () => {
      if (channelService) await channelService.close();
      app.quit();
    });

    listen('renderer:log', (event, { level, args }) => {
      console.log(`[Renderer] [${level}]`, ...args);
    });

    listen('minimize-window', () => {
      if (mainWindow) mainWindow.minimize();
    });

    listen('maximize-window', () => {
      if (mainWindow) {
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
      }
    });

    listen('close-window', () => {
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
  if (channelService) await channelService.close();
  app.quit();
});
