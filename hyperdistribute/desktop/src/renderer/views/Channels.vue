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

    <!-- Info Modal - full screen: the content of the channel is the main
         thing to show, not a small dialog in the middle of the window. -->
    <div class="modal fade" id="infoModal" tabindex="-1">
      <div class="modal-dialog modal-fullscreen">
        <div class="modal-content">
          <div class="modal-header align-items-center">
            <h5 class="modal-title d-flex align-items-center gap-2 flex-wrap">
              <i class="bi bi-hdd-network"></i>
              Channel Info
              <span v-if="channelInfoData" class="fs-6 fw-normal text-muted">{{ channelInfoData.name }}</span>
              <span v-if="channelInfoData" class="badge" :class="channelInfoData.role === 'writer' ? 'bg-success' : 'bg-info'">
                {{ channelInfoData.role }}
              </span>
              <span v-if="channelInfoData" class="badge" :class="statusClass(channelInfoData.status)">{{ channelInfoData.status }}</span>
            </h5>
            <div v-if="channelInfoData" class="d-flex gap-3 flex-wrap ms-3 me-auto small">
              <span><span class="text-muted">Local size</span> <strong>{{ formatSize(channelInfoData.size) }}</strong></span>
              <span><span class="text-muted">Uptime</span> <strong>{{ formatUptime(channelInfoData.time) }}</strong></span>
              <span><span class="text-muted">Drive version</span> <strong>{{ channelInfoData.running ? channelInfoData.version : '—' }}</strong></span>
              <span><span class="text-muted">Peers</span> <strong>{{ channelInfoData.running ? channelInfoData.peers : '—' }}</strong></span>
            </div>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body info-body">
            <div v-if="infoLoading" class="text-center py-4 text-muted">
              <div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div>
              Loading channel information...
            </div>
            <div v-else-if="infoError" class="alert alert-danger mb-0">{{ infoError }}</div>
            <template v-else-if="channelInfoData">
              <div class="row g-3 h-100">
                <!-- Left column: the identity of the channel. -->
                <div class="col-xl-3 col-lg-4 info-side">
                  <div class="mb-3">
                    <div class="text-muted small">Channel ID</div>
                    <div class="d-flex align-items-start gap-2">
                      <code class="text-break flex-grow-1">{{ channelInfoData.id }}</code>
                      <button class="btn btn-sm btn-outline-secondary text-nowrap" @click="copyToClipboard(channelInfoData.id, 'Channel ID')">
                        <i class="bi bi-clipboard"></i> Copy ID
                      </button>
                    </div>
                    <div class="form-text">Share this ID with the peers that should join this channel.</div>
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

                  <div class="text-muted small">
                    <template v-if="channelInfoData.role === 'writer'">
                      The writer uploads every file of the local folder into the channel. Deleting a shared file removes it
                      from the channel - for this device and for every peer that syncs it.
                    </template>
                    <template v-else>
                      A reader downloads the channel content into the local folder. Local changes are never shared and are
                      overwritten by the next sync.
                    </template>
                  </div>
                </div>

                <!-- Right column: the content of the channel as a tree. -->
                <div class="col-xl-9 col-lg-8 info-content">
                  <!-- The shared content of the channel (the drive). -->
                  <div class="info-panel">
                    <div class="d-flex justify-content-between align-items-center gap-2 mb-1 flex-wrap">
                      <div class="d-flex align-items-center gap-2">
                        <strong>Shared content (channel drive)</strong>
                        <span class="badge bg-info">{{ driveCountLabel }}</span>
                      </div>
                      <div class="d-flex gap-2 align-items-center">
                        <input v-model="driveFilter" class="form-control form-control-sm" style="width: 14rem"
                               placeholder="Filter shared content" aria-label="Filter shared content">
                        <div class="btn-group btn-group-sm">
                          <button class="btn btn-outline-secondary" @click="toggleAll(driveTree, driveExpanded, true)">Expand all</button>
                          <button class="btn btn-outline-secondary" @click="toggleAll(driveTree, driveExpanded, false)">Collapse all</button>
                        </div>
                      </div>
                    </div>
                    <ul v-if="driveTree.length" class="list-unstyled tree-root mb-0" role="tree">
                      <ChannelFileTreeNode
                        v-for="node in driveTree"
                        :key="'drive-' + node.path"
                        :node="node"
                        :depth="0"
                        :expanded-paths="driveExpanded"
                        @toggle="togglePath(driveExpanded, $event)"
                      />
                    </ul>
                    <p v-else class="text-muted small mb-0">
                      {{ channelInfoData.driveScanFailed
                          ? 'The channel drive could not be read completely - the ownership of the local files cannot be shown.'
                          : (channelInfoData.driveFileCount === null || channelInfoData.driveFileCount === undefined
                              ? 'The drive is only available while the channel is running.'
                              : 'The channel drive is empty.') }}
                    </p>
                    <p v-if="channelInfoData.driveFileCountTruncated" class="text-muted small mb-0 mt-1">
                      Showing the first {{ channelInfoData.driveFiles?.length ?? 0 }} entries of the drive
                      ({{ channelInfoData.driveFileCount }} files in total).
                    </p>
                  </div>

                  <!-- The local folder of this device. -->
                  <div class="info-panel">
                    <div class="d-flex justify-content-between align-items-center gap-2 mb-1 flex-wrap">
                      <div class="d-flex align-items-center gap-2">
                        <strong>Local files on this device</strong>
                        <span class="badge bg-secondary">{{ localCountLabel }}</span>
                      </div>
                      <div class="d-flex gap-2 align-items-center">
                        <input v-model="fileFilter" class="form-control form-control-sm" style="width: 14rem"
                               placeholder="Filter local files" aria-label="Filter local files">
                        <div class="btn-group btn-group-sm">
                          <button class="btn btn-outline-secondary" @click="toggleAll(localTree, localExpanded, true)">Expand all</button>
                          <button class="btn btn-outline-secondary" @click="toggleAll(localTree, localExpanded, false)">Collapse all</button>
                        </div>
                      </div>
                    </div>
                    <ul v-if="localTree.length" class="list-unstyled tree-root mb-0" role="tree">
                      <ChannelFileTreeNode
                        v-for="node in localTree"
                        :key="'local-' + node.path"
                        :node="node"
                        :depth="0"
                        :expanded-paths="localExpanded"
                        deletable
                        show-ownership
                        :delete-title="deleteHint(node)"
                        @toggle="togglePath(localExpanded, $event)"
                        @delete="confirmDeleteFile"
                      />
                    </ul>
                    <p v-else class="text-muted small mb-0">
                      {{ fileFilter ? 'No file matches the filter.' : 'This folder is empty.' }}
                    </p>
                    <p v-if="channelInfoData.fileCountTruncated" class="text-muted small mb-0 mt-1">
                      Showing the first {{ channelInfoData.files?.length ?? 0 }} of {{ channelInfoData.fileCount }} entries
                      ({{ channelInfoData.localFileCount }} files in total).
                      <button class="btn btn-link btn-sm p-0 align-baseline" @click="loadMoreFiles">Load more</button>
                    </p>
                  </div>
                </div>
              </div>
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
import { ref, computed, reactive, watch, onMounted, onUnmounted } from 'vue';
import { Modal, Toast } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';
import ChannelFileTreeNode from '../components/ChannelFileTreeNode.vue';
import { buildFileTree, filterTreeEntries, countTree, resolveOwnership, type FileTreeNode } from '../lib/fileTree';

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
const driveFilter = ref('');
// The folders that are open. Both sets are reactive, so the tree can be
// rebuilt every few seconds without losing the state.
const localExpanded = reactive(new Set<string>());
const driveExpanded = reactive(new Set<string>());
// The folders that were already known - only a really new folder is opened
// automatically, a folder the user closed stays closed.
const localKnownFolders = new Set<string>();
const driveKnownFolders = new Set<string>();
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

// ---------------------------------------------------------------------------
// The two file trees of the dialog
// ---------------------------------------------------------------------------

// The flat listings that the backend reports.
const localEntries = computed(() => channelInfoData.value?.files ?? []);
const driveEntries = computed(() => channelInfoData.value?.driveFiles ?? []);

// The trees. The filter runs on the flat entries, so the folders of a
// matching file stay in the tree.
const localTree = computed<FileTreeNode[]>(() =>
  buildFileTree(filterTreeEntries(localEntries.value, fileFilter.value)));
const driveTree = computed<FileTreeNode[]>(() =>
  buildFileTree(filterTreeEntries(driveEntries.value, driveFilter.value)));

// The labels with the counts. Without a filter they are the real numbers of
// the channel, with a filter they describe what is shown.
const localCountLabel = computed(() => {
  const info = channelInfoData.value;
  if (!info) return '0 files';
  const counts = countTree(localTree.value);
  if (fileFilter.value.trim()) {
    return `${counts.fileCount} of ${info.localFileCount ?? counts.fileCount} files`;
  }
  return `${info.localFileCount ?? counts.fileCount} files, ${info.localDirCount ?? counts.dirCount} folders`;
});

const driveCountLabel = computed(() => {
  const info = channelInfoData.value;
  if (!info) return '—';
  if (info.driveFileCount === null || info.driveFileCount === undefined) {
    return info.driveScanFailed ? 'could not be read' : 'drive not available';
  }
  const counts = countTree(driveTree.value);
  if (driveFilter.value.trim()) {
    return `${counts.fileCount} of ${info.driveFileCount} files`;
  }
  return `${info.driveFileCount} files, ${info.driveDirCount ?? counts.dirCount} folders`;
});

// Opens or closes one folder.
function togglePath(set: Set<string>, path: string) {
  if (set.has(path)) {
    set.delete(path);
  } else {
    set.add(path);
  }
}

// Opens or closes every folder of a tree.
function toggleAll(tree: FileTreeNode[], set: Set<string>, expand: boolean) {
  const walk = (nodes: FileTreeNode[]) => {
    for (const node of nodes) {
      if (!node.isDir) continue;
      if (expand) {
        set.add(node.path);
      } else {
        set.delete(node.path);
      }
      walk(node.children);
    }
  };
  walk(tree);
}

// A folder that appears for the first time is opened - a new folder in the
// channel should be visible without a click. A folder that the user closed
// stays closed, even when the listing is rebuilt every few seconds.
function collectFolders(nodes: FileTreeNode[]): string[] {
  const paths: string[] = [];
  const walk = (list: FileTreeNode[]) => {
    for (const node of list) {
      if (!node.isDir) continue;
      paths.push(node.path);
      walk(node.children);
    }
  };
  walk(nodes);
  return paths;
}

watch(localTree, (tree) => {
  const paths = collectFolders(tree);
  for (const path of paths) {
    if (!localKnownFolders.has(path)) localExpanded.add(path);
  }
  localKnownFolders.clear();
  for (const path of paths) localKnownFolders.add(path);
});

watch(driveTree, (tree) => {
  const paths = collectFolders(tree);
  for (const path of paths) {
    if (!driveKnownFolders.has(path)) driveExpanded.add(path);
  }
  driveKnownFolders.clear();
  for (const path of paths) driveKnownFolders.add(path);
});

// What the delete button does - it depends on the role of this device and
// on the ownership of the entry.
function deleteHint(node: FileTreeNode): string {
  const role = channelInfoData.value?.role;
  const shared = resolveOwnership(node) === 'shared';
  const what = node.isDir ? 'folder' : 'file';
  // Deleting a folder removes everything inside it, so the warning has to say so.
  const inside = node.isDir ? ' and everything inside it' : '';
  if (role === 'writer' && shared) {
    // A folder is deleted with everything inside it; the peers lose the
    // content, but an empty folder can stay behind in their local copy.
    if (node.isDir) {
      return `Deletes the folder and everything inside it from the channel - every peer that syncs this channel loses the content as well.`;
    }
    return `Deletes the ${what} from the channel - every peer that syncs this channel loses it as well.`;
  }
  if (role === 'reader' && shared) {
    return `Removes only the local copy of the ${what}${inside}. It belongs to the channel and comes back with the next sync.`;
  }
  return `Removes only the local copy of the ${what}${inside} on this device.`;
}

async function showChannelInfo(ch: ChannelInfo) {
  channelInfoData.value = null;
  infoError.value = '';
  infoLoading.value = true;
  fileFilter.value = '';
  driveFilter.value = '';
  infoLimit.value = 100;
  localExpanded.clear();
  driveExpanded.clear();
  localKnownFolders.clear();
  driveKnownFolders.clear();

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
    if (infoLoading.value) return;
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

async function confirmDeleteFile(node: FileTreeNode) {
  const action = node.isDir ? 'folder' : 'file';
  const question = node.isDir
    ? `Are you sure you want to delete the folder "${node.path}" and everything inside it?`
    : `Are you sure you want to delete "${node.path}"?`;
  confirmAction('Delete ' + action, `${question}\n\n${deleteHint(node)}`, async () => {
    if (!channelInfoData.value) return;
    try {
      await store.deleteFile(channelInfoData.value.id, node.path);
      await refreshChannelInfo();
      showToast(`${node.path} deleted`);
    } catch (err) {
      showToast('Delete failed: ' + err, true);
    }
  });
}
</script>

<style scoped>
.info-body {
  overflow: auto;
}

.info-side {
  border-right: 1px solid rgba(128, 128, 128, 0.25);
  padding-right: 1rem;
}

.info-content {
  min-width: 0;
}

.info-panel {
  border: 1px solid rgba(128, 128, 128, 0.25);
  border-radius: 6px;
  padding: 0.75rem;
  margin-bottom: 1rem;
}

.info-panel:last-child {
  margin-bottom: 0;
}

.tree-root {
  max-height: 38vh;
  overflow: auto;
  margin: 0;
  padding: 0;
}
</style>
