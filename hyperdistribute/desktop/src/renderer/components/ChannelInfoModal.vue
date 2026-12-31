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
                <h5 class="modal-title mb-0">Channel Info</h5>
                <span v-if="channelInfoData" class="fs-6 fw-normal text-muted text-truncate">{{ channelInfoData.name }}</span>
                <span v-if="channelInfoData" class="badge" :class="channelInfoData.role === 'writer' ? 'bg-success' : 'bg-info'">
                  {{ channelInfoData.role }}
                </span>
                <span v-if="channelInfoData" class="badge" :class="statusClass(channelInfoData.status)">{{ channelInfoData.status }}</span>
              </div>
              <div class="text-muted small">Hyperdrive channel</div>
            </div>
          </div>
          <div v-if="channelInfoData" class="info-metrics ms-auto me-3">
            <div class="info-metric">
              <span>Local size</span>
              <strong>{{ formatSize(channelInfoData.size) }}</strong>
            </div>
            <div class="info-metric">
              <span>Uptime</span>
              <strong>{{ formatUptime(channelInfoData.time) }}</strong>
            </div>
            <div class="info-metric">
              <span>Drive version</span>
              <strong>{{ channelInfoData.running ? channelInfoData.version : '—' }}</strong>
            </div>
            <div class="info-metric" title="The peers that are connected to this channel right now.">
              <span>Peers</span>
              <strong>{{ channelInfoData.running ? channelInfoData.peers : '—' }}</strong>
            </div>
            <div class="info-metric" title="The peers the DHT announced for this channel - connected or not.">
              <span>Discovered</span>
              <strong>{{ channelInfoData.running ? discoveredCount(channelInfoData) : '—' }}</strong>
            </div>
            <div class="info-metric" title="The state of the DHT lookup for this channel.">
              <span>Discovery</span>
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
                <h6 class="info-card-title"><i class="bi bi-fingerprint"></i> Channel ID</h6>
                <div class="d-flex align-items-start gap-2">
                  <code class="text-break flex-grow-1 info-code">{{ channelInfoData.id }}</code>
                  <button class="btn btn-sm btn-outline-light text-nowrap" @click="copyToClipboard(channelInfoData.id, 'Channel ID')">
                    <i class="bi bi-clipboard"></i> Copy ID
                  </button>
                </div>
                <div class="text-muted small mt-2">Share this ID with the peers that should join this channel.</div>
              </section>

              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-folder2-open"></i> Local folder <span class="fw-normal text-muted">(this device)</span></h6>
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <code class="text-break small info-code">{{ channelInfoData.localDataFolder || '—' }}</code>
                  <div class="btn-group btn-group-sm">
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.localDataFolder" @click="openFolder('local')">Open</button>
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.localDataFolder" @click="copyToClipboard(channelInfoData.localDataFolder, 'Folder path')">Copy</button>
                  </div>
                </div>
              </section>

              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-hdd"></i> Local channel storage <span class="fw-normal text-muted">(copy of the channel data on this device)</span></h6>
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <code class="text-break small info-code">{{ channelInfoData.storage || '—' }}</code>
                  <div class="btn-group btn-group-sm">
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.storage" @click="openFolder('storage')">Open</button>
                    <button class="btn btn-outline-light" :disabled="!channelInfoData.storage" @click="copyToClipboard(channelInfoData.storage, 'Storage path')">Copy</button>
                  </div>
                </div>
              </section>

              <section class="info-card">
                <h6 class="info-card-title"><i class="bi bi-info-circle"></i> How this channel works</h6>
                <p class="text-muted small mb-0">
                  <template v-if="channelInfoData.role === 'writer'">
                    The writer uploads every file of the local folder into the channel. Deleting a shared file removes it
                    from the channel - for this device and for every peer that syncs it.
                  </template>
                  <template v-else>
                    A reader downloads the channel content into the local folder. Local changes are never shared and are
                    overwritten by the next sync.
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
                      <strong class="text-truncate">Shared content (channel drive)</strong>
                      <span class="badge bg-info">{{ driveCountLabel }}</span>
                    </div>
                    <div class="d-flex gap-2 align-items-center flex-shrink-0">
                      <input v-model="driveFilter" class="form-control form-control-sm info-filter"
                             placeholder="Filter shared content" aria-label="Filter shared content">
                      <div class="btn-group btn-group-sm">
                        <button class="btn btn-outline-secondary" @click="toggleAll(driveTree, driveExpanded, true)">Expand all</button>
                        <button class="btn btn-outline-secondary" @click="toggleAll(driveTree, driveExpanded, false)">Collapse all</button>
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
                </section>

                <!-- The local folder of this device. -->
                <section class="info-panel">
                  <div class="info-panel-head">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                      <i class="bi bi-folder2-open info-panel-icon"></i>
                      <strong class="text-truncate">Local files on this device</strong>
                      <span class="badge bg-secondary">{{ localCountLabel }}</span>
                    </div>
                    <div class="d-flex gap-2 align-items-center flex-shrink-0">
                      <button v-if="canShowRestore"
                              class="btn btn-outline-info btn-sm"
                              :disabled="!canRestoreFromDrive || restoring || confirmDialogOpen"
                              :title="restoreFromDriveHint"
                              @click="confirmRestoreFromDrive">
                        <i class="bi bi-cloud-arrow-down"></i> Restore from drive
                      </button>
                      <input v-model="fileFilter" class="form-control form-control-sm info-filter"
                             placeholder="Filter local files" aria-label="Filter local files">
                      <div class="btn-group btn-group-sm">
                        <button class="btn btn-outline-secondary" @click="toggleAll(localTree, localExpanded, true)">Expand all</button>
                        <button class="btn btn-outline-secondary" @click="toggleAll(localTree, localExpanded, false)">Collapse all</button>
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
                      {{ fileFilter ? 'No file matches the filter.' : 'This folder is empty.' }}
                    </p>
                    <p v-if="channelInfoData.fileCountTruncated" class="text-muted small mb-0 mt-1">
                      Showing the first {{ channelInfoData.files?.length ?? 0 }} of {{ channelInfoData.fileCount }} entries
                      ({{ channelInfoData.localFileCount }} files in total).
                      <button class="btn btn-link btn-sm p-0 align-baseline" @click="loadMoreFiles">Load more</button>
                    </p>
                  </div>
                </section>
            </main>
          </div>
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
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { Modal } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';
import ChannelFileTreeNode from './ChannelFileTreeNode.vue';
import { buildFileTree, filterTreeEntries, countTree, resolveOwnership, type FileTreeNode } from '../lib/fileTree';
import { formatSize, formatUptime } from '../lib/format';
import { discoveredCount, discoveryLabel, statusClass } from '../lib/channelStatus';
import { confirmAction, confirmDialogOpen, copyToClipboard, errorText, showToast } from '../lib/feedback';

defineOptions({ name: 'ChannelInfoModal' });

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
    return 'The channel drive is only available while the channel is running.';
  }
  if (channelNeedsRepair.value) {
    return 'Puts the local folder of this channel back to the state of the channel drive. The channel waits for this before it writes again.';
  }
  return 'Downloads the shared content of the channel into the local folder of this device.';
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

async function openFolder(target: 'local' | 'storage') {
  if (!channelInfoData.value) return;
  try {
    await store.openChannelFolder(channelInfoData.value.id, target);
  } catch (err) {
    showToast('Could not open the folder: ' + ((err as Error)?.message || err), true);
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
    repair ? 'Repair the local folder' : 'Restore from drive',
    repair
      ? 'Puts the local folder of this channel back to the state of the channel drive.\n\nThe local folder is not in a known state after a failed rollback. Everything in it that is not in the drive is removed.'
      : 'Downloads the shared content of the channel into the local folder of this device.\n\nFiles that were deleted locally come back. Local changes to a shared file are overwritten by the content of the channel.',
    async () => {
      if (restoring.value) return;
      restoring.value = true;
      try {
        const result = await store.restoreFromDrive(id);
        await refreshChannelInfo();
        const count = result?.restored ?? 0;
        showToast(
          repair
            ? 'The local folder was put back to the state of the channel drive'
            : count > 0
              ? count + ' file' + (count === 1 ? '' : 's') + ' restored from the channel drive'
              : 'The local folder is in sync with the channel drive'
        );
      } catch (err) {
        showToast('Restore failed: ' + ((err as Error)?.message || err), true);
      } finally {
        restoring.value = false;
      }
    }
  );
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
  background: var(--bs-tertiary-bg);
  border-bottom: 1px solid var(--bs-border-color-translucent);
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
  background: linear-gradient(135deg, var(--bs-primary), var(--bs-info));
  color: #fff;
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
  color: var(--bs-info);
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
