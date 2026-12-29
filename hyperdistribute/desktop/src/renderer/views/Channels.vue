<!-- desktop/src/renderer/views/Channels.vue -->

<template>
  <div class="container-fluid p-4 home-page">
    <!-- Toast -->
    <div class="toast-container position-fixed top-0 end-0 p-3" style="z-index:99999">
      <div id="appToast" class="toast" role="alert">
        <div class="d-flex align-items-center px-3 py-2">
          <div id="toastContent" class="w-100"></div>
          <button type="button" class="btn-close btn-close-white ms-2" data-bs-dismiss="toast"></button>
        </div>
      </div>
    </div>

    <!-- Page header -->
    <header class="home-head">
      <div class="home-head-text">
        <h2 class="home-title">Channels</h2>
        <p class="home-sub">Peer-to-peer channels that are synchronized on this device</p>
      </div>
      <div class="home-actions">
        <button class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#createModal">
          <i class="bi bi-plus-circle"></i> Create Channel
        </button>
        <button class="btn btn-outline-light" data-bs-toggle="modal" data-bs-target="#joinModal">
          <i class="bi bi-box-arrow-in-right"></i> Join Channel
        </button>
      </div>
    </header>

    <!-- Overview: every number is counted from the channel list in the
         renderer, the backend contract stays untouched. -->
    <section class="home-stats">
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-collection"></i> Channels</span>
        <strong class="home-stat-value">{{ store.channels.length }}</strong>
      </div>
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-broadcast"></i> Running</span>
        <strong class="home-stat-value">{{ runningCount }}</strong>
      </div>
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-cloud-arrow-up"></i> Writers</span>
        <strong class="home-stat-value">{{ writerCount }}</strong>
      </div>
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-cloud-arrow-down"></i> Readers</span>
        <strong class="home-stat-value">{{ readerCount }}</strong>
      </div>
    </section>

    <!-- The channels, grouped by their role: a writer publishes content,
         a reader only receives it. Both roles carry a description that
         tells several channels apart. -->
    <section v-if="store.channels.length" class="home-groups">
      <template v-for="group in channelGroups" :key="group.key">
        <div v-if="group.channels.length" class="home-group">
          <div class="home-group-head">
            <h3 class="home-group-title"><i class="bi" :class="group.icon"></i> {{ group.title }}</h3>
            <span class="home-group-count">{{ group.channels.length }}</span>
          </div>
          <div class="home-grid">
            <article v-for="ch in group.channels" :key="ch.id" class="ch-card">
              <div class="ch-card-head">
                <div class="ch-logo"><i class="bi bi-hdd-network"></i></div>
                <div class="ch-head-text min-w-0">
                  <div class="d-flex align-items-center gap-2 min-w-0">
                    <h3 class="ch-name text-truncate min-w-0" :title="ch.name">{{ ch.name }}</h3>
                    <span class="badge ch-role" :class="ch.role === 'writer' ? 'bg-success' : 'bg-info'">{{ ch.role }}</span>
                    <button class="btn btn-sm ch-rename" title="Rename channel" @click="openRenameEditor(ch)">
                      <i class="bi bi-pencil"></i>
                    </button>
                  </div>
                  <div class="ch-id-row">
                    <code class="ch-id" :title="ch.id">{{ ch.id }}</code>
                    <button class="btn btn-sm ch-copy" title="Copy ID" @click="copyToClipboard(ch.id, 'Channel ID')">
                      <i class="bi bi-clipboard"></i>
                    </button>
                  </div>
                </div>
                <span class="ch-status" :class="statusPillClass(ch.status)">
                  <span class="ch-status-dot"></span>{{ ch.status }}
                </span>
              </div>

              <div class="ch-metrics">
                <div class="ch-metric"><span>Size</span><strong>{{ formatSize(ch.size) }}</strong></div>
                <div class="ch-metric"><span>Version</span><strong>{{ ch.status === 'running' ? ch.version : '—' }}</strong></div>
                <div class="ch-metric" title="The peers that are connected to this channel right now."><span>Peers</span><strong>{{ ch.status === 'running' ? ch.peers : '—' }}</strong></div>
                <div class="ch-metric"><span>Uptime</span><strong>{{ formatUptime(ch.time) }}</strong></div>
              </div>
              <!-- The discovery line only shows up when there is something to
                   say: a channel without peers is not an error, but the user
                   has to be able to see that the DHT is looking for somebody. -->
              <div v-if="discoveryNote(ch)" class="ch-discovery" :title="discoveryNote(ch)">
                <i class="bi bi-broadcast"></i>
                <span class="text-truncate">{{ discoveryNote(ch) }}</span>
              </div>

              <div class="ch-folder" :title="ch.localDataFolder || ''">
                <i class="bi bi-folder2-open"></i>
                <span class="text-truncate">{{ ch.localDataFolder || '—' }}</span>
              </div>

              <div class="ch-desc" :title="ch.description || ''">
                <i class="bi bi-chat-left-text"></i>
                <span class="text-truncate" :class="{ 'text-muted': !ch.description }">{{ ch.description || 'No description yet' }}</span>
                <button class="btn btn-sm ch-desc-btn" title="Edit description" @click="openDescriptionEditor(ch)">
                  <i class="bi bi-text-paragraph"></i>
                </button>
              </div>

              <div class="ch-actions">
                <button v-if="ch.status === 'stopped'" class="btn btn-sm btn-success" @click="startChannel(ch)">
                  <i class="bi bi-play-fill"></i> Start
                </button>
                <button v-else class="btn btn-sm btn-warning" @click="stopChannel(ch)">
                  <i class="bi bi-stop-fill"></i> Stop
                </button>
                <button class="btn btn-sm btn-outline-info" @click="showChannelInfo(ch)">
                  <i class="bi bi-info-circle"></i> Info
                </button>
                <button v-if="ch.role === 'reader'" class="btn btn-sm btn-outline-danger" @click="confirmLeave(ch)">
                  <i class="bi bi-box-arrow-left"></i> Leave
                </button>
                <button class="btn btn-sm btn-outline-danger ch-delete" @click="confirmDelete(ch)">
                  <i class="bi bi-trash"></i> Delete
                </button>
              </div>
            </article>
          </div>
        </div>
      </template>
    </section>

    <!-- Nothing to show yet -->
    <section v-else class="home-empty">
      <div class="home-empty-icon"><i class="bi bi-hdd-network"></i></div>
      <h3>No channels yet</h3>
      <p class="text-muted">Create a channel to share a local folder, or join an existing one with its channel ID.</p>
      <div class="home-empty-actions">
        <button class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#createModal">
          <i class="bi bi-plus-circle"></i> Create Channel
        </button>
        <button class="btn btn-outline-light" data-bs-toggle="modal" data-bs-target="#joinModal">
          <i class="bi bi-box-arrow-in-right"></i> Join Channel
        </button>
      </div>
    </section>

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
              <input v-model="newChannel.description" type="text" class="form-control" maxlength="500" placeholder="Optional - a short note that tells this channel apart">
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
              <input v-model="joinDescription" type="text" class="form-control" maxlength="500" placeholder="Optional - a short note that tells this channel apart">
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

    <!-- Description editor. The dialog is part of the template and the
         text is bound with v-model - nothing is injected into the DOM. -->
    <div class="modal fade" id="descModal" tabindex="-1" data-bs-theme="dark">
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
              maxlength="500"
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

    <div class="modal fade" id="renameModal" tabindex="-1" data-bs-theme="dark">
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

    <!-- Info Modal - full screen: the content of the channel is the main
         thing to show, not a small dialog in the middle of the window. -->
    <div class="modal fade" id="infoModal" tabindex="-1" data-bs-theme="dark">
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
                        <button v-if="isReaderChannel"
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, reactive, watch, onMounted, onUnmounted } from 'vue';
import { Modal, Toast } from 'bootstrap';
import { useChannelStore, type ChannelInfo } from '../store/channel';
import ChannelFileTreeNode from '../components/ChannelFileTreeNode.vue';
import { buildFileTree, filterTreeEntries, countTree, resolveOwnership, type FileTreeNode } from '../lib/fileTree';
import { IPC_CHANNELS } from '../lib/api';

const store = useChannelStore();
const showCreateModal = ref(false);
const showJoinModal = ref(false);
const newChannel = ref({ name: '', localDataFolder: '', description: '' });
const joinChannelId = ref('');
const joinLocalFolder = ref('');
const joinDescription = ref('');
// The longest description a channel may carry.
const MAX_DESCRIPTION_LENGTH = 500;
// The channel whose description is edited and the text of the editor.
const descriptionTarget = ref<ChannelInfo | null>(null);
const descriptionText = ref('');
const savingDescription = ref(false);
// The channel whose name is changed and the text of the editor.
const renameTarget = ref<ChannelInfo | null>(null);
const renameText = ref('');
const savingName = ref(false);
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

// Track cleanup functions
const openModals: HTMLElement[] = [];
// True while a confirmation dialog is open. The actions that would start a
// second one (like the restore from the drive) are disabled in that time.
// A counter, not a flag: two dialogs can be open at the same time and the
// actions stay disabled until the last one is closed.
const openConfirmDialogs = ref(0);
const confirmDialogOpen = computed(() => openConfirmDialogs.value > 0);
let listenStatusCleanup: (() => void) | null = null;
// A single bootstrap instance is enough - creating a new one for every open
// would pile up listeners on the same element.
let infoModal: Modal | null = null;
let infoRefreshTimer: number | null = null;
// The editor of the description is a dialog of the template - it is opened
// and closed through the bootstrap instance.
let descModal: Modal | null = null;
// The editor of the name is a dialog of the template - it is opened and
// closed through the bootstrap instance.
let renameModal: Modal | null = null;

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

// The text of an error: the IPC bridge reports the reason of a failure in
// the message of the error.
function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  const text = String(err ?? '').trim();
  return text && text !== '[object Object]' ? text : 'Unknown error';
}

// Every confirmation dialog gets its own id - a fixed id would produce
// duplicate ids in the document as soon as two dialogs exist.
let confirmModalCounter = 0;

// A confirmation dialog with an optional second choice. The second button is
// only shown when a second action is given.
function confirmAction(
  title: string,
  message: string,
  onConfirm: () => void,
  onConfirmAlt?: () => void,
  altLabel?: string,
  confirmLabel = 'Confirm'
) {
  const safeTitle = escapeHtml(title);
  // Newlines are kept as line breaks - without them the whole message would
  // collapse into a single line.
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
  const safeConfirmLabel = escapeHtml(confirmLabel);
  const safeAltLabel = altLabel ? escapeHtml(altLabel) : '';
  const modalId = `confirmModal-${++confirmModalCounter}`;
  const altButton = onConfirmAlt && safeAltLabel
    ? `<button type="button" class="btn btn-outline-danger" id="${modalId}-alt">${safeAltLabel}</button>`
    : '';
  const modalHtml = `
    <div class="modal fade" id="${modalId}" tabindex="-1" data-bs-theme="dark">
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
            ${altButton}
            <button type="button" class="btn btn-danger" id="${modalId}-yes">${safeConfirmLabel}</button>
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
  const altBtn = onConfirmAlt && safeAltLabel
    ? (modalEl.querySelector(`#${modalId}-alt`) as HTMLButtonElement)
    : null;

  // A second click must not run the action twice: the buttons are disabled
  // before the action starts and the dialog only reacts once.
  let taken = false;
  const runOnce = (action: () => void) => {
    if (taken) return;
    taken = true;
    yesBtn.disabled = true;
    if (altBtn) altBtn.disabled = true;
    modal.hide();
    action();
  };

  yesBtn.addEventListener('click', () => runOnce(onConfirm));
  if (altBtn && onConfirmAlt) {
    altBtn.addEventListener('click', () => runOnce(onConfirmAlt));
  }
  modalEl.addEventListener('hidden.bs.modal', () => {
    openConfirmDialogs.value = Math.max(0, openConfirmDialogs.value - 1);
    if (modalEl.parentNode) document.body.removeChild(modalEl);
    const idx = openModals.indexOf(modalEl);
    if (idx > -1) openModals.splice(idx, 1);
  });
  openConfirmDialogs.value += 1;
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

// The pill on the channel card uses its own colors - a Bootstrap badge
// cannot show the little status dot.
function statusPillClass(status: string) {
  const map: Record<string, string> = {
    running: 'ch-status-running',
    stopped: 'ch-status-stopped',
    starting: 'ch-status-pending',
    stopping: 'ch-status-pending',
  };
  return map[status] || 'ch-status-stopped';
}

// The numbers of the overview cards - counted from the channel list.
const runningCount = computed(() => store.channels.filter((ch) => ch.status === 'running').length);

// The channels of the home page, grouped by their role. A writer channel
// publishes content, a reader channel only receives it - the two are shown
// in separate groups so that several channels stay apart.
const channelGroups = computed(() => [
  {
    key: 'writer',
    title: 'Writer channels',
    icon: 'bi-cloud-arrow-up',
    channels: store.channels.filter((ch) => ch.role === 'writer'),
  },
  {
    key: 'reader',
    title: 'Reader channels',
    icon: 'bi-cloud-arrow-down',
    channels: store.channels.filter((ch) => ch.role !== 'writer'),
  },
]);
const writerCount = computed(() => store.channels.filter((ch) => ch.role === 'writer').length);
const readerCount = computed(() => store.channels.filter((ch) => ch.role === 'reader').length);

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

// How many peers the DHT announced for the channel. The number is a high
// water mark - a peer that drops out does not lower it, because the
// question it answers is whether the DHT found anybody at all.
function discoveredCount(ch: ChannelInfo | null | undefined): number {
  if (!ch) return 0;
  const n = Number(ch.peersDiscovered);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// The state of the DHT lookup as a short word: idle, searching, ready,
// failed or timeout.
function discoveryLabel(ch: ChannelInfo | null | undefined): string {
  if (!ch || ch.status !== 'running') return '\u2014';
  const state = ch.discovery || 'idle';
  if (state === 'searching') return 'searching';
  if (state === 'ready') return 'ready';
  if (state === 'failed') return 'failed';
  if (state === 'timeout') return 'timeout';
  return 'idle';
}

// A hint on the card when the channel runs but nobody was found. The text
// is empty when there is nothing to report - a connected channel does not
// need a line.
function discoveryNote(ch: ChannelInfo | null | undefined): string {
  if (!ch || ch.status !== 'running') return '';
  const peers = Number(ch.peers) || 0;
  const found = discoveredCount(ch);
  const state = ch.discovery || 'idle';
  const refreshes = Number(ch.discoveryRefreshes) || 0;
  const error = ch.discoveryError ? String(ch.discoveryError) : '';
  const again = refreshes > 0 ? ' The DHT lookup was repeated ' + refreshes + ' time(s).' : '';
  if (peers > 0) {
    if (!error && state !== 'failed') return '';
    return 'Connected to ' + peers + ' peer(s), but the DHT lookup failed' + (error ? ': ' + error : '.') + again;
  }
  if (error) {
    return 'No peers found yet - the DHT lookup failed: ' + error + again;
  }
  if (found > 0) {
    return 'The DHT found ' + found + ' peer(s), but none of them is connected yet (lookup: ' + state + ').' + again;
  }
  if (state === 'searching') {
    return 'No peers found yet - the DHT lookup is still running.' + again;
  }
  if (state === 'timeout') {
    return 'No peers found yet - the DHT lookup did not answer in time.' + again;
  }
  if (state === 'failed') {
    return 'No peers found yet - the DHT lookup failed.' + again;
  }
  if (state === 'idle') {
    return 'No peers found yet - the channel is waiting for the DHT.' + again;
  }
  return 'No peers found yet - the DHT answered, but it found nobody yet.' + again;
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
    document.querySelector('#createModal [data-bs-dismiss="modal"]')?.click();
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
    document.querySelector('#joinModal [data-bs-dismiss="modal"]')?.click();
    joinChannelId.value = '';
    joinLocalFolder.value = '';
    joinDescription.value = '';
  } catch (err) {
    showToast('Failed to join channel: ' + errorText(err), true);
  }
}

// Opens a dialog that may still be closing.
//
// A dialog that is closed runs an animation for a moment. A "show" during
// that animation is dropped by the dialog library - the dialog stays closed
// and the click looks like it did nothing. The dialog is opened as soon as it
// is really closed. If the closing never finishes, it is opened anyway after
// a moment - a dialog that can never be opened is worse than a slow one.
let pendingModalOpen = 0;
function showModalWhenReady(modal: Modal, modalEl: HTMLElement) {
  const isOpen = modalEl.classList.contains('show');
  const isVisible = modalEl.style.display !== 'none'
    && getComputedStyle(modalEl).display !== 'none';
  if (isVisible && !isOpen) {
    pendingModalOpen += 1;
    const token = pendingModalOpen;
    let opened = false;
    const openNow = () => {
      if (opened || token !== pendingModalOpen) return;
      opened = true;
      modal.show();
    };
    modalEl.addEventListener('hidden.bs.modal', openNow, { once: true });
    window.setTimeout(openNow, 600);
    return;
  }
  modal.show();
}

// Opens the editor for the description of a channel. Both roles use it - a
// writer publishes content and a reader only receives it, but both need a
// note that tells several channels apart.
function openDescriptionEditor(ch: ChannelInfo) {
  descriptionTarget.value = ch;
  descriptionText.value = ch.description || '';
  const modalEl = document.getElementById('descModal');
  if (!modalEl) return;
  if (!descModal) descModal = new Modal(modalEl);
  showModalWhenReady(descModal, modalEl);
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
function openRenameEditor(ch: ChannelInfo) {
  renameTarget.value = ch;
  renameText.value = ch.name || '';
  const modalEl = document.getElementById('renameModal');
  if (!modalEl) return;
  if (!renameModal) renameModal = new Modal(modalEl);
  showModalWhenReady(renameModal, modalEl);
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

async function startChannel(ch: ChannelInfo) {
  try {
    await store.startChannel(ch.id);
  } catch (err) {
    showToast(`Failed to start channel: ${errorText(err)}`, true);
  }
}

async function stopChannel(ch: ChannelInfo) {
  try {
    await store.stopChannel(ch.id);
  } catch (err) {
    showToast(`Failed to stop channel: ${errorText(err)}`, true);
  }
}

function confirmLeave(ch: ChannelInfo) {
  // Leaving removes the channel from this machine. The user decides whether
  // the local copy of the content is kept or deleted.
  confirmAction(
    'Leave Channel',
    `Leave channel "${ch.name}"?\nThe channel is removed from this machine. The local copy of the content can be kept or deleted.`,
    () => leaveChannel(ch, false),
    () => leaveChannel(ch, true),
    'Delete local data',
    'Keep local data'
  );
}

async function leaveChannel(ch: ChannelInfo, deleteLocalData: boolean) {
  try {
    await store.leaveChannel(ch.id, deleteLocalData);
    showToast(
      deleteLocalData
        ? `Left channel "${ch.name}" - the local data was deleted`
        : `Left channel "${ch.name}" - the local data was kept`
    );
  } catch (err) {
    showToast('Failed to leave channel: ' + errorText(err), true);
  }
}

function confirmDelete(ch: ChannelInfo) {
  confirmAction('Delete Channel', `Delete channel "${ch.name}"?\nThis will remove all hyperdrive storage data.`, async () => {
    try {
      await store.deleteChannel(ch.id);
      showToast(`Deleted channel "${ch.name}"`);
    } catch (err) {
      showToast('Failed to delete channel: ' + errorText(err), true);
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

// Only a reader can restore: the writer uploads its local folder into the
// channel, so there is nothing to restore from the drive.
const isReaderChannel = computed(() => channelInfoData.value?.role === 'reader');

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

// Restores the local copy of the channel content from the channel drive.
async function confirmRestoreFromDrive() {
  if (!channelInfoData.value) return;
  // A restore that is already running must not be started a second time.
  if (restoring.value || confirmDialogOpen.value) return;
  const id = channelInfoData.value.id;
  confirmAction(
    'Restore from drive',
    'Downloads the shared content of the channel into the local folder of this device.\n\nFiles that were deleted locally come back. Local changes to a shared file are overwritten by the content of the channel.',
    async () => {
      if (restoring.value) return;
      restoring.value = true;
      try {
        const result = await store.restoreFromDrive(id);
        await refreshChannelInfo();
        const count = result?.restored ?? 0;
        showToast(
          count > 0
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
</script>

<style scoped>

/* The page sits in a fixed frame: the window does not scroll, the content
   area does. The vertical rhythm below is tuned so that a page with one
   writer and one reader still fits into the default window without a
   scrollbar - only the paddings and the gaps are tightened, not the fonts. */
.home-page {
  padding-top: 0.8rem;
  padding-bottom: 0.8rem;
}
/* Bootstrap has no .min-w-0 utility - the flex children of the header and
   of the panels need it to be able to shrink inside their row. */
.min-w-0 {
  min-width: 0;
}

/* ---------------------------------------------------------------------------
   The overview page: a header, a row of counters and one card per channel.
   The surfaces use the translucent white of the dark theme, so they fit to
   the navbar and to the dialog of the channel info.
   --------------------------------------------------------------------------- */

.home-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 0.85rem;
}

.home-title {
  font-size: 1.55rem;
  font-weight: 600;
  margin: 0;
  letter-spacing: -0.01em;
}

.home-sub {
  color: var(--bs-secondary-color);
  font-size: 0.85rem;
  margin: 0.15rem 0 0;
}

.home-actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.home-actions .btn {
  border-radius: 10px;
  padding-inline: 0.9rem;
}

.home-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 0.85rem;
  margin-bottom: 0.85rem;
}

.home-stat {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.55rem 0.85rem;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--bs-border-color-translucent);
}

.home-stat-label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.68rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--bs-secondary-color);
}

.home-stat-value {
  font-size: 1.45rem;
  font-weight: 600;
  line-height: 1.15;
}

.home-groups {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.home-group {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.home-group-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.home-group-title {
  font-size: 0.95rem;
  font-weight: 600;
  margin: 0;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.home-group-count {
  font-size: 0.72rem;
  color: var(--bs-secondary-color);
  background: rgba(255, 255, 255, 0.05);
  border-radius: 999px;
  padding: 0.05rem 0.5rem;
}

.home-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
  gap: 0.9rem;
  align-items: start;
}

.ch-card {
  display: flex;
  flex-direction: column;
  gap: 0.62rem;
  padding: 0.85rem;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid var(--bs-border-color-translucent);
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
}

.ch-card:hover {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.16);
  transform: translateY(-1px);
}

.ch-card-head {
  display: flex;
  align-items: flex-start;
  gap: 0.7rem;
}

.ch-logo {
  width: 2.25rem;
  height: 2.25rem;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--bs-primary), var(--bs-info));
  color: #fff;
  font-size: 1.1rem;
}

.ch-head-text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.ch-name {
  font-size: 1rem;
  font-weight: 600;
  margin: 0;
}

.ch-role {
  font-size: 0.64rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.ch-id-row {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
}

.ch-id {
  font-size: 0.72rem;
  color: var(--bs-secondary-color);
  background: rgba(255, 255, 255, 0.05);
  border-radius: 6px;
  padding: 0.1rem 0.4rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.ch-copy {
  flex-shrink: 0;
  padding: 0 0.25rem;
  line-height: 1;
  color: var(--bs-secondary-color);
  border: none;
  background: transparent;
}

.ch-copy:hover,
.ch-copy:focus {
  color: #fff;
}

.ch-rename {
  flex-shrink: 0;
  padding: 0 0.25rem;
  line-height: 1;
  color: var(--bs-secondary-color);
  border: none;
  background: transparent;
}

.ch-rename:hover,
.ch-rename:focus {
  color: #fff;
}

.ch-status {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.7rem;
  padding: 0.18rem 0.55rem;
  border-radius: 999px;
  border: 1px solid transparent;
  white-space: nowrap;
}

.ch-status-dot {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 50%;
  background: currentColor;
}

.ch-status-running {
  background: rgba(25, 135, 84, 0.18);
  border-color: rgba(25, 135, 84, 0.4);
  color: #6ee7a8;
}

.ch-status-running .ch-status-dot {
  animation: ch-pulse 1.8s ease-in-out infinite;
}

.ch-status-stopped {
  background: rgba(255, 255, 255, 0.06);
  border-color: var(--bs-border-color-translucent);
  color: var(--bs-secondary-color);
}

.ch-status-pending {
  background: rgba(255, 193, 7, 0.16);
  border-color: rgba(255, 193, 7, 0.4);
  color: #ffd66b;
}

@keyframes ch-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

.ch-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.5rem;
  padding: 0.45rem 0.65rem;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--bs-border-color-translucent);
}

.ch-metric {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.ch-metric span {
  font-size: 0.64rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--bs-secondary-color);
}

.ch-metric strong {
  font-size: 0.85rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* The discovery line on the card. It only shows up when the channel runs
   without peers - it is a hint, not an error. */
.ch-discovery {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-top: 0.5rem;
  padding: 0.35rem 0.6rem;
  border-radius: 8px;
  font-size: 0.72rem;
  line-height: 1.35;
  color: var(--bs-warning-text-emphasis, #ffc107);
  background: rgba(255, 193, 7, 0.08);
  border: 1px solid rgba(255, 193, 7, 0.25);
}

.ch-discovery i {
  flex-shrink: 0;
}

.ch-discovery span {
  min-width: 0;
}

.ch-folder {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  font-size: 0.78rem;
  color: var(--bs-secondary-color);
}

/* The description of the channel and the button that edits it. */
.ch-desc {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  font-size: 0.78rem;
  color: var(--bs-secondary-color);
}

.ch-desc-btn {
  margin-left: auto;
  flex-shrink: 0;
  border-radius: 8px;
  padding: 0.05rem 0.35rem;
  line-height: 1;
}

.ch-actions {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 0.15rem;
}

.ch-actions .btn {
  border-radius: 8px;
}

/* The delete button sits on the right side of the action row. */
.ch-delete {
  margin-left: auto;
}

.home-empty {
  text-align: center;
  padding: 3rem 1rem;
  border-radius: 16px;
  border: 1px dashed var(--bs-border-color-translucent);
  background: rgba(255, 255, 255, 0.02);
}

.home-empty-icon {
  width: 4rem;
  height: 4rem;
  margin: 0 auto 1rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-size: 1.6rem;
  color: #fff;
  background: linear-gradient(135deg, var(--bs-primary), var(--bs-info));
}

.home-empty h3 {
  font-size: 1.15rem;
  font-weight: 600;
}

.home-empty p {
  max-width: 28rem;
  margin: 0.4rem auto 1.25rem;
  font-size: 0.9rem;
}

.home-empty-actions {
  display: flex;
  justify-content: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

@media (max-width: 900px) {
  .home-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .ch-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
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
