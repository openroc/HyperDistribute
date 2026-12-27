// desktop/src/electron/preload/index.js
// Preload script - runs in Node context, exposes IPC to renderer

const { contextBridge, ipcRenderer } = require('electron');
// The channel names are shared with the main process and the renderer - the
// file is bundled into the preload script, so the values are inlined.
import channels from '../../../../shared/channels.json';

console.log('[preload] Loading preload script...');

try {
  const { IPC_CHANNELS, WINDOW_CHANNELS, LOG_CHANNEL } = channels;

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
      info: (...args) => ipcRenderer.send(LOG_CHANNEL, { level: 'info', args }),
      warn: (...args) => ipcRenderer.send(LOG_CHANNEL, { level: 'warn', args }),
      error: (...args) => ipcRenderer.send(LOG_CHANNEL, { level: 'error', args }),
    },
    window: {
      close: () => ipcRenderer.send(WINDOW_CHANNELS.CLOSE),
      minimize: () => ipcRenderer.send(WINDOW_CHANNELS.MINIMIZE),
      maximize: () => ipcRenderer.send(WINDOW_CHANNELS.MAXIMIZE),
    },
  });

  console.log('[preload] electron API exposed successfully');
} catch (err) {
  console.error('[preload] Error:', err);
}
