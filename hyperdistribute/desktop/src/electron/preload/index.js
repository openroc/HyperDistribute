// desktop/src/electron/preload/index.js
// Preload script - runs in Node context, exposes IPC to renderer

const { contextBridge, ipcRenderer } = require('electron');
// The channel names are shared with the main process and the renderer - the
// file is bundled into the preload script, so the values are inlined.
import channels from '../../../../shared/channels.json';

console.log('[preload] Loading preload script...');

try {
  const {
    IPC_CHANNELS,
    IPC_INVOKE_CHANNELS,
    IPC_SEND_CHANNELS,
    IPC_ON_CHANNELS,
    WINDOW_CHANNELS,
    LOG_CHANNEL,
  } = channels;

  // The channels of the bridge are grouped by their direction.
  //
  // A channel that the main process pushes to the renderer (the status of
  // the channels, the peers) must not be called with invoke() - and a
  // channel that the renderer calls must not be listened to. The groups are
  // checked separately, so a page that slips into the window gets exactly
  // the channels it needs and nothing more.
  const resolveGroup = (keys, group) => {
    const names = [];
    for (const key of keys || []) {
      const name = IPC_CHANNELS[key];
      if (!name) {
        console.error(`[preload] The channel "${key}" of the group "${group}" does not exist.`);
        continue;
      }
      names.push(name);
    }
    return names;
  };

  const invokeChannels = resolveGroup(IPC_INVOKE_CHANNELS, 'invoke');
  const sendChannels = resolveGroup(IPC_SEND_CHANNELS, 'send');
  const onChannels = resolveGroup(IPC_ON_CHANNELS, 'on');

  // Every channel has to be in exactly one group - a channel that is in no
  // group could not be used at all, and one that is in two groups would be
  // reachable in a direction it was not meant for.
  const grouped = new Set([...invokeChannels, ...sendChannels, ...onChannels]);
  for (const [key, name] of Object.entries(IPC_CHANNELS)) {
    if (!grouped.has(name)) {
      console.error(`[preload] The channel "${key}" (${name}) is in no group and cannot be used.`);
    }
  }

  // Keeps the original callback per channel so that removeListener() can
  // remove the listener that was registered by on().
  const listenerRegistry = new Map();

  contextBridge.exposeInMainWorld('electron', {
    ipcRenderer: {
      send: (channel, data) => {
        if (sendChannels.includes(channel)) {
          ipcRenderer.send(channel, data);
        }
      },
      on: (channel, func) => {
        if (!onChannels.includes(channel)) return;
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
        if (!onChannels.includes(channel)) return;
        const map = listenerRegistry.get(channel);
        if (!map) return;
        const wrapper = map.get(func);
        if (!wrapper) return;
        ipcRenderer.removeListener(channel, wrapper);
        map.delete(func);
      },
      invoke: (channel, data) => {
        if (invokeChannels.includes(channel)) {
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
