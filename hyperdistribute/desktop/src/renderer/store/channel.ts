// desktop/src/renderer/store/channel.ts

import { defineStore } from 'pinia';
import { ref } from 'vue';
import { IPC_CHANNELS } from '../lib/api';
import { t } from '../lib/i18n';

function getElectron() {
  const e = (window as any).electron;
  if (!e?.ipcRenderer) return null;
  return e;
}

export interface ChannelFile {
  name: string;
  size: number;
  // Directories are listed as well (the name ends with a slash).
  isDir?: boolean;
  // True when the file is part of the shared channel content. The backend
  // decides this, because it knows all shared entries and not only the ones
  // that fit into the (capped) listing.
  shared?: boolean;
}

// An entry of the channel drive - the content that is shared with the peers.
export interface DriveEntry {
  name: string;
  size: number | null;
  isDir?: boolean;
}

export interface ChannelInfo {
  id: string;
  name: string;
  role: 'writer' | 'reader';
  // A short note that tells several channels apart. It is optional and may
  // be empty.
  description?: string;
  status: string;
  storage: string;
  localDataFolder: string;
  size: number;
  version: number;
  // The peers that are connected to the channel right now.
  peers: number;
  // The peers the DHT announced for the channel - more than the connected
  // ones, because a peer can be known without being connected.
  peersDiscovered?: number;
  // The state of the DHT lookup for the channel: idle, searching, ready,
  // failed or timeout.
  discovery?: string;
  // The reason of the last failed lookup (null when there was none).
  discoveryError?: string | null;
  // How often the lookup was forced because the channel had no peers.
  discoveryRefreshes?: number;
  time: number;
  files?: ChannelFile[];
  // Total number of files in the local folder (may be larger than files.length).
  fileCount?: number;
  // The number of files and the number of folders of the local folder - the
  // real totals, even when the listing itself was capped.
  localFileCount?: number;
  localDirCount?: number;
  // True when the listing was capped and files[] is only a subset.
  fileCountTruncated?: boolean;
  // The number of files in the drive (the channel content itself). null when
  // the drive is not available (the channel is stopped).
  driveFileCount?: number | null;
  // The number of folders in the drive - null when the drive is not available.
  driveDirCount?: number | null;
  // True when the drive listing was capped and driveFiles[] is only a subset.
  driveFileCountTruncated?: boolean;
  // The listed entries of the drive.
  driveFiles?: DriveEntry[];
  // True while the channel is running - a stopped channel has no drive, so
  // version and peers are unknown instead of zero.
  running?: boolean;
  // True when the drive exists but could not be read completely. The ownership
  // of the local files cannot be shown in that case.
  driveScanFailed?: boolean;
  // True when the local folder has to be restored from the drive: a rollback
  // failed and the folder could not be put back.
  needsRepair?: boolean;
}

export interface RestoreResult {
  // The number of files that came back into the local folder.
  restored: number;
  // The number of files that were missing before the restore.
  missing: number;
  // The paths of the restored files (relative to the local folder).
  files: string[];
}

// One version of the channel drive. Every change of the file list is a new
// version - version 1 is the empty drive.
export interface ChannelVersion {
  version: number;
  fileCount: number;
  // The files that appeared in this version.
  added: string[];
  // The files that disappeared in this version.
  removed: string[];
  // The files whose content changed in this version.
  changed: string[];
  // True for the version the channel is at right now.
  isCurrent: boolean;
}

export interface ChannelVersionsResult {
  ok: boolean;
  error?: string;
  currentVersion: number;
  versions: ChannelVersion[];
  // True when older versions exist that are not in the list.
  olderVersions: boolean;
  limit: number;
}

// What a rollback to a version would change. It is a preview - nothing is
// changed until the rollback is confirmed.
export interface TruncatePreview {
  ok: boolean;
  error?: string;
  version: number;
  currentVersion: number;
  fileCount: number;
  files: string[];
  // The files that are gone after the rollback.
  removed: string[];
  // The files that come back - they were deleted after the target version.
  restored: string[];
  // The files whose content becomes the older one again.
  reverted: string[];
  // The files that only exist in the local folder - the rollback of the local
  // folder removes them as well.
  localOnly: string[];
  // The peers that are online right now - they follow the rollback.
  peers: number;
}

export interface TruncateResult {
  ok: boolean;
  error?: string;
  version: number;
  previousVersion: number;
  currentVersion: number;
  removed: string[];
  restored: string[];
  reverted: string[];
  localOnly: string[];
  // False when the channel could not be started again after the rollback.
  restarted: boolean;
  // A problem that does not stop the rollback - e.g. the disk of the deleted
  // versions was not released. The rollback itself worked.
  warning?: string;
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

  // Creates a channel. A channel with the same name is only replaced when
  // replaceExisting is true - the backend refuses the second channel with
  // the same name otherwise (the names are compared without the case).
  async function createChannel(
    name: string,
    localDataFolder?: string,
    description?: string,
    replaceExisting = false
  ) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_CREATE, {
      name,
      localDataFolder,
      description,
      replaceExisting,
    });
    channels.value = result as ChannelInfo[];
  }

  async function joinChannel(id: string, localDataFolder: string, description?: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_JOIN, { id, localDataFolder, description });
    channels.value = result as ChannelInfo[];
  }

  // Sets the description of a channel. An empty description clears it.
  async function setChannelDescription(id: string, description: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_SET_DESCRIPTION, { id, description });
    channels.value = result as ChannelInfo[];
    return result;
  }

  // Sets the name of a channel. The name is only a label - the id, the
  // storage and the local folder of the channel stay the same.
  async function setChannelName(id: string, name: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_SET_NAME, { id, name });
    channels.value = result as ChannelInfo[];
    return result;
  }

  // Leaves a reader channel. The channel is removed from this machine; the
  // local copy of the content is only deleted when the user asks for it.
  async function leaveChannel(id: string, deleteLocalData = false) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_LEAVE, { id, deleteLocalData });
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

  async function deleteFile(id: string, filePath: string) {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    return await electron.ipcRenderer.invoke(IPC_CHANNELS.FILE_DELETE, { channelId: id, filePath });
  }

  async function getChannelInfo(id: string, limit?: number): Promise<ChannelInfo | null> {
    const electron = getElectron();
    if (!electron) return null;
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_INFO, { id, limit });
    return (result as ChannelInfo) ?? null;
  }

  // Opens the local folder or the local channel storage in the file manager.
  async function openChannelFolder(id: string, target: 'local' | 'storage') {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    return await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_OPEN_FOLDER, { id, target });
  }

  // Restores the local copy of the channel content from the channel drive.
  // Only a reader can do this - the backend rejects every other role.
  async function restoreFromDrive(id: string): Promise<RestoreResult> {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_RESTORE, { id });
    return (result ?? { restored: 0, missing: 0, files: [] }) as RestoreResult;
  }

  // The version history of a channel. Only the writer of a channel has one -
  // the backend rejects every other role.
  //
  // The main process reports a failure as an error, so the result of this
  // function is always a history that was read: the type says what the
  // caller gets, not what could come back.
  async function getChannelVersions(id: string, limit?: number): Promise<ChannelVersionsResult> {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_GET_VERSIONS, { id, limit });
    const versions = result as ChannelVersionsResult;
    if (!versions || versions.ok !== true) {
      throw new Error((versions && versions.error) || t('history.error.read'));
    }
    return versions;
  }

  // Shows what a rollback to a version would change, without changing it.
  async function previewChannelTruncate(id: string, version: number): Promise<TruncatePreview> {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_PREVIEW_TRUNCATE, { id, version });
    return result as TruncatePreview;
  }

  // Rolls the channel back to an older version. Everything that was written
  // after that version is gone - for the writer and for every reader.
  async function truncateChannel(id: string, version: number): Promise<TruncateResult> {
    const electron = getElectron();
    if (!electron) throw new Error('IPC not available');
    const result = await electron.ipcRenderer.invoke(IPC_CHANNELS.CHANNEL_TRUNCATE, { id, version });
    return result as TruncateResult;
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
    setChannelDescription,
    setChannelName,
    leaveChannel,
    deleteChannel,
    startChannel,
    stopChannel,
    addFile,
    deleteFile,
    getChannelInfo,
    openChannelFolder,
    restoreFromDrive,
    getChannelVersions,
    previewChannelTruncate,
    truncateChannel,
    listenStatus,
  };
});