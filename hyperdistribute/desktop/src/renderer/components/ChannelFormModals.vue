<!-- desktop/src/renderer/components/ChannelFormModals.vue -->
<!--
  The two dialogs that create a channel and join an existing one.

  Both dialogs are opened by the buttons of the page - they use the data
  attributes of Bootstrap, so they do not need a Bootstrap instance of their
  own. The component owns the input of the two dialogs and reports the
  result to the view.
-->
<template>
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
            <label class="form-label">Description</label>
            <input v-model="newChannel.description" type="text" class="form-control" :maxlength="MAX_DESCRIPTION_LENGTH" placeholder="Optional - a short note that tells this channel apart">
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
            <label class="form-label">Description</label>
            <input v-model="joinDescription" type="text" class="form-control" :maxlength="MAX_DESCRIPTION_LENGTH" placeholder="Optional - a short note that tells this channel apart">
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
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useChannelStore } from '../store/channel';
import { IPC_CHANNELS } from '../lib/api';
import { MAX_DESCRIPTION_LENGTH } from '../lib/format';
import { errorText, showToast } from '../lib/feedback';

defineOptions({ name: 'ChannelFormModals' });

const store = useChannelStore();

const newChannel = ref({ name: '', localDataFolder: '', description: '' });
const joinChannelId = ref('');
const joinLocalFolder = ref('');
const joinDescription = ref('');

// Asks the main process for a folder and puts it into the right field.
async function browseFolder(mode: 'create' | 'join') {
  const electron = (window as any).electron;
  if (!electron?.ipcRenderer) return;
  try {
    const folder = await electron.ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_FOLDER);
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

async function createChannel() {
  if (!newChannel.value.name.trim()) {
    showToast('Channel name is required', true);
    return;
  }
  try {
    await store.createChannel(
      newChannel.value.name,
      newChannel.value.localDataFolder || undefined,
      newChannel.value.description.trim() || undefined
    );
    showToast('Channel created successfully!');
    // Only close this dialog - a global "click every dismiss button" would also
    // close the channel info dialog that happens to be open.
    (document.querySelector('#createModal [data-bs-dismiss="modal"]') as HTMLElement | null)?.click();
    newChannel.value = { name: '', localDataFolder: '', description: '' };
  } catch (err) {
    showToast('Failed to create channel: ' + errorText(err), true);
  }
}

async function joinChannel() {
  if (!joinChannelId.value.trim() || !joinLocalFolder.value.trim()) {
    showToast('Channel ID and Local Folder are required', true);
    return;
  }
  try {
    await store.joinChannel(
      joinChannelId.value,
      joinLocalFolder.value,
      joinDescription.value.trim() || undefined
    );
    showToast('Channel joined successfully!');
    (document.querySelector('#joinModal [data-bs-dismiss="modal"]') as HTMLElement | null)?.click();
    joinChannelId.value = '';
    joinLocalFolder.value = '';
    joinDescription.value = '';
  } catch (err) {
    showToast('Failed to join channel: ' + errorText(err), true);
  }
}
</script>
