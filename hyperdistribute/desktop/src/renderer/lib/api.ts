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

// The information about the running build - it is filled in by the main
// process, so it always matches the application that is actually running.
export interface AppVersionInfo {
  version: string;
  description: string;
  license: string;
  author: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
}

export const api = {
  app: {
    version: () =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.APP_VERSION) as Promise<AppVersionInfo>,
  },
  channel: {
    list: () => window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_LIST),
    create: (name: string, localDataFolder?: string, description?: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_CREATE, { name, localDataFolder, description }),
    join: (id: string, localDataFolder: string, description?: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_JOIN, { id, localDataFolder, description }),
    // Sets the description of a channel - a short note that tells several
    // channels apart. An empty description clears it.
    setDescription: (id: string, description: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_SET_DESCRIPTION, { id, description }),
    // Sets the name of a channel. The name is only a label - the id, the
    // storage and the local folder of the channel stay the same.
    setName: (id: string, name: string) =>
      window.electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_SET_NAME, { id, name }),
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
    // The version history of the channel is read through the store: it is
    // the one that keeps the state of the channels.
    //
    // The preload bridge hands the payload of the status event to the
    // callback - the callback gets the data, not an array of arguments.
    onStatus: (callback: (data: unknown) => void) =>
      window.electron.ipcRenderer.on(IPC_CHANNELS.CHANNEL_STATUS, callback),
  },
};

export { IPC_CHANNELS };

