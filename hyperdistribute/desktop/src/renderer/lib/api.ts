// desktop/src/renderer/lib/api.ts
// IPC wrapper. The channel names come from the shared workspace - the same
// file the main process and the preload bridge use, so they cannot drift.

import channels from '../../../../shared/channels.json';

const { IPC_CHANNELS } = channels;

declare global {
  interface Window {
    electron: {
      ipcRenderer: {
        send: (channel: string, data?: unknown) => void;
        on: (channel: string, func: (...args: unknown[]) => void) => void;
        removeListener: (channel: string, func: (...args: unknown[]) => void) => void;
        invoke: (channel: string, data?: unknown) => Promise<unknown>;
      };
      log: {
        info: (...args: unknown[]) => void;
        warn: (...args: unknown[]) => void;
        error: (...args: unknown[]) => void;
      };
      window: {
        close: () => void;
        minimize: () => void;
        maximize: () => void;
      };
    };
  }
}

export const api = {
  channel: {
    list: () => window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_LIST),
    create: (name: string, localDataFolder?: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_CREATE, { name, localDataFolder }),
    join: (id: string, localDataFolder: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_JOIN, { id, localDataFolder }),
    leave: (id: string, deleteLocalData = false) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_LEAVE, { id, deleteLocalData }),
    delete: (id: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_DELETE, { id }),
    start: (id: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_START, { id }),
    stop: (id: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_STOP, { id }),
    info: (id: string, limit?: number) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_INFO, { id, limit }),
    openFolder: (id: string, target: 'local' | 'storage') =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_OPEN_FOLDER, { id, target }),
    // Restores the local copy of the channel content from the channel drive.
    restore: (id: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_RESTORE, { id }),
    onStatus: (callback: (data: unknown[]) => void) =>
      window.electron.ipcRenderer.on(IPC_CHANNELS.CHANNEL_STATUS, callback),
  },
};

export { IPC_CHANNELS };

