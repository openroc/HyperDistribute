// desktop/src/electron/main/ipc-handlers.js
//
// The IPC bridge: every call of the renderer that reaches the backend.
//
// The bridge is the only place where the renderer talks to the channels. It
// starts the backend service, checks the payload of every call and hands the
// work over to the service.
//
// The checks of the payloads live in ipc-validation.mjs, the paths in
// app-paths.js. The window and the trust rules are given from the outside:
// the main window can change while the application runs.

import { app, ipcMain, dialog, shell } from 'electron';
import * as fs from 'fs';

import channels from '../../../../shared/channels.json';
import { readAppManifest } from './app-paths.js';
import {
  isValidFileContent,
  validateChannelDescription,
  validateChannelVersion,
  validateChannelPayload,
  validateClearType,
} from './ipc-validation.mjs';

const { IPC_CHANNELS, WINDOW_CHANNELS, LOG_CHANNEL } = channels;

// The name of the data of a clear type - it is shown in the confirmation.
const CLEAR_TYPE_LABELS = {
  all: 'the storage and the local folder',
  storage: 'the storage',
  local: 'the local folder',
};

// Registers the handlers and starts the backend service.
//
// The window is fetched through a function: the main window is created after
// the service and it is closed again while the application runs - a handler
// that held the window itself would keep a closed window alive.
export async function setupIpcHandlers({ getMainWindow, isTrustedIpcSender, channelServicePath }) {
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
          console.error('[ipc-handlers.js] Closing the channel service failed:', err && err.message ? err.message : err);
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

  try {
    const { ChannelService } = require(channelServicePath);
    channelService = new ChannelService();
    // The logger is set before initialize(): initialize() starts the channels
    // that were running before and logs about it - those messages would be
    // without the prefix otherwise.
    channelService.setLogger((...args) => {
      console.log('[ChannelService]', ...args);
    });
    await channelService.initialize();

    channelService.on('status', (data) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.CHANNEL_STATUS, data);
      }
    });

    channelService.on(IPC_CHANNELS.PEER_CONNECTED, (data) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.PEER_CONNECTED, data);
      }
    });

    handle(IPC_CHANNELS.CHANNEL_LIST, async () => channelService.getStatusSnapshot());

    // Creates a channel. A channel with the same name may only be replaced
    // when the renderer asks for it explicitly (replaceExisting) - the
    // backend refuses a second channel with the same name otherwise, because
    // the two would share the same folder.
    handle(IPC_CHANNELS.CHANNEL_CREATE, async (event, { name, localDataFolder, description, replaceExisting }) => {
      const validationError = validateChannelPayload({ name, localDataFolder }, ['name']);
      if (validationError) throw new Error(validationError);
      const descriptionError = validateChannelDescription(description);
      if (descriptionError) throw new Error(descriptionError);
      // The backend reports why a channel could not be created - the error
      // must reach the user instead of being swallowed.
      const result = await channelService.createChannel(name, localDataFolder, description, {
        replaceExisting: !!replaceExisting,
      });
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
      // The backend reports why the channel could not be deleted - the
      // failure must reach the renderer instead of being swallowed.
      const result = await channelService.deleteChannel(id);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not delete channel "${id}"`);
      }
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

    // The version history of a channel. Every change of the file list is a
    // version of the drive; the list is read from the drive itself, so it is
    // the real history and not a copy that the app keeps.
    handle(IPC_CHANNELS.CHANNEL_GET_VERSIONS, async (event, { id, limit }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const result = await channelService.getChannelVersions(id, { limit });
      // The failure is reported as an error like everywhere else: the renderer
      // must not get a half filled object that looks like a history.
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not read the version history of "${id}"`);
      }
      return result;
    });

    // Shows what a rollback to a version would change - without changing
    // anything. The renderer asks for it before it asks the user to confirm.
    handle(IPC_CHANNELS.CHANNEL_PREVIEW_TRUNCATE, async (event, { id, version }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const versionError = validateChannelVersion(version);
      if (versionError) throw new Error(versionError);
      const result = await channelService.previewChannelTruncate(id, version);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not read the version "${version}"`);
      }
      return result;
    });

    // Rolls the channel back to an older version. This is a rollback, not a
    // cleanup: everything that was written after the version is gone for the
    // writer and for every reader of the channel.
    handle(IPC_CHANNELS.CHANNEL_TRUNCATE, async (event, { id, version }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const versionError = validateChannelVersion(version);
      if (versionError) throw new Error(versionError);
      const result = await channelService.truncateChannel(id, version);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not roll the channel "${id}" back`);
      }
      return result;
    });

    // Clears the storage and/or the local folder of a channel.
    //
    // This deletes files. The channel is stopped by the backend first (the
    // storage of a running channel is locked), and the user has to confirm
    // the deletion in a dialog of the main process - the renderer cannot
    // confirm on behalf of the user.
    handle(IPC_CHANNELS.CHANNEL_CLEAR, async (event, { id, clearType }) => {
      const validationError = validateChannelPayload({ id }, ['id']);
      if (validationError) throw new Error(validationError);
      const clearTypeError = validateClearType(clearType);
      if (clearTypeError) throw new Error(clearTypeError);
      const channelName = channelService.getStatusSnapshot()
        .find((entry) => entry && entry.id === id);
      const label = channelName && channelName.name
        ? `"${channelName.name}"`
        : `"${id}"`;
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Cancel', 'Clear'],
        defaultId: 0,
        cancelId: 0,
        title: 'Clear channel data',
        message: `Clear ${CLEAR_TYPE_LABELS[clearType]} of the channel ${label}?`,
        detail: 'The files are deleted from the disk. This cannot be undone.',
      });
      if (response !== 1) {
        throw new Error('The clearing of the channel data was cancelled.');
      }
      // The backend reports why the data could not be cleared - the failure
      // must reach the renderer instead of being swallowed.
      const result = await channelService.clearChannelData(id, clearType);
      if (!result || result.ok !== true) {
        throw new Error((result && result.error) || `Could not clear the data of channel "${id}"`);
      }
      return true;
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
      const manifest = readAppManifest(app.getAppPath());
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
      const win = getMainWindow();
      if (win) win.minimize();
    });

    listen(WINDOW_CHANNELS.MAXIMIZE, () => {
      const win = getMainWindow();
      if (win) {
        if (win.isMaximized()) {
          win.unmaximize();
        } else {
          win.maximize();
        }
      }
    });

    listen(WINDOW_CHANNELS.CLOSE, () => {
      const win = getMainWindow();
      if (win) win.close();
    });
  } catch (err) {
    console.error('Failed to setup IPC handlers:', err);
    throw err;
  }

  return { channelService, closeService, isClosing: () => closingPromise !== null };
}
