// desktop/src/electron/preload/index.js
// Preload script - runs in Node context, exposes IPC to renderer

const { contextBridge, ipcRenderer } = require('electron');

console.log('[preload] Loading preload script...');

try {
  // IPC channel whitelist
  const IPC_CHANNELS = {
    CHANNEL_CREATE: 'channel:create',
    CHANNEL_JOIN: 'channel:join',
    CHANNEL_LEAVE: 'channel:leave',
    CHANNEL_DELETE: 'channel:delete',
    CHANNEL_LIST: 'channel:list',
    CHANNEL_STATUS: 'channel:status',
    CHANNEL_INFO: 'channel:info',
    CHANNEL_START: 'channel:start',
    CHANNEL_STOP: 'channel:stop',
    CHANNEL_CLEAR: 'channel:clear',
    CHANNEL_ADD_FILE: 'channel:addFile',
    CHANNEL_GET_LOCAL_PATH: 'channel:getLocalPath',
    CHANNEL_OPEN_FOLDER: 'channel:openFolder',
    CHANNEL_RESTORE: 'channel:restore',
    PEER_LIST: 'peer:list',
    PEER_CONNECTED: 'peer:connected',
    PEER_DISCONNECTED: 'peer:disconnected',
    CONFIG_GET: 'config:get',
    CONFIG_SET: 'config:set',
    APP_QUIT: 'app:quit',
    DIALOG_SELECT_FOLDER: 'dialog:selectFolder',
    FILE_DELETE: 'file:delete',
  };

  const validChannels = Object.values(IPC_CHANNELS);

  // Keeps the original callback per channel so that removeListener() can
  // remove the listener that was registered by on().
  const listenerRegistry = new Map();

  contextBridge.exposeInMainWorld('electron', {
    ipcRenderer: {
      send: (channel, data) => {
        if (validChannels.includes(channel)) {
          ipcRenderer.send(channel, data);
        }
      },
      on: (channel, func) => {
        if (!validChannels.includes(channel)) return;
        const wrapper = (event, ...args) => func(...args);
        let map = listenerRegistry.get(channel);
        if (!map) {
          map = new Map();
          listenerRegistry.set(channel, map);
        }
        map.set(func, wrapper);
        ipcRenderer.on(channel, wrapper);
      },
      removeListener: (channel, func) => {
        if (!validChannels.includes(channel)) return;
        const map = listenerRegistry.get(channel);
        if (!map) return;
        const wrapper = map.get(func);
        if (!wrapper) return;
        ipcRenderer.removeListener(channel, wrapper);
        map.delete(func);
      },
      invoke: (channel, data) => {
        if (validChannels.includes(channel)) {
          return ipcRenderer.invoke(channel, data);
        }
        return Promise.reject(new Error(`Invalid channel: ${channel}`));
      },
    },
    log: {
      info: (...args) => ipcRenderer.send('renderer:log', { level: 'info', args }),
      warn: (...args) => ipcRenderer.send('renderer:log', { level: 'warn', args }),
      error: (...args) => ipcRenderer.send('renderer:log', { level: 'error', args }),
    },
    window: {
      close: () => ipcRenderer.send('close-window'),
      minimize: () => ipcRenderer.send('minimize-window'),
      maximize: () => ipcRenderer.send('maximize-window'),
    },
  });

  console.log('[preload] electron API exposed successfully');
} catch (err) {
  console.error('[preload] Error:', err);
}
