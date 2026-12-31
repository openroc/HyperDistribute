<!-- desktop/src/renderer/components/ChannelHistoryModal.vue -->
<!--
  The version history of a channel.

  Every change of the file list of the channel is a version of its drive.
  A version can be rolled back - that is a truncate: everything that was
  written after it is gone, for the writer and for every reader of the
  channel.

  The component owns its state completely. The view opens it through the
  exposed open() method - it does not know how the history is read.
-->
<template>
  <div ref="modalEl" class="modal fade" id="historyModal" tabindex="-1" data-bs-theme="dark">
    <div class="modal-dialog modal-lg modal-dialog-scrollable">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title">{{ t('history.title') }}</h5>
          <span v-if="historyTarget" class="text-muted small ms-2">{{ historyTarget.name }}</span>
          <span v-if="historyCurrentVersion" class="badge bg-info ms-2">{{ t('history.current', { version: historyCurrentVersion }) }}</span>
          <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <div v-if="historyLoading" class="text-center py-4 text-muted">
            <div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div>
            {{ t('history.loading') }}
          </div>
          <div v-else-if="historyError" class="alert alert-danger mb-0">{{ historyError }}</div>
          <div v-else class="row g-3">
            <div class="col-md-5">
              <h6 class="text-muted small text-uppercase mb-2">{{ t('history.versions') }}</h6>
              <div v-if="historyOlder" class="text-muted small mb-2">
                {{ t('history.older', { limit: historyLimit }) }}
              </div>
              <div class="list-group version-list">
                <button
                  v-for="v in historyVersionsShown"
                  :key="v.version"
                  type="button"
                  class="list-group-item list-group-item-action version-item"
                  :class="{ active: v.version === historySelected }"
                  :disabled="v.isCurrent || truncating"
                  @click="selectVersion(v.version)"
                >
                  <div class="d-flex align-items-center gap-2">
                    <strong>v{{ v.version }}</strong>
                    <span v-if="v.isCurrent" class="badge bg-success">{{ t('history.currentBadge') }}</span>
                    <span class="ms-auto text-muted small">{{ t('history.files', { count: v.fileCount }) }}</span>
                  </div>
                  <div class="small mt-1">
                    <span v-if="v.added.length" class="text-success">{{ t('history.added', { count: v.added.length }) }}</span>
                    <span v-if="v.removed.length" class="text-danger ms-2">{{ t('history.removed', { count: v.removed.length }) }}</span>
                    <span v-if="v.changed.length" class="text-warning ms-2">{{ t('history.changed', { count: v.changed.length }) }}</span>
                    <span v-if="!v.added.length && !v.removed.length && !v.changed.length" class="text-muted">{{ t('history.noChange') }}</span>
                  </div>
                </button>
              </div>
            </div>
            <div class="col-md-7">
              <h6 class="text-muted small text-uppercase mb-2">
                {{ t('history.version') }} <span v-if="historySelected">v{{ historySelected }}</span>
              </h6>
              <div v-if="historyPreviewLoading" class="text-muted small">
                <div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div>
                {{ t('history.previewLoading') }}
              </div>
              <div v-else-if="historyPreviewError" class="alert alert-danger">{{ historyPreviewError }}</div>
              <div v-else-if="historyPreview" class="history-preview">
                <p class="small mb-2">
                  <strong>{{ t('history.previewFilesCount', { count: historyPreview.fileCount }) }}</strong>
                  {{ t('history.previewFiles') }}
                  <span class="text-muted">
                    {{ t('history.currentAt', { version: historyPreview.currentVersion }) }}
                  </span>
                </p>

                <div v-if="historyPreview.removed.length" class="mb-2">
                  <div class="small fw-semibold text-danger">{{ t('history.gone', { count: historyPreview.removed.length }) }}</div>
                  <ul class="list-unstyled small mb-0 history-files">
                    <li v-for="f in historyPreview.removed" :key="'r' + f">{{ f }}</li>
                  </ul>
                </div>

                <div v-if="historyPreview.restored.length" class="mb-2">
                  <div class="small fw-semibold text-success">{{ t('history.back', { count: historyPreview.restored.length }) }}</div>
                  <ul class="list-unstyled small mb-0 history-files">
                    <li v-for="f in historyPreview.restored" :key="'s' + f">{{ f }}</li>
                  </ul>
                </div>

                <div v-if="historyPreview.reverted.length" class="mb-2">
                  <div class="small fw-semibold text-warning">{{ t('history.olderContent', { count: historyPreview.reverted.length }) }}</div>
                  <ul class="list-unstyled small mb-0 history-files">
                    <li v-for="f in historyPreview.reverted" :key="'c' + f">{{ f }}</li>
                  </ul>
                </div>

                <div v-if="historyPreview.localOnly.length" class="mb-2">
                  <div class="small fw-semibold text-secondary">{{ t('history.localOnly', { count: historyPreview.localOnly.length }) }}</div>
                  <ul class="list-unstyled small mb-0 history-files">
                    <li v-for="f in historyPreview.localOnly" :key="'l' + f">{{ f }}</li>
                  </ul>
                </div>

                <div v-if="historyPreview.files.length" class="mb-2">
                  <div class="small fw-semibold">{{ t('history.filesOfVersion', { count: historyPreview.files.length }) }}</div>
                  <ul class="list-unstyled small mb-0 history-files">
                    <li v-for="f in historyPreview.files" :key="'f' + f">{{ f }}</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <span class="text-danger small me-auto">
            <i class="bi bi-exclamation-triangle"></i>
            {{ t('history.rollbackWarning') }}
          </span>
          <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">{{ t('common.close') }}</button>
          <button
            type="button"
            class="btn btn-danger"
            :disabled="truncating || !historySelected || historySelected >= historyCurrentVersion"
            @click="confirmTruncate"
          >
            <span v-if="truncating" class="spinner-border spinner-border-sm me-1"></span>
            {{ t('history.rollbackTo', { version: historySelected || '?' }) }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Modal } from 'bootstrap';
import { useChannelStore, type ChannelInfo, type ChannelVersion, type TruncatePreview } from '../store/channel';
import { confirmAction, confirmDialogOpen, errorText, showModalWhenReady, showToast } from '../lib/feedback';
import { useI18n } from '../lib/i18n';

defineOptions({ name: 'ChannelHistoryModal' });

const { t } = useI18n();
const store = useChannelStore();

// The version history of the channel that is shown.
const historyTarget = ref<ChannelInfo | null>(null);
const historyVersions = ref<ChannelVersion[]>([]);
const historyCurrentVersion = ref(0);
const historyOlder = ref(false);
const historyLimit = ref(100);
const historySelected = ref(0);
const historyPreview = ref<TruncatePreview | null>(null);
const historyLoading = ref(false);
const historyError = ref('');
const historyPreviewLoading = ref(false);
const historyPreviewError = ref('');
// The number of the preview that is read: only the newest one is shown.
const historyPreviewRequest = ref(0);

// The versions as they are shown: the newest one first. The current version
// and the version that can be rolled back to are at the top of the list -
// they are the ones the user is looking for.
const historyVersionsShown = computed(() => [...historyVersions.value].reverse());
// True while the rollback itself runs - the buttons are disabled in that
// time, so a second rollback cannot be started.
const truncating = ref(false);

// The dialog of the template. It is opened and closed through the bootstrap
// instance.
const modalEl = ref<HTMLElement | null>(null);
let historyModal: Modal | null = null;

// Opens the version history of a channel and reads it.
//
// Only the writer has a history - a reader only receives the content and
// cannot roll it back. A stopped channel has no drive, so its history
// cannot be read either: the backend reports that and the dialog shows it.
async function open(ch: ChannelInfo, preselect = true) {
  historyTarget.value = ch;
  historyVersions.value = [];
  historyPreview.value = null;
  historySelected.value = 0;
  historyCurrentVersion.value = 0;
  historyOlder.value = false;
  historyError.value = '';
  historyPreviewError.value = '';
  // A preview that is still on its way belongs to the history that was open
  // before - it must not land in this one. Its spinner has to go as well:
  // the request that would end it is not allowed to touch the state anymore.
  historyPreviewRequest.value += 1;
  historyPreviewLoading.value = false;

  const el = modalEl.value;
  if (!el) return;
  if (!historyModal) historyModal = new Modal(el);
  showModalWhenReady(historyModal, el);

  historyLoading.value = true;
  try {
    const result = await store.getChannelVersions(ch.id);
    if (!result || result.ok !== true) {
      historyError.value = (result && result.error) || t('history.error.read');
      return;
    }
    historyVersions.value = result.versions || [];
    historyCurrentVersion.value = result.currentVersion || 0;
    historyOlder.value = !!result.olderVersions;
    historyLimit.value = result.limit || 100;
    // The newest version that is not the current one is the newest version
    // the channel can be rolled back to. The list of the backend is sorted
    // from the oldest to the newest version, so the last entry that is not
    // the current one is the one that is wanted - the first one would be the
    // oldest version and would make the most destructive rollback the
    // preselected one.
    const candidate = historyVersions.value.filter(v => !v.isCurrent).pop();
    if (candidate && preselect) await selectVersion(candidate.version);
  } catch (err) {
    historyError.value = errorText(err);
  } finally {
    historyLoading.value = false;
  }
}

// Reads what a rollback to a version would change. The preview changes
// nothing - it only tells the user what to expect.
async function selectVersion(version: number) {
  const target = historyTarget.value;
  if (!target) return;
  historySelected.value = version;
  historyPreview.value = null;
  historyPreviewError.value = '';
  historyPreviewLoading.value = true;
  // A preview of an older selection can come back later than the preview of
  // a newer one. The number of the request makes sure that only the preview
  // of the version that is selected now is shown - otherwise the counts of
  // another version would be shown with the version that is rolled back.
  const request = ++historyPreviewRequest.value;
  try {
    const preview = await store.previewChannelTruncate(target.id, version);
    if (request !== historyPreviewRequest.value) return;
    if (!preview || preview.ok !== true) {
      historyPreviewError.value = (preview && preview.error) || t('history.error.readVersion');
      return;
    }
    historyPreview.value = preview;
  } catch (err) {
    if (request !== historyPreviewRequest.value) return;
    historyPreviewError.value = errorText(err);
  } finally {
    if (request === historyPreviewRequest.value) historyPreviewLoading.value = false;
  }
}

// Rolls the channel back to the chosen version.
//
// This is a rollback and not a cleanup: everything that was written after the
// version is gone - for this device and for every reader of the channel. The
// confirmation says so, because it cannot be undone.
async function confirmTruncate() {
  const target = historyTarget.value;
  if (!target || !historySelected.value) return;
  // A rollback that is already running must not be started a second time.
  if (truncating.value || confirmDialogOpen.value) return;

  const version = historySelected.value;
  const preview = historyPreview.value;
  const removed = preview ? preview.removed.length : 0;
  const restored = preview ? preview.restored.length : 0;
  const reverted = preview ? preview.reverted.length : 0;
  const localOnly = preview ? preview.localOnly.length : 0;

  confirmAction(
    t('confirm.rollback.title'),
    t('confirm.rollback.body', {
      name: target.name,
      version,
      removed,
      restored,
      reverted,
    }) +
      (localOnly ? `\n${t('confirm.rollback.bodyLocalOnly', { count: localOnly })}` : ''),
    async () => {
      if (truncating.value) return;
      truncating.value = true;
      try {
        const result = await store.truncateChannel(target.id, version);
        await store.fetchChannels();
        const removedCount = result && result.removed ? result.removed.length : 0;
        // The files that are only in the local folder are deleted as well -
        // they belong to the rollback and must be counted.
        const localOnlyCount = result && result.localOnly ? result.localOnly.length : 0;
        showToast(
          removedCount + localOnlyCount
            ? t('toast.rolledBackFiles', { version, count: removedCount + localOnlyCount })
            : t('toast.rolledBack', { version })
        );
        // A problem that does not stop the rollback is shown as well - the
        // rollback itself worked.
        if (result && result.warning) {
          showToast(result.warning, true);
        }
        // The history of the channel is a new one after the rollback. No
        // version is selected: a rollback must never be armed by itself.
        await open(target, false);
      } catch (err) {
        showToast(t('toast.rollbackFailed', { error: errorText(err) }), true);
      } finally {
        truncating.value = false;
      }
    },
    undefined,
    undefined,
    t('confirm.rollback.label')
  );
}

defineExpose({ open });
</script>

<style scoped>
/* The version history: the list of the versions on the left, the preview of
   the chosen version on the right. */
.version-list {
  max-height: 55vh;
  overflow-y: auto;
}

.version-item {
  text-align: left;
}

.version-item:disabled {
  opacity: 0.6;
}

.history-preview {
  max-height: 55vh;
  overflow-y: auto;
}

.history-files {
  padding-left: 0.75rem;
}

.history-files li {
  font-family: var(--bs-font-monospace);
  word-break: break-all;
}
</style>
