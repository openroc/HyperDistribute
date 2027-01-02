<!-- desktop/src/renderer/components/ChannelInfoModal.vue -->
<!--
  The information of a channel - full screen: the content of the channel is
  the main thing to show, not a small dialog in the middle of the window.

  The component owns the state of the dialog completely. The view opens it
  through the exposed open() method and knows nothing about the file trees.
-->
<template>
  <div ref="modalEl" class="modal fade" id="infoModal" tabindex="-1" data-bs-theme="dark">
    <div class="modal-dialog modal-fullscreen">
      <div class="modal-content">
        <div class="modal-header info-header align-items-center">
          <div class="d-flex align-items-center gap-3 min-w-0">
            <div class="info-logo"><i class="bi bi-hdd-network"></i></div>
            <div class="min-w-0">
              <div class="d-flex align-items-center gap-2 flex-wrap">
                <h5 class="modal-title mb-0">{{ t('info.title') }}</h5>
                <span v-if="channelInfoData" class="fs-6 fw-normal text-muted text-truncate">{{ channelInfoData.name }}</span>
                <span v-if="channelInfoData" class="badge bg-secondary">
                  {{ roleLabel(channelInfoData.role) }}
                </span>
                <span v-if="channelInfoData" class="badge" :class="statusClass(channelInfoData.status)">{{ statusLabel(channelInfoData.status) }}</span>
              </div>
              <div class="text-muted small">{{ t('info.subtitle') }}</div>
            </div>
          </div>
          <div v-if="channelInfoData" class="info-metrics ms-auto me-3">
            <div class="info-metric">
              <span>{{ t('info.metric.localSize') }}</span>
              <strong>{{ formatSize(channelInfoData.size) }}</strong>
            </div>
            <div class="info-metric">
              <span>{{ t('info.metric.uptime') }}</span>
              <strong>{{ formatUptime(channelInfoData.time) }}</strong>
            </div>
            <div class="info-metric">
              <span>{{ t('info.metric.driveVersion') }}</span>
              <strong>{{ channelInfoData.running ? channelInfoData.version : '—' }}</strong>
            </div>
            <div class="info-metric" :title="t('info.peersHint')">
              <span>{{ t('info.metric.peers') }}</span>
              <strong>{{ channelInfoData.running ? channelInfoData.peers : '—' }}</strong>
            </div>
            <div class="info-metric" :title="t('info.discoveredHint')">
              <span>{{ t('info.metric.discovered') }}</span>
              <strong>{{ channelInfoData.running ? discoveredCount(channelInfoData) : '—' }}</strong>
            </div>
            <div class="info-metric" :title="t('info.discoveryHint')">
              <span>{{ t('info.metric.discovery') }}</span>
              <strong>{{ discoveryLabel(channelInfoData) }}</strong>
            </div>
          </div>
          <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body info-body">
          <div v-if="infoLoading" class="text-center py-4 text-muted">
            <div class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></div>
            Loading channel information...
          </div>
          <div v-else-if="infoError" class="alert alert-danger mb-0">{{ infoError }}</div>
          <div v-else-if="channelInfoData" class="info-grid">
            <!-- Left column: the identity of the channel. -->
            <aside class="info-side">
              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-fingerprint"></i> {{ t('info.section.id') }}</h6>
                <div class="d-flex align-items-start gap-2">
                  <code class="text-break flex-grow-1 info-code">{{ channelInfoData.id }}</code>
                  <button class="btn btn-sm btn-outline-light text-nowrap" @click="copyToClipboard(channelInfoData.id, t('common.channelId'))">
                    <i class="bi bi-clipboard"></i> {{ t('card.action.copyId') }}
                  </button>
                </div>
                <div class="text-muted small mt-2">{{ t('info.section.idHint') }}</div>
              </section>

              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-folder2-open"></i> {{ t('info.section.localFolder') }} <span class="fw-normal text-muted">{{ t('info.section.localFolderNote') }}</span></h6>
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <code class="text-break small info-code">{{ channelInfoData.localDataFolder || '—' }}</code>
                  <div class="btn-group btn-group-sm">
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.localDataFolder" @click="openFolder('local')">{{ t('common.open') }}</button>
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.localDataFolder" @click="copyToClipboard(channelInfoData.localDataFolder, t('common.folderPath'))">{{ t('common.copy') }}</button>
                  </div>
                </div>
              </section>

              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-hdd"></i> {{ t('info.section.storage') }} <span class="fw-normal text-muted">{{ t('info.section.storageNote') }}</span></h6>
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <code class="text-break small info-code">{{ channelInfoData.storage || '—' }}</code>
                  <div class="btn-group btn-group-sm">
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.storage" @click="openFolder('storage')">{{ t('common.open') }}</button>
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.storage" @click="copyToClipboard(channelInfoData.storage, t('common.storagePath'))">{{ t('common.copy') }}</button>
                  </div>
                </div>
              </section>

              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-info-circle"></i> {{ t('info.section.how') }}</h6>
                <p class="text-muted small mb-0">
                  <template v-if="channelInfoData.role === 'writer'">
                    {{ t('info.how.writer') }}
                  </template>
                  <template v-else>
                    {{ t('info.how.reader') }}
                  </template>
                </p>
              </section>
            </aside>

            <!-- Right column: the content of the channel as a tree. -->
            <main class="info-content">
                <!-- The shared content of the channel (the drive). -->
                <section class="info-panel">
                  <div class="info-panel-head">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                      <i class="bi bi-cloud-check info-panel-icon"></i>
                      <strong class="text-truncate">{{ t('info.panel.shared') }}</strong>
                      <span class="badge bg-info">{{ driveCountLabel }}</span>
                    </div>
                    <div class="d-flex gap-2 align-items-center flex-shrink-0">
                      <input v-model="driveFilter" class="form-control form-control-sm info-filter"
                             :placeholder="t('info.filter.shared')" :aria-label="t('info.filter.shared')">
                      <div class="btn-group btn-group-sm">
                        <button class="btn btn-outline-secondary" @click="toggleAll(driveTree, driveExpanded, true)">{{ t('common.expandAll') }}</button>
                        <button class="btn btn-outline-secondary" @click="toggleAll(driveTree, driveExpanded, false)">{{ t('common.collapseAll') }}</button>
                      </div>
                    </div>
                  </div>
                  <div class="info-panel-body">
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
                          ? t('info.drive.emptyFailed')
                          : (channelInfoData.driveFileCount === null || channelInfoData.driveFileCount === undefined
                              ? t('info.drive.emptyNotAvailable')
                              : t('info.drive.empty')) }}
                    </p>
                    <p v-if="channelInfoData.driveFileCountTruncated" class="text-muted small mb-0 mt-1">
                      {{ t('info.drive.truncated', { shown: channelInfoData.driveFiles?.length ?? 0, total: channelInfoData.driveFileCount ?? 0 }) }}
                    </p>
                  </div>
                </section>

                <!-- The local folder of this device. -->
                <section class="info-panel">
                  <div class="info-panel-head">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                      <i class="bi bi-folder2-open info-panel-icon"></i>
                      <strong class="text-truncate">{{ t('info.panel.local') }}</strong>
                      <span class="badge bg-secondary">{{ localCountLabel }}</span>
                    </div>
                    <div class="d-flex gap-2 align-items-center flex-shrink-0">
                      <button v-if="canShowRestore"
                              class="btn btn-outline-info btn-sm"
                              :disabled="!canRestoreFromDrive || restoring || confirmDialogOpen"
                              :title="restoreFromDriveHint"
                              @click="confirmRestoreFromDrive">
                        <i class="bi bi-cloud-arrow-down"></i> {{ t('info.restore.button') }}
                      </button>
                      <input v-model="fileFilter" class="form-control form-control-sm info-filter"
                             :placeholder="t('info.filter.local')" :aria-label="t('info.filter.local')">
                      <div class="btn-group btn-group-sm">
                        <button class="btn btn-outline-secondary" @click="toggleAll(localTree, localExpanded, true)">{{ t('common.expandAll') }}</button>
                        <button class="btn btn-outline-secondary" @click="toggleAll(localTree, localExpanded, false)">{{ t('common.collapseAll') }}</button>
                      </div>
                    </div>
                  </div>
                  <div class="info-panel-body">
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
                      {{ fileFilter ? t('info.local.noMatch') : t('info.local.empty') }}
                    </p>
                    <p v-if="channelInfoData.fileCountTruncated" class="text-muted small mb-0 mt-1">
                      {{ t('info.local.truncated', { shown: channelInfoData.files?.length ?? 0, total: channelInfoData.fileCount ?? 0, files: channelInfoData.localFileCount ?? 0 }) }}
                      <button class="btn btn-link btn-sm p-0 align-baseline" @click="loadMoreFiles">{{ t('common.loadMore') }}</button>
                    </p>
                  </div>
                </section>
            </main>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-secondary" :disabled="infoLoading" @click="refreshChannelInfo">
            <i class="bi bi-arrow-clockwise"></i> {{ t('common.refresh') }}
          </button>
          <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">{{ t('common.close') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { Modal } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';
import ChannelFileTreeNode from './ChannelFileTreeNode.vue';
import { buildFileTree, filterTreeEntries, countTree, resolveOwnership, type FileTreeNode } from '../lib/fileTree';
import { formatSize, formatUptime } from '../lib/format';
import { discoveredCount, discoveryLabel, roleLabel, statusClass, statusLabel } from '../lib/channelStatus';
import { confirmAction, confirmDialogOpen, copyToClipboard, errorText, showToast } from '../lib/feedback';
import { useI18n } from '../lib/i18n';

defineOptions({ name: 'ChannelInfoModal' });

const { t } = useI18n();

const store = useChannelStore();

const channelInfoData = ref<ChannelInfo | null>(null);
const infoLoading = ref(false);
// True while the restore from the channel drive is running.
const restoring = ref(false);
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

// The dialog of the template. It is opened and closed through the bootstrap
// instance.
const modalEl = ref<HTMLElement | null>(null);
let infoModal: Modal | null = null;
let infoRefreshTimer: number | null = null;

// The number of the last request for the channel info. Every load gets a new
// number and only the response of the newest request is accepted - a slow
// request must not overwrite a state that is newer than its answer.
let infoRequestSeq = 0;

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
  if (!info) return t('info.count.files', { count: 0 });
  const counts = countTree(localTree.value);
  if (fileFilter.value.trim()) {
    return t('info.count.ofFiles', { count: counts.fileCount, total: info.localFileCount ?? counts.fileCount });
  }
  return t('info.count.filesFolders', {
    files: info.localFileCount ?? counts.fileCount,
    folders: info.localDirCount ?? counts.dirCount,
  });
});

// Only a reader can restore: the writer uploads its local folder into the
// channel, so there is nothing to restore from the drive.
//
// A writer whose rollback failed is the exception: its local folder is in a
// broken state and it has to be put back to the state of the drive.
const isReaderChannel = computed(() => channelInfoData.value?.role === 'reader');

// True when the local folder of the channel has to be restored from the drive.
const channelNeedsRepair = computed(() => channelInfoData.value?.needsRepair === true);

// The restore is offered to a reader and to a writer that needs a repair.
const canShowRestore = computed(() => isReaderChannel.value || channelNeedsRepair.value);

// The drive is only available while the channel is running.
const canRestoreFromDrive = computed(() => {
  const info = channelInfoData.value;
  if (!info || !info.running) return false;
  return info.driveFileCount !== null && info.driveFileCount !== undefined;
});

const restoreFromDriveHint = computed(() => {
  if (!canRestoreFromDrive.value) {
    return t('info.restore.hintNotAvailable');
  }
  if (channelNeedsRepair.value) {
    return t('info.restore.hintRepair');
  }
  return t('info.restore.hintDownload');
});

const driveCountLabel = computed(() => {
  const info = channelInfoData.value;
  if (!info) return '—';
  if (info.driveFileCount === null || info.driveFileCount === undefined) {
    return info.driveScanFailed ? t('info.count.couldNotRead') : t('info.count.driveUnavailable');
  }
  const counts = countTree(driveTree.value);
  if (driveFilter.value.trim()) {
    return t('info.count.ofFiles', { count: counts.fileCount, total: info.driveFileCount });
  }
  return t('info.count.filesFolders', {
    files: info.driveFileCount,
    folders: info.driveDirCount ?? counts.dirCount,
  });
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
  const what = node.isDir ? t('info.folder') : t('info.file');
  // Deleting a folder removes everything inside it, so the warning has to say so.
  const inside = node.isDir ? t('info.andInside') : '';
  if (role === 'writer' && shared) {
    // A folder is deleted with everything inside it; the peers lose the
    // content, but an empty folder can stay behind in their local copy.
    if (node.isDir) {
      return t('info.delete.hint.writerFolder');
    }
    return t('info.delete.hint.writerFile', { what });
  }
  if (role === 'reader' && shared) {
    return t('info.delete.hint.readerShared', { what, inside });
  }
  return t('info.delete.hint.readerLocal', { what, inside });
}

// Opens the dialog of a channel and reads its information.
async function open(ch: ChannelInfo) {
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
  const el = modalEl.value;
  if (el) {
    if (!infoModal) infoModal = new Modal(el);
    infoModal.show();
    startInfoRefresh();
  }

  try {
    await loadChannelInfo(ch.id);
  } catch (err) {
    infoError.value = t('info.error.load', { error: errorText(err) });
  } finally {
    infoLoading.value = false;
  }
}

async function loadChannelInfo(id: string) {
  // The request gets a new number, so an answer of an older request can be
  // recognised and dropped.
  const seq = ++infoRequestSeq;
  let fullInfo: ChannelInfo | null;
  try {
    fullInfo = await store.getChannelInfo(id, infoLimit.value);
  } catch (err) {
    // A request that is not the newest one anymore must not report an error
    // either - its error belongs to a state that does not exist anymore.
    if (seq !== infoRequestSeq) return;
    throw err;
  }
  // A newer request was started while this one was running: its answer is
  // the newer one, so this one is dropped.
  if (seq !== infoRequestSeq) return;
  if (!fullInfo) {
    // The channel does not exist (anymore) - do not open an empty dialog.
    channelInfoData.value = null;
    infoError.value = t('info.error.notExist');
    return;
  }
  channelInfoData.value = fullInfo;
}

async function refreshChannelInfo() {
  if (!channelInfoData.value) return;
  try {
    await loadChannelInfo(channelInfoData.value.id);
  } catch (err) {
    showToast(t('toast.refreshFailed', { error: errorText(err) }), true);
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

async function openFolder(target: 'local' | 'storage') {
  if (!channelInfoData.value) return;
  try {
    await store.openChannelFolder(channelInfoData.value.id, target);
  } catch (err) {
    showToast(t('toast.openFolderFailed', { error: errorText(err) }), true);
  }
}

// Restores the local copy of the channel content from the channel drive.
async function confirmRestoreFromDrive() {
  if (!channelInfoData.value) return;
  // A restore that is already running must not be started a second time.
  if (restoring.value || confirmDialogOpen.value) return;
  const id = channelInfoData.value.id;
  const repair = channelNeedsRepair.value;
  confirmAction(
    repair ? t('confirm.repair.title') : t('confirm.restore.title'),
    repair ? t('confirm.repair.body') : t('confirm.restore.body'),
    async () => {
      if (restoring.value) return;
      restoring.value = true;
      try {
        const result = await store.restoreFromDrive(id);
        await refreshChannelInfo();
        const count = result?.restored ?? 0;
        showToast(
          repair
            ? t('toast.restoredRepaired')
            : count > 0
              ? t('toast.restoredCount', { count })
              : t('toast.restoredInSync')
        );
      } catch (err) {
        showToast(t('toast.restoreFailed', { error: errorText(err) }), true);
      } finally {
        restoring.value = false;
      }
    }
  );
}

async function confirmDeleteFile(node: FileTreeNode) {
  const question = node.isDir
    ? t('confirm.deleteFile.bodyFolder', { path: node.path })
    : t('confirm.deleteFile.bodyFile', { path: node.path });
  confirmAction(
    node.isDir ? t('confirm.deleteFile.titleFolder') : t('confirm.deleteFile.titleFile'),
    `${question}\n\n${deleteHint(node)}`,
    async () => {
      if (!channelInfoData.value) return;
      try {
        await store.deleteFile(channelInfoData.value.id, node.path);
        await refreshChannelInfo();
        showToast(t('toast.fileDeleted', { path: node.path }));
      } catch (err) {
        showToast(t('toast.deleteFileFailed', { error: errorText(err) }), true);
      }
    }
  );
}

// The refresh timer stops when the dialog is closed - a dialog that is not
// visible does not need to be refreshed.
function onModalHidden() {
  stopInfoRefresh();
}

onUnmounted(() => {
  stopInfoRefresh();
});

// The dialog element is watched so that the "hidden" event can be heard
// from the first moment the dialog exists.
const modalElRef = modalEl;
watch(modalElRef, (el) => {
  if (!el) return;
  el.addEventListener('hidden.bs.modal', onModalHidden);
});

defineExpose({ open });
</script>

<style scoped>
/* Bootstrap has no .min-w-0 utility - the flex children of the header need
   it to be able to shrink inside their row. */
.min-w-0 {
  min-width: 0;
}

/* The dialog uses the dark theme of the main window - the modal element
   carries data-bs-theme="dark", so every Bootstrap component inside it
   (form controls, buttons, the close button) is dark as well. */
.info-header {
  background: rgba(255, 255, 255, 0.03);
  border-bottom: 1px solid var(--hd-border);
  flex-wrap: wrap;
  gap: 0.75rem;
}

.info-logo {
  width: 2.5rem;
  height: 2.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: var(--hd-accent-soft);
  color: var(--hd-accent);
  font-size: 1.25rem;
  flex-shrink: 0;
}

.info-metrics {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.info-metric {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
  padding: 0.3rem 0.7rem;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--bs-border-color-translucent);
  min-width: 6.5rem;
}

.info-metric span {
  font-size: 0.68rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--bs-secondary-color);
}

.info-metric strong {
  font-size: 0.95rem;
}

/* The body fills the whole dialog: the two columns and both trees use the
   complete height instead of a fixed 38vh box. */
.info-body {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
}

.info-grid {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(280px, 22rem) minmax(0, 1fr);
}

.info-side {
  min-width: 0;
  overflow: auto;
  padding: 1rem;
  border-right: 1px solid var(--bs-border-color-translucent);
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.info-card {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--bs-border-color-translucent);
  border-radius: 10px;
  padding: 0.75rem 0.85rem;
}

.info-card-title {
  font-size: 0.76rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--bs-secondary-color);
  margin-bottom: 0.5rem;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.info-code {
  background: rgba(0, 0, 0, 0.35);
  border-radius: 6px;
  padding: 0.2rem 0.4rem;
  color: var(--bs-code-color);
}

.info-content {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 1rem;
}

.info-panel {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--bs-border-color-translucent);
  border-radius: 10px;
  overflow: hidden;
}

.info-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.55rem 0.85rem;
  border-bottom: 1px solid var(--bs-border-color-translucent);
  background: rgba(255, 255, 255, 0.03);
}

.info-panel-icon {
  color: var(--hd-text-dim);
}

.info-filter {
  width: 13rem;
}

.info-panel-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0.4rem 0.5rem;
}

.tree-root {
  margin: 0;
  padding: 0;
}

/* Narrow windows: one column, the panels scroll with the page. */
@media (max-width: 900px) {
  .info-grid {
    grid-template-columns: minmax(0, 1fr);
    overflow: auto;
  }

  .info-side {
    overflow: visible;
    border-right: none;
    border-bottom: 1px solid var(--bs-border-color-translucent);
  }

  .info-panel {
    flex: 0 0 auto;
    min-height: 14rem;
  }
}
</style>
