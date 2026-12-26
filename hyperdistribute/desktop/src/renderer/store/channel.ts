// desktop/src/renderer/store/channel.ts

import { defineStore } from 'pinia';
import { ref } from 'vue';
import { IPC_CHANNELS } from '../lib/api';

function getElectron() {
  const e = (window as any).electron;
  if (!e?.ipcRenderer) return null;
  return e;
}

export interface ChannelFile {
  name: string;
  size: number;
}

export interface ChannelInfo {
  id: string;
  name: string;
  role: 'writer' | 'reader';
  status: string;
  storage: string;
  localDataFolder: string;
  size: number;
  version: number;
  peers: number;
  time: number;
  files?: ChannelFile[];
  // Total number of files in the local folder (may be larger than files.length).
  fileCount?: number;
  // True when the listing was capped and files[] is only a subset.
  fileCountTruncated?: boolean;
  // Number of entries in the drive (the channel content itself).
  driveFileCount?: number | null;
}

export const useChannelStore = defineStore('channel', () => {
  const channels = ref<ChannelInfo[]>([]);
  const currentChannelId = ref<string | null>(null);

  async function fetchChannels() {
    const electron = getElectron();
    if (!electron) return;
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_LIST);
    channels.value = result as ChannelInfo[];
  }

  async function createChannel(name: string, localDataFolder?: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_CREATE, { name, localDataFolder });
    channels.value = result as ChannelInfo[];
  }

  async function joinChannel(id: string, localDataFolder: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_JOIN, { id, localDataFolder });
    channels.value = result as ChannelInfo[];
  }

  async function leaveChannel(id: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_LEAVE, { id });
    channels.value = result as ChannelInfo[];
  }

  async function deleteChannel(id: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_DELETE, { id });
    channels.value = result as ChannelInfo[];
  }

  async function startChannel(id: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_START, { id });
    channels.value = result as ChannelInfo[];
  }

  async function stopChannel(id: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_STOP, { id });
    channels.value = result as ChannelInfo[];
  }

  async function addFile(id: string, fileName: string, content: ArrayBuffer) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_ADD_FILE, { id, fileName, content });
    return result;
  }

  async function renameFile(id: string, oldPath: string, newPath: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    return await electron.ipcRenderer.invoke(IPC_CHANNELS.FILE_RENAME, { channelId: id, oldPath, newPath });
  }

  async function deleteFile(id: string, filePath: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    return await electron.ipcRenderer.invoke(IPC_CHANNELS.FILE_DELETE, { channelId: id, filePath });
  }

  async function getChannelInfo(id: string): Promise<ChannelInfo | null> {
    const electron = getElectron();
    if (!electron) return null;
    return await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_INFO, { id });
  }

  function listenStatus() {
    const electron = getElectron();
    if (!electron) return () => {};
    const handler = (data: unknown) => {
      channels.value = data as ChannelInfo[];
    };
    electron.ipcRenderer.on(IPC_CHANNELS.CHANNEL_STATUS, handler);
    // Return cleanup function to remove listener
    return () => {
      electron.ipcRenderer.removeListener(IPC_CHANNELS.CHANNEL_STATUS, handler);
    };
  }

  return {
    channels,
    currentChannelId,
    fetchChannels,
    createChannel,
    joinChannel,
    leaveChannel,
    deleteChannel,
    startChannel,
    stopChannel,
    addFile,
    renameFile,
    deleteFile,
    getChannelInfo,
    listenStatus,
  };
});