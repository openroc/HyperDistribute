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
          <h5 class="modal-title">{{ t('form.create.title') }}</h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <div class="mb-3">
            <label class="form-label">{{ t('form.create.name') }}</label>
            <input v-model="newChannel.name" type="text" class="form-control" :placeholder="t('form.create.namePlaceholder')">
          </div>
          <div class="mb-3">
            <label class="form-label">{{ t('form.create.description') }}</label>
            <input v-model="newChannel.description" type="text" class="form-control" :maxlength="MAX_DESCRIPTION_LENGTH" :placeholder="t('form.create.descriptionPlaceholder')">
          </div>
          <div class="mb-3">
            <label class="form-label">{{ t('form.create.folder') }}</label>
            <div class="input-group">
              <input v-model="newChannel.localDataFolder" type="text" class="form-control" :placeholder="t('form.create.folderPlaceholder')">
              <button class="btn btn-outline-secondary" type="button" @click="browseFolder('create')" :title="t('common.browse')">
                <i class="bi bi-folder2-open"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">{{ t('common.cancel') }}</button>
          <button type="button" class="btn btn-primary" @click="createChannel">{{ t('common.create') }}</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Join Modal -->
  <div class="modal fade" id="joinModal" tabindex="-1">
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title">{{ t('form.join.title') }}</h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <div class="mb-3">
            <label class="form-label">{{ t('form.join.id') }}</label>
            <input v-model="joinChannelId" type="text" class="form-control" :placeholder="t('form.join.idPlaceholder')">
          </div>
          <div class="mb-3">
            <label class="form-label">{{ t('form.join.description') }}</label>
            <input v-model="joinDescription" type="text" class="form-control" :maxlength="MAX_DESCRIPTION_LENGTH" :placeholder="t('form.join.descriptionPlaceholder')">
          </div>
          <div class="mb-3">
            <label class="form-label">{{ t('form.join.folder') }}</label>
            <div class="input-group">
              <input v-model="joinLocalFolder" type="text" class="form-control" :placeholder="t('form.join.folderPlaceholder')">
              <button class="btn btn-outline-secondary" type="button" @click="browseFolder('join')" :title="t('common.browse')">
                <i class="bi bi-folder2-open"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">{{ t('common.cancel') }}</button>
          <button type="button" class="btn btn-primary" @click="joinChannel">{{ t('common.join') }}</button>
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
import { useI18n } from '../lib/i18n';

defineOptions({ name: 'ChannelFormModals' });

const { t } = useI18n();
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
    showToast(t('toast.selectFolderFailed', { error: String(err) }), true);
  }
}

async function createChannel() {
  if (!newChannel.value.name.trim()) {
    showToast(t('toast.nameRequired'), true);
    return;
  }
  try {
    await store.createChannel(
      newChannel.value.name,
      newChannel.value.localDataFolder || undefined,
      newChannel.value.description.trim() || undefined
    );
    showToast(t('toast.created'));
    // Only close this dialog - a global "click every dismiss button" would also
    // close the channel info dialog that happens to be open.
    (document.querySelector('#createModal [data-bs-dismiss="modal"]') as HTMLElement | null)?.click();
    newChannel.value = { name: '', localDataFolder: '', description: '' };
  } catch (err) {
    showToast(t('toast.createFailed', { error: errorText(err) }), true);
  }
}

async function joinChannel() {
  if (!joinChannelId.value.trim() || !joinLocalFolder.value.trim()) {
    showToast(t('toast.idAndFolderRequired'), true);
    return;
  }
  try {
    await store.joinChannel(
      joinChannelId.value,
      joinLocalFolder.value,
      joinDescription.value.trim() || undefined
    );
    showToast(t('toast.joined'));
    (document.querySelector('#joinModal [data-bs-dismiss="modal"]') as HTMLElement | null)?.click();
    joinChannelId.value = '';
    joinLocalFolder.value = '';
    joinDescription.value = '';
  } catch (err) {
    showToast(t('toast.joinFailed', { error: errorText(err) }), true);
  }
}
</script>
