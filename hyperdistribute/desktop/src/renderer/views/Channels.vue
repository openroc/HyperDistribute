<!-- desktop/src/renderer/views/Channels.vue -->

<template>
  <div class="container-fluid p-4">
    <!-- Toast -->
    <div class="toast-container position-fixed top-0 end-0 p-3" style="z-index:99999">
      <div id="appToast" class="toast" role="alert">
        <div class="d-flex align-items-center px-3 py-2">
          <div id="toastContent" class="w-100"></div>
          <button type="button" class="btn-close btn-close-white ms-2" data-bs-dismiss="toast"></button>
        </div>
      </div>
    </div>

    <div class="d-flex justify-content-between align-items-center mb-4">
      <h2>Channels</h2>
      <div>
        <button class="btn btn-primary me-2" data-bs-toggle="modal" data-bs-target="#createModal">
          <i class="bi bi-plus-circle"></i> Create Channel
        </button>
        <button class="btn btn-info" data-bs-toggle="modal" data-bs-target="#joinModal">
          <i class="bi bi-box-arrow-in-right"></i> Join Channel
        </button>
      </div>
    </div>

    <!-- Channel Table -->
    <table class="table table-dark table-striped">
      <thead>
        <tr>
          <th>Name</th>
          <th>Role</th>
          <th>Status</th>
          <th>Size</th>
          <th>Version</th>
          <th>Peers</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="ch in store.channels" :key="ch.id">
          <td>{{ ch.name }}</td>
          <td>
            <span :class="['badge', ch.role === 'writer' ? 'bg-success' : 'bg-info']">
              {{ ch.role }}
            </span>
          </td>
          <td>
            <span :class="['badge', statusClass(ch.status)]">{{ ch.status }}</span>
          </td>
          <td>{{ formatSize(ch.size) }}</td>
          <td>{{ ch.version }}</td>
          <td>{{ ch.peers }}</td>
          <td>
            <div class="btn-group btn-group-sm">
              <button v-if="ch.status === 'stopped'" class="btn btn-success" @click="startChannel(ch)">Start</button>
              <button v-else class="btn btn-warning" @click="stopChannel(ch)">Stop</button>
              <button v-if="ch.role === 'reader'" class="btn btn-danger" @click="confirmLeave(ch)">Leave</button>
              <button class="btn btn-outline-info btn-sm" @click="showChannelInfo(ch)">Info</button>
              <button class="btn btn-outline-danger btn-sm" @click="confirmDelete(ch)">Delete</button>
            </div>
          </td>
        </tr>
        <tr v-if="store.channels.length === 0">
          <td colspan="7" class="text-center text-muted">No channels yet. Create or join one.</td>
        </tr>
      </tbody>
    </table>

    <!-- Create Modal -->
    <div class="modal fade" id="createModal" tabindex="-1">
      <div class="modal-dialog">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">Create Channel</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label">Channel Name</label>
              <input v-model="newChannel.name" type="text" class="form-control" placeholder="my-channel">
            </div>
            <div class="mb-3">
              <label class="form-label">Local Data Folder</label>
              <div class="input-group">
                <input v-model="newChannel.localDataFolder" type="text" class="form-control" placeholder="Leave empty for default or click Browse">
                <button class="btn btn-outline-secondary" type="button" @click="browseFolder('create')" title="Browse">
                  <i class="bi bi-folder2-open"></i>
                </button>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-primary" @click="createChannel">Create</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Join Modal -->
    <div class="modal fade" id="joinModal" tabindex="-1">
      <div class="modal-dialog">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">Join Channel</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label">Channel ID</label>
              <input v-model="joinChannelId" type="text" class="form-control" placeholder="asd8fua9sdfadf...">
            </div>
            <div class="mb-3">
              <label class="form-label">Local Data Folder</label>
              <div class="input-group">
                <input v-model="joinLocalFolder" type="text" class="form-control" placeholder="Directory for synchronized data">
                <button class="btn btn-outline-secondary" type="button" @click="browseFolder('join')" title="Browse">
                  <i class="bi bi-folder2-open"></i>
                </button>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-primary" @click="joinChannel">Join</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Info Modal -->
    <div class="modal fade" id="infoModal" tabindex="-1">
      <div class="modal-dialog modal-lg">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">
              Channel Info
              <span v-if="channelInfoData" class="fs-6 fw-normal text-muted ms-2">{{ channelInfoData.name }}</span>
            </h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div v-if="infoLoading" class="text-center py-4 text-muted">
              <div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div>
              Loading channel information...
            </div>
            <div v-else-if="infoError" class="alert alert-danger mb-0">{{ infoError }}</div>
            <template v-else-if="channelInfoData">
              <div class="mb-3">
                <span class="badge me-2" :class="channelInfoData.role === 'writer' ? 'bg-success' : 'bg-info'">
                  {{ channelInfoData.role }}
                </span>
                <span class="badge" :class="statusClass(channelInfoData.status)">{{ channelInfoData.status }}</span>
              </div>

              <!-- Channel ID: the only way to invite somebody into this channel. -->
              <div class="mb-3">
                <div class="d-flex justify-content-between align-items-start gap-2">
                  <div class="me-2">
                    <div class="text-muted small">Channel ID</div>
                    <code class="text-break d-block">{{ channelInfoData.id }}</code>
                  </div>
                  <button class="btn btn-sm btn-outline-secondary text-nowrap" @click="copyToClipboard(channelInfoData.id, 'Channel ID')">
                    <i class="bi bi-clipboard"></i> Copy ID
                  </button>
                </div>
                <div class="form-text">Share this ID with the peers that should join this channel.</div>
              </div>

              <div class="row g-2 mb-3">
                <div class="col-6 col-md-3">
                  <div class="text-muted small">Local size</div>
                  <div>{{ formatSize(channelInfoData.size) }}</div>
                </div>
                <div class="col-6 col-md-3">
                  <div class="text-muted small">Uptime</div>
                  <div>{{ formatUptime(channelInfoData.time) }}</div>
                </div>
                <div class="col-6 col-md-3">
                  <div class="text-muted small">Drive version</div>
                  <div>{{ channelInfoData.running ? channelInfoData.version : '—' }}</div>
                </div>
                <div class="col-6 col-md-3">
                  <div class="text-muted small">Peers</div>
                  <div>{{ channelInfoData.running ? channelInfoData.peers : '—' }}</div>
                </div>
              </div>

              <div class="mb-3">
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <div class="text-muted small">Local folder (this device)</div>
                  <div class="btn-group btn-group-sm">
                    <button class="btn btn-outline-secondary" :disabled="!channelInfoData.localDataFolder" @click="openFolder('local')">Open</button>
                    <button class="btn btn-outline-secondary" :disabled="!channelInfoData.localDataFolder" @click="copyToClipboard(channelInfoData.localDataFolder, 'Folder path')">Copy</button>
                  </div>
                </div>
                <code class="text-break d-block small">{{ channelInfoData.localDataFolder || '—' }}</code>
              </div>

              <div class="mb-3">
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <div class="text-muted small">Local channel storage (copy of the channel data on this device)</div>
                  <div class="btn-group btn-group-sm">
                    <button class="btn btn-outline-secondary" :disabled="!channelInfoData.storage" @click="openFolder('storage')">Open</button>
                    <button class="btn btn-outline-secondary" :disabled="!channelInfoData.storage" @click="copyToClipboard(channelInfoData.storage, 'Storage path')">Copy</button>
                  </div>
                </div>
                <code class="text-break d-block small">{{ channelInfoData.storage || '—' }}</code>
              </div>

              <hr />

              <!-- The shared content of the channel (the drive). -->
              <div class="d-flex justify-content-between align-items-center mb-1">
                <strong>Shared content (channel drive)</strong>
                <span class="text-muted small">
                  {{ channelInfoData.driveFileCount !== null && channelInfoData.driveFileCount !== undefined
                      ? `${channelInfoData.driveFileCount} entries`
                      : (channelInfoData.driveScanFailed ? 'could not be read' : 'drive not available') }}
                </span>
              </div>
              <ul v-if="channelInfoData.driveFiles && channelInfoData.driveFiles.length" class="list-group mb-1" style="max-height:180px;overflow-y:auto">
                <li v-for="(entry, idx) in channelInfoData.driveFiles" :key="'drive-' + idx"
                    class="list-group-item d-flex justify-content-between align-items-center py-1">
                  <span class="text-break me-2">{{ entry.name }}{{ entry.isDir ? '/' : '' }}</span>
                  <span class="text-muted small text-nowrap">{{ entry.size === null || entry.size === undefined ? '' : formatBytes(entry.size) }}</span>
                </li>
              </ul>
              <p v-else class="text-muted small mb-1">
                {{ channelInfoData.driveScanFailed
                    ? 'The channel drive could not be read completely - the ownership of the local files cannot be shown.'
                    : (channelInfoData.driveFileCount === null || channelInfoData.driveFileCount === undefined
                        ? 'The drive is only available while the channel is running.'
                        : 'The channel drive is empty.') }}
              </p>
              <p v-if="channelInfoData.driveFileCountTruncated" class="text-muted small mb-1">
                Showing the first {{ channelInfoData.driveFiles?.length ?? 0 }} of {{ channelInfoData.driveFileCount }} entries.
              </p>

              <hr />

              <!-- The local folder: the files the user can rename and delete. -->
              <div class="d-flex justify-content-between align-items-center mb-1 gap-2">
                <strong>Local files on this device ({{ channelInfoData.fileCount ?? 0 }})</strong>
                <input v-model="fileFilter" class="form-control form-control-sm w-auto" placeholder="Filter files" aria-label="Filter files">
              </div>
              <p class="text-muted small">
                <template v-if="channelInfoData.role === 'writer'">
                  The writer uploads every file of this folder into the channel. Deleting a shared file removes it from the
                  channel - for this device and for every peer that syncs it.
                </template>
                <template v-else>
                  A reader downloads the channel content into this folder. Local changes are never shared and are overwritten
                  by the next sync.
                </template>
              </p>
              <ul v-if="filteredLocalFiles.length" class="list-group" style="max-height:220px;overflow-y:auto">
                <li v-for="(file, idx) in filteredLocalFiles" :key="idx" class="list-group-item d-flex justify-content-between align-items-center py-1">
                  <div v-if="renamingFile?.oldName === file.name" class="d-flex align-items-center w-100">
                    <input v-model="renamingFile.name" type="text" class="form-control form-control-sm me-2" @keyup.enter="finishRename" @keyup.escape="cancelRename">
                    <button class="btn btn-success btn-sm me-1" @click="finishRename"><i class="bi bi-check"></i></button>
                    <button class="btn btn-secondary btn-sm" @click="cancelRename"><i class="bi bi-x"></i></button>
                  </div>
                  <template v-else>
                    <div class="me-2 text-break">
                      {{ file.name }}{{ file.isDir ? '/' : '' }}
                      <span v-if="shareState(file) === 'shared'" class="badge bg-info ms-1" title="Part of the shared channel content">shared</span>
                      <span v-else-if="shareState(file) === 'local'" class="badge bg-secondary ms-1" title="Only on this device">local</span>
                      <span v-else class="badge bg-light text-muted border ms-1" title="The channel is stopped - it cannot be told whether this file belongs to the channel">unknown</span>
                      <span v-if="!file.isDir" class="text-muted small ms-1">{{ formatBytes(file.size) }}</span>
                    </div>
                    <div class="btn-group btn-group-sm">
                      <button v-if="!file.isDir" class="btn btn-outline-primary btn-sm" @click="startRename(file)"
                              :disabled="isRenameBlocked(file)" :title="isRenameBlocked(file) ? 'A reader cannot rename a file that belongs to the channel - the next sync restores the original name.' : 'Rename'">
                        <i class="bi bi-pencil"></i>
                      </button>
                      <button class="btn btn-outline-danger btn-sm" @click="confirmDeleteFile(file)" :title="deleteHint(file)">
                        <i class="bi bi-trash"></i>
                      </button>
                    </div>
                  </template>
                </li>
              </ul>
              <p v-else class="text-muted small mb-1">
                {{ fileFilter ? 'No file matches the filter.' : 'This folder is empty.' }}
              </p>
              <p v-if="channelInfoData.fileCountTruncated" class="text-muted small mb-1">
                Showing the first {{ channelInfoData.files?.length ?? 0 }} of {{ channelInfoData.fileCount }} entries.
                <button class="btn btn-link btn-sm p-0 align-baseline" @click="loadMoreFiles">Load more</button>
              </p>
            </template>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" :disabled="infoLoading" @click="refreshChannelInfo">
              <i class="bi bi-arrow-clockwise"></i> Refresh
            </button>
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Close</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Modal, Toast } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';

const store = useChannelStore();
const showCreateModal = ref(false);
const showJoinModal = ref(false);
const newChannel = ref({ name: '', localDataFolder: '' });
const joinChannelId = ref('');
const joinLocalFolder = ref('');
const channelInfoData = ref<ChannelInfo | null>(null);
const infoLoading = ref(false);
const infoError = ref('');
const fileFilter = ref('');
// How many entries of a listing are requested from the backend. The backend
// caps it (100 by default, 1000 at most).
const infoLimit = ref(100);

// Track cleanup functions
const openModals: HTMLElement[] = [];
let listenStatusCleanup: (() => void) | null = null;
// A single bootstrap instance is enough - creating a new one for every open
// would pile up listeners on the same element.
let infoModal: Modal | null = null;
let infoRefreshTimer: number | null = null;

onMounted(() => {
  store.fetchChannels();
  listenStatusCleanup = store.listenStatus();
  const infoModalEl = document.getElementById('infoModal');
  if (infoModalEl) {
    infoModalEl.addEventListener('hidden.bs.modal', () => {
      stopInfoRefresh();
      renamingFile.value = null;
    });
  }
});

onUnmounted(() => {
  // Cleanup status listener
  if (listenStatusCleanup) {
    listenStatusCleanup();
    listenStatusCleanup = null;
  }
  stopInfoRefresh();
  // Cleanup any open modals on component unmount
  openModals.forEach(modalEl => {
    if (modalEl && modalEl.parentNode) {
      modalEl.remove();
    }
  });
  openModals.length = 0;
});

function escapeHtml(str: string): string {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function browseFolder(mode: 'create' | 'join') {
  const electron = (window as any).electron;
  if (!electron?.ipcRenderer) return;
  try {
    const folder = await electron.ipcRenderer.invoke('dialog:selectFolder');
    if (folder) {
      if (mode === 'create') {
        newChannel.value.localDataFolder = folder;
      } else {
        joinLocalFolder.value = folder;
      }
    }
  } catch (err) {
    showToast('Failed to select folder: ' + err, true);
  }
}

function showToast(message: string, isError = false) {
  const toastEl = document.getElementById('appToast');
  if (!toastEl) return;
  const content = document.getElementById('toastContent');
  if (content) {
    content.textContent = message;
    content.className = isError ? 'text-danger w-100' : 'text-success w-100';
  }
  const toast = new Toast(toastEl, { delay: 5000 });
  toast.show();
}

// Every confirmation dialog gets its own id - a fixed id would produce
// duplicate ids in the document as soon as two dialogs exist.
let confirmModalCounter = 0;

function confirmAction(title: string, message: string, onConfirm: () => void) {
  const safeTitle = escapeHtml(title);
  // Newlines are kept as line breaks - without them the whole message would
  // collapse into a single line.
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
  const modalId = `confirmModal-${++confirmModalCounter}`;
  const modalHtml = `
    <div class="modal fade" id="${modalId}" tabindex="-1">
      <div class="modal-dialog modal-sm">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">${safeTitle}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <p>${safeMessage}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-danger" id="${modalId}-yes">Confirm</button>
          </div>
        </div>
      </div>
    </div>
  `;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = modalHtml;
  const modalEl = wrapper.firstElementChild as HTMLElement;
  document.body.appendChild(modalEl);
  openModals.push(modalEl);
  const modal = new Modal(modalEl);
  const yesBtn = modalEl.querySelector(`#${modalId}-yes`) as HTMLButtonElement;
  yesBtn.addEventListener('click', () => {
    modal.hide();
    onConfirm();
  });
  modalEl.addEventListener('hidden.bs.modal', () => {
    if (modalEl.parentNode) document.body.removeChild(modalEl);
    const idx = openModals.indexOf(modalEl);
    if (idx > -1) openModals.splice(idx, 1);
  });
  modal.show();
}

function statusClass(status: string) {
  const map: Record<string, string> = {
    running: 'bg-success',
    stopped: 'bg-secondary',
    starting: 'bg-warning text-dark',
    stopping: 'bg-warning text-dark',
  };
  return map[status] || 'bg-secondary';
}

function formatSize(bytes: number) {
  const n = Number(bytes) || 0;
  if (!n) return '0 MB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

// Size of a single file - the channel table shows the folder size in MB.
function formatBytes(bytes: number | null | undefined) {
  if (bytes === null || bytes === undefined) return '';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function formatUptime(minutes: number | null | undefined) {
  const m = Number(minutes) || 0;
  if (m <= 0) return '—';
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ' + (m % 60) + ' min';
  return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
}

async function createChannel() {
  if (!newChannel.value.name.trim()) {
    showToast('Channel name is required', true);
    return;
  }
  try {
    await store.createChannel(newChannel.value.name, newChannel.value.localDataFolder || undefined);
    showToast('Channel created successfully!');
    // Only close this dialog - a global "click every dismiss button" would also
    // close the channel info dialog that happens to be open.
    document.querySelector('#createModal [data-bs-dismiss="modal"]')?.click();
    newChannel.value = { name: '', localDataFolder: '' };
  } catch (err) {
    showToast('Failed to create channel: ' + err, true);
  }
}

async function joinChannel() {
  if (!joinChannelId.value.trim() || !joinLocalFolder.value.trim()) {
    showToast('Channel ID and Local Folder are required', true);
    return;
  }
  try {
    await store.joinChannel(joinChannelId.value, joinLocalFolder.value);
    showToast('Channel joined successfully!');
    document.querySelector('#joinModal [data-bs-dismiss="modal"]')?.click();
    joinChannelId.value = '';
    joinLocalFolder.value = '';
  } catch (err) {
    showToast('Failed to join channel: ' + err, true);
  }
}

async function startChannel(ch: ChannelInfo) {
  try {
    await store.startChannel(ch.id);
  } catch (err) {
    showToast(`Failed to start channel: ${err}`, true);
  }
}

async function stopChannel(ch: ChannelInfo) {
  try {
    await store.stopChannel(ch.id);
  } catch (err) {
    showToast(`Failed to stop channel: ${err}`, true);
  }
}

function confirmLeave(ch: ChannelInfo) {
  confirmAction('Leave Channel', `Leave channel "${ch.name}"?\nLocal synchronized data will be kept.`, async () => {
    try {
      await store.leaveChannel(ch.id);
      showToast(`Left channel "${ch.name}"`);
    } catch (err) {
      showToast('Failed to leave channel: ' + err, true);
    }
  });
}

function confirmDelete(ch: ChannelInfo) {
  confirmAction('Delete Channel', `Delete channel "${ch.name}"?\nThis will remove all hyperdrive storage data.`, async () => {
    try {
      await store.deleteChannel(ch.id);
      showToast(`Deleted channel "${ch.name}"`);
    } catch (err) {
      showToast('Failed to delete channel: ' + err, true);
    }
  });
}

// File rename and delete
const renamingFile = ref<{ name: string, oldName: string } | null>(null);
const deleteConfirmFile = ref<{ name: string } | null>(null);

// Names of the entries that are part of the shared channel content. The local
// folder of a reader can also contain files that were never shared - those
// must not be presented as channel content.
const sharedNames = computed(() => {
  const names = new Set<string>();
  for (const entry of channelInfoData.value?.driveFiles ?? []) {
    names.add(normalizeEntryName(entry.name));
  }
  return names;
});

const filteredLocalFiles = computed(() => {
  const files = channelInfoData.value?.files ?? [];
  const filter = fileFilter.value.trim().toLowerCase();
  if (!filter) return files;
  return files.filter(f => f.name.toLowerCase().includes(filter));
});

function normalizeEntryName(name: string) {
  const withoutSlash = name.startsWith('/') ? name.slice(1) : name;
  return withoutSlash.endsWith('/') ? withoutSlash.slice(0, -1) : withoutSlash;
}

// Is the drive of the channel available? If the channel is stopped there is
// no drive, and then it simply cannot be told which files belong to the
// channel - the UI must not claim that they are local only.
function isDriveAvailable(): boolean {
  const count = channelInfoData.value?.driveFileCount;
  return count !== null && count !== undefined;
}

// A local file is "shared" when the channel drive contains an entry with the
// same name. A directory is shared when the drive contains entries below it.
// The result is 'unknown' when the drive is not available.
function shareState(file: { name: string, isDir?: boolean, shared?: boolean }): 'shared' | 'local' | 'unknown' {
  // The backend marks every local file as shared or local - it knows the
  // names of all shared entries, even the ones that are not part of the
  // (truncated) listing that is shown here.
  if (typeof file.shared === 'boolean') return file.shared ? 'shared' : 'local';
  if (!isDriveAvailable()) return 'unknown';
  const name = normalizeEntryName(file.name);
  if (sharedNames.value.has(name)) return 'shared';
  if (file.isDir || file.name.endsWith('/')) {
    const prefix = name + '/';
    for (const entry of channelInfoData.value?.driveFiles ?? []) {
      if (normalizeEntryName(entry.name).startsWith(prefix)) return 'shared';
    }
  }
  return 'local';
}

function isSharedFile(file: { name: string, isDir?: boolean, shared?: boolean }): boolean {
  return shareState(file) === 'shared';
}

// A reader must not rename a file that belongs to the channel: the next sync
// restores the original name, so the rename would silently disappear.
function isRenameBlocked(file: { name: string }): boolean {
  return channelInfoData.value?.role === 'reader' && isSharedFile(file);
}

function deleteHint(file: { name: string }): string {
  const role = channelInfoData.value?.role;
  const shared = isSharedFile(file);
  if (role === 'writer' && shared) {
    return 'Deletes the file from the channel - every peer that syncs this channel loses it as well.';
  }
  if (role === 'reader' && shared) {
    return 'Removes only the local copy. The file belongs to the channel and comes back with the next sync.';
  }
  return 'Removes only the local copy on this device.';
}

async function showChannelInfo(ch: ChannelInfo) {
  channelInfoData.value = null;
  infoError.value = '';
  infoLoading.value = true;
  fileFilter.value = '';
  infoLimit.value = 100;
  renamingFile.value = null;

  // The dialog opens right away and shows a spinner - the listing of the
  // local folder and of the drive can take a moment.
  const modalEl = document.getElementById('infoModal');
  if (modalEl) {
    if (!infoModal) infoModal = new Modal(modalEl);
    infoModal.show();
    startInfoRefresh();
  }

  try {
    await loadChannelInfo(ch.id);
  } catch (err) {
    infoError.value = 'Could not load the channel information: ' + ((err as Error)?.message || err);
  } finally {
    infoLoading.value = false;
  }
}

async function loadChannelInfo(id: string) {
  const fullInfo = await store.getChannelInfo(id, infoLimit.value);
  if (!fullInfo) {
    // The channel does not exist (anymore) - do not open an empty dialog.
    channelInfoData.value = null;
    infoError.value = 'This channel does not exist any more.';
    return;
  }
  channelInfoData.value = fullInfo;
}

async function refreshChannelInfo() {
  if (!channelInfoData.value) return;
  try {
    await loadChannelInfo(channelInfoData.value.id);
  } catch (err) {
    showToast('Refresh failed: ' + ((err as Error)?.message || err), true);
  }
}

async function loadMoreFiles() {
  if (!channelInfoData.value) return;
  if (infoLimit.value >= 1000) return;
  infoLimit.value += 100;
  await refreshChannelInfo();
}

function startInfoRefresh() {
  stopInfoRefresh();
  infoRefreshTimer = window.setInterval(() => {
    // Never overwrite the state while the user is renaming a file.
    if (infoLoading.value || renamingFile.value) return;
    if (!channelInfoData.value) return;
    loadChannelInfo(channelInfoData.value.id).catch(() => {});
  }, 5000);
}

function stopInfoRefresh() {
  if (infoRefreshTimer !== null) {
    clearInterval(infoRefreshTimer);
    infoRefreshTimer = null;
  }
}

async function copyToClipboard(text: string, label: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied to the clipboard`);
  } catch (err) {
    showToast('Could not copy: ' + ((err as Error)?.message || err), true);
  }
}

async function openFolder(target: 'local' | 'storage') {
  if (!channelInfoData.value) return;
  try {
    await store.openChannelFolder(channelInfoData.value.id, target);
  } catch (err) {
    showToast('Could not open the folder: ' + ((err as Error)?.message || err), true);
  }
}

function startRename(file: { name: string, isDir?: boolean }) {
  renamingFile.value = { name: file.name, oldName: file.name };
}

async function finishRename() {
  if (!renamingFile.value || !channelInfoData.value) return;
  const oldPath = renamingFile.value.oldName;
  const newPath = renamingFile.value.name;
  if (oldPath === newPath) {
    renamingFile.value = null;
    return;
  }
  try {
    await store.renameFile(channelInfoData.value.id, oldPath, newPath);
    renamingFile.value = null;
    await refreshChannelInfo();
    showToast(`${oldPath} renamed to ${newPath}`);
  } catch (err) {
    showToast('Rename failed: ' + err, true);
  }
}

function cancelRename() {
  renamingFile.value = null;
}

async function confirmDeleteFile(file: { name: string, isDir?: boolean }) {
  const isDir = file.isDir || file.name.endsWith('/');
  const action = isDir ? 'delete folder' : 'delete file';
  confirmAction('Delete ' + action, `Are you sure you want to delete "${file.name}"?\n\n${deleteHint(file)}`, async () => {
    if (!channelInfoData.value) return;
    try {
      await store.deleteFile(channelInfoData.value.id, file.name.replace(/\/$/, ''));
      await refreshChannelInfo();
      showToast(`${file.name} deleted`);
    } catch (err) {
      showToast('Delete failed: ' + err, true);
    }
  });
}
</script>
