<!-- desktop/src/renderer/components/ChannelEditModals.vue -->
<!--
  The two editors of a channel: its description and its name.

  Both dialogs are part of the template and their text is bound with
  v-model - nothing is injected into the DOM. The view opens them through
  the exposed openDescription() and openRename() methods.
-->
<template>
  <!-- Description editor. The dialog is part of the template and the
       text is bound with v-model - nothing is injected into the DOM. -->
  <div ref="descModalEl" class="modal fade" id="descModal" tabindex="-1" data-bs-theme="dark">
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title">Channel Description</h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <p class="text-muted small mb-2">
            Channel: <strong>{{ descriptionTarget ? descriptionTarget.name : '' }}</strong>
          </p>
          <label class="form-label" for="descInput">Description</label>
          <textarea
            id="descInput"
            v-model="descriptionText"
            class="form-control"
            rows="4"
            :maxlength="MAX_DESCRIPTION_LENGTH"
            placeholder="A short note that tells this channel apart from the others"
          ></textarea>
          <div class="form-text">{{ descriptionText.length }} / {{ MAX_DESCRIPTION_LENGTH }}</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-danger" :disabled="savingDescription" @click="clearDescription">
            Clear
          </button>
          <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="savingDescription" @click="saveDescription">
            <span v-if="savingDescription" class="spinner-border spinner-border-sm me-1"></span>Save
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- Rename editor. The name is only a label - the id of the channel, its
       storage and its local folder stay the same. -->
  <div ref="renameModalEl" class="modal fade" id="renameModal" tabindex="-1" data-bs-theme="dark">
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title">Rename Channel</h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <p class="text-muted small mb-2">
            Channel: <strong>{{ renameTarget ? renameTarget.name : '' }}</strong>
          </p>
          <label class="form-label" for="renameInput">New name</label>
          <input
            id="renameInput"
            v-model="renameText"
            type="text"
            class="form-control"
            maxlength="64"
            placeholder="The new name of this channel"
            @keyup.enter="saveName"
          />
          <div class="form-text">
            The name is only a label. The channel ID, its storage and its local folder do not change.
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="savingName" @click="saveName">
            <span v-if="savingName" class="spinner-border spinner-border-sm me-1"></span>Save
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { Modal } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';
import { MAX_DESCRIPTION_LENGTH } from '../lib/format';
import { errorText, showModalWhenReady, showToast } from '../lib/feedback';

defineOptions({ name: 'ChannelEditModals' });

const store = useChannelStore();

// The channel whose description is edited and the text of the editor.
const descriptionTarget = ref<ChannelInfo | null>(null);
const descriptionText = ref('');
const savingDescription = ref(false);
// The channel whose name is changed and the text of the editor.
const renameTarget = ref<ChannelInfo | null>(null);
const renameText = ref('');
const savingName = ref(false);

// The editors are dialogs of the template - they are opened and closed
// through the bootstrap instance.
const descModalEl = ref<HTMLElement | null>(null);
const renameModalEl = ref<HTMLElement | null>(null);
let descModal: Modal | null = null;
let renameModal: Modal | null = null;

// Opens the editor for the description of a channel. Both roles use it - a
// writer publishes content and a reader only receives it, but both need a
// note that tells several channels apart.
function openDescription(ch: ChannelInfo) {
  descriptionTarget.value = ch;
  descriptionText.value = ch.description || '';
  const el = descModalEl.value;
  if (!el) return;
  if (!descModal) descModal = new Modal(el);
  showModalWhenReady(descModal, el);
}

// Writes the description of the edited channel. An empty text clears it.
async function saveDescription() {
  const target = descriptionTarget.value;
  if (!target) return;
  savingDescription.value = true;
  try {
    await store.setChannelDescription(target.id, descriptionText.value.trim());
    showToast('Description saved');
    descModal?.hide();
  } catch (err) {
    showToast('Failed to save the description: ' + errorText(err), true);
  } finally {
    savingDescription.value = false;
  }
}

// Removes the description of the edited channel.
async function clearDescription() {
  const target = descriptionTarget.value;
  if (!target) return;
  savingDescription.value = true;
  try {
    await store.setChannelDescription(target.id, '');
    descriptionText.value = '';
    showToast('Description cleared');
    descModal?.hide();
  } catch (err) {
    showToast('Failed to clear the description: ' + errorText(err), true);
  } finally {
    savingDescription.value = false;
  }
}

// Opens the editor for the name of a channel. The name is only a label: the
// id of the channel, its storage and its local folder stay the same.
function openRename(ch: ChannelInfo) {
  renameTarget.value = ch;
  renameText.value = ch.name || '';
  const el = renameModalEl.value;
  if (!el) return;
  if (!renameModal) renameModal = new Modal(el);
  showModalWhenReady(renameModal, el);
}

// Writes the new name of the edited channel.
async function saveName() {
  // The button is disabled while saving, but the key can be pressed again:
  // a second submit must not start a second rename.
  if (savingName.value) return;
  const target = renameTarget.value;
  if (!target) return;
  const name = renameText.value.trim();
  if (!name) {
    showToast('The name must not be empty', true);
    return;
  }
  savingName.value = true;
  try {
    await store.setChannelName(target.id, name);
    showToast('Channel renamed');
    renameModal?.hide();
  } catch (err) {
    showToast('Failed to rename the channel: ' + errorText(err), true);
  } finally {
    savingName.value = false;
  }
}

defineExpose({ openDescription, openRename });
</script>
