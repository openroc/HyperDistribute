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
      <div class="modal-dialog">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">Channel Info</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <p><strong>Name:</strong> {{ channelInfoData?.name }}</p>
            <p><strong>ID:</strong> <code>{{ channelInfoData?.id }}</code></p>
            <p><strong>Role:</strong> {{ channelInfoData?.role }}</p>
            <p><strong>Status:</strong> {{ channelInfoData?.status }}</p>
            <p><strong>Storage:</strong> {{ channelInfoData?.storage }}</p>
            <p><strong>Local Data:</strong> {{ channelInfoData?.localDataFolder }}</p>
            <p><strong>Version:</strong> {{ channelInfoData?.version }}</p>
            <p><strong>Peers:</strong> {{ channelInfoData?.peers }}</p>
            <div v-if="channelInfoData?.files?.length" class="mt-3">
              <p>
                <strong>Local files ({{ channelInfoData.fileCount ?? channelInfoData.files.length }}):</strong>
                <span v-if="channelInfoData.fileCountTruncated" class="text-muted">
                  (showing the first {{ channelInfoData.files.length }})
                </span>
              </p>
              <p v-if="channelInfoData.driveFileCount !== null && channelInfoData.driveFileCount !== undefined" class="text-muted mb-1">
                Channel entries in drive: {{ channelInfoData.driveFileCount }}
              </p>
              <ul class="list-group" style="max-height:200px;overflow-y:auto">
                <li v-for="(file, idx) in channelInfoData.files" :key="idx" class="list-group-item d-flex justify-content-between align-items-center py-1">
                  <div v-if="renamingFile?.oldName === file.name" class="d-flex align-items-center w-100">
                    <input v-model="renamingFile.name" type="text" class="form-control form-control-sm me-2" @keyup.enter="finishRename" @keyup.escape="cancelRename">
                    <button class="btn btn-success btn-sm me-1" @click="finishRename"><i class="bi bi-check"></i></button>
                    <button class="btn btn-secondary btn-sm" @click="cancelRename"><i class="bi bi-x"></i></button>
                  </div>
                  <template v-else>
                    <span class="text-break">{{ file.name }}{{ file.isDir ? '/' : '' }}</span>
                    <div class="btn-group btn-group-sm">
                      <button v-if="!file.isDir" class="btn btn-outline-primary btn-sm" @click="startRename(file)" title="Rename">
                        <i class="bi bi-pencil"></i>
                      </button>
                      <button class="btn btn-outline-danger btn-sm" @click="confirmDeleteFile(file)" title="Delete">
                        <i class="bi bi-trash"></i>
                      </button>
                    </div>
                  </template>
                </li>
              </ul>
            </div>
            <p v-else class="mt-3 text-muted">No files in this channel</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Close</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { Modal, Toast } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';

const store = useChannelStore();
const showCreateModal = ref(false);
const showJoinModal = ref(false);
const newChannel = ref({ name: '', localDataFolder: '' });
const joinChannelId = ref('');
const joinLocalFolder = ref('');
const channelInfoData = ref<ChannelInfo | null>(null);

// Track cleanup functions
const openModals: HTMLElement[] = [];
let listenStatusCleanup: (() => void) | null = null;

onMounted(() => {
  store.fetchChannels();
  listenStatusCleanup = store.listenStatus();
});

onUnmounted(() => {
  // Cleanup status listener
  if (listenStatusCleanup) {
    listenStatusCleanup();
    listenStatusCleanup = null;
  }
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

function confirmAction(title: string, message: string, onConfirm: () => void) {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const modalHtml = `
    <div class="modal fade" id="confirmModal" tabindex="-1">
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
            <button type="button" class="btn btn-danger" id="confirmYesBtn">Confirm</button>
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
  const yesBtn = modalEl.querySelector('#confirmYesBtn') as HTMLButtonElement;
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
  if (!bytes) return '0 MB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

async function createChannel() {
  if (!newChannel.value.name.trim()) {
    showToast('Channel name is required', true);
    return;
  }
  try {
    await store.createChannel(newChannel.value.name, newChannel.value.localDataFolder || undefined);
    showToast('Channel created successfully!');
    document.querySelectorAll('[data-bs-dismiss="modal"]').forEach(el => el.click());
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
    document.querySelectorAll('[data-bs-dismiss="modal"]').forEach(el => el.click());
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

async function showChannelInfo(ch: ChannelInfo) {
  try {
    const fullInfo = await store.getChannelInfo(ch.id);
    channelInfoData.value = fullInfo;
  } catch {
    channelInfoData.value = ch;
  }
  const modalEl = document.getElementById('infoModal');
  if (modalEl) {
    const modal = new Modal(modalEl);
    modal.show();
  }
}

// File rename and delete
const renamingFile = ref<{ name: string, oldName: string } | null>(null);
const deleteConfirmFile = ref<{ name: string } | null>(null);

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
  confirmAction('Delete ' + action, `Are you sure you want to delete "${file.name}"?`, async () => {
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

async function refreshChannelInfo() {
  if (!channelInfoData.value) return;
  const fullInfo = await store.getChannelInfo(channelInfoData.value.id);
  channelInfoData.value = fullInfo;
}
</script>
