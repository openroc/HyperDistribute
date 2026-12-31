<!-- desktop/src/renderer/views/Channels.vue -->
<!--
  The home page: the list of the channels and the dialogs that belong to
  them.

  The view only orchestrates - every part that has a state of its own lives
  in a component of its own:
    - ChannelCard          one channel of the list
    - ChannelFormModals    create and join a channel
    - ChannelEditModals    the description and the name of a channel
    - ChannelHistoryModal  the version history and the rollback
    - ChannelInfoModal     the information and the two file trees
-->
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
        <h2 class="home-title">{{ t('home.title') }}</h2>
        <p class="home-sub">{{ t('home.subtitle') }}</p>
      </div>
      <div class="home-actions">
        <button class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#createModal">
          <i class="bi bi-plus-circle"></i> {{ t('home.create') }}
        </button>
        <button class="btn btn-outline-light" data-bs-toggle="modal" data-bs-target="#joinModal">
          <i class="bi bi-box-arrow-in-right"></i> {{ t('home.join') }}
        </button>
      </div>
    </header>

    <!-- Overview: every number is counted from the channel list in the
         renderer, the backend contract stays untouched. -->
    <section class="home-stats">
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-collection"></i> {{ t('home.stat.channels') }}</span>
        <strong class="home-stat-value">{{ store.channels.length }}</strong>
      </div>
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-broadcast"></i> {{ t('home.stat.running') }}</span>
        <strong class="home-stat-value">{{ runningCount }}</strong>
      </div>
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-cloud-arrow-up"></i> {{ t('home.stat.writers') }}</span>
        <strong class="home-stat-value">{{ writerCount }}</strong>
      </div>
      <div class="home-stat">
        <span class="home-stat-label"><i class="bi bi-cloud-arrow-down"></i> {{ t('home.stat.readers') }}</span>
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
            <ChannelCard
              v-for="ch in group.channels"
              :key="ch.id"
              :ch="ch"
              @rename="openRenameEditor"
              @copy-id="copyId"
              @edit-description="openDescriptionEditor"
              @start="startChannel"
              @stop="stopChannel"
              @info="showChannelInfo"
              @history="openHistory"
              @leave="confirmLeave"
              @delete="confirmDelete"
            />
          </div>
        </div>
      </template>
    </section>

    <!-- Nothing to show yet -->
    <section v-else class="home-empty">
      <div class="home-empty-icon"><i class="bi bi-hdd-network"></i></div>
      <h3>{{ t('home.empty.title') }}</h3>
      <p class="text-muted">{{ t('home.empty.text') }}</p>
      <div class="home-empty-actions">
        <button class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#createModal">
          <i class="bi bi-plus-circle"></i> {{ t('home.create') }}
        </button>
        <button class="btn btn-outline-light" data-bs-toggle="modal" data-bs-target="#joinModal">
          <i class="bi bi-box-arrow-in-right"></i> {{ t('home.join') }}
        </button>
      </div>
    </section>

    <ChannelFormModals />
    <ChannelEditModals ref="editModals" />
    <ChannelHistoryModal ref="historyModal" />
    <ChannelInfoModal ref="infoModal" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useChannelStore, type ChannelInfo } from '../store/channel';
import ChannelCard from '../components/ChannelCard.vue';
import ChannelFormModals from '../components/ChannelFormModals.vue';
import ChannelEditModals from '../components/ChannelEditModals.vue';
import ChannelHistoryModal from '../components/ChannelHistoryModal.vue';
import ChannelInfoModal from '../components/ChannelInfoModal.vue';
import { confirmAction, copyToClipboard, errorText, removeOpenConfirmModals, showToast } from '../lib/feedback';
import { useI18n } from '../lib/i18n';

const { t } = useI18n();

const store = useChannelStore();

// The dialogs that are opened by the view. They own their state themselves.
const editModals = ref<InstanceType<typeof ChannelEditModals> | null>(null);
const historyModal = ref<InstanceType<typeof ChannelHistoryModal> | null>(null);
const infoModal = ref<InstanceType<typeof ChannelInfoModal> | null>(null);

let listenStatusCleanup: (() => void) | null = null;

// The numbers of the overview cards - counted from the channel list.
const runningCount = computed(() => store.channels.filter((ch) => ch.status === 'running').length);

// The channels of the home page, grouped by their role. A writer channel
// publishes content, a reader channel only receives it - the two are shown
// in separate groups so that several channels stay apart.
const channelGroups = computed(() => [
  {
    key: 'writer',
    title: t('home.group.writer'),
    icon: 'bi-cloud-arrow-up',
    channels: store.channels.filter((ch) => ch.role === 'writer'),
  },
  {
    key: 'reader',
    title: t('home.group.reader'),
    icon: 'bi-cloud-arrow-down',
    channels: store.channels.filter((ch) => ch.role !== 'writer'),
  },
]);
const writerCount = computed(() => store.channels.filter((ch) => ch.role === 'writer').length);
const readerCount = computed(() => store.channels.filter((ch) => ch.role === 'reader').length);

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
  // A confirmation dialog that is still open belongs to the page - it has to
  // go away with it.
  removeOpenConfirmModals();
});

async function startChannel(ch: ChannelInfo) {
  try {
    await store.startChannel(ch.id);
  } catch (err) {
    showToast(t('toast.startFailed', { error: errorText(err) }), true);
  }
}

async function stopChannel(ch: ChannelInfo) {
  try {
    await store.stopChannel(ch.id);
  } catch (err) {
    showToast(t('toast.stopFailed', { error: errorText(err) }), true);
  }
}

function confirmLeave(ch: ChannelInfo) {
  // Leaving removes the channel from this machine. The user decides whether
  // the local copy of the content is kept or deleted.
  confirmAction(
    t('confirm.leave.title'),
    t('confirm.leave.body', { name: ch.name }),
    () => leaveChannel(ch, false),
    () => leaveChannel(ch, true),
    t('confirm.leave.deleteLocalData'),
    t('confirm.leave.keepLocalData')
  );
}

async function leaveChannel(ch: ChannelInfo, deleteLocalData: boolean) {
  try {
    await store.leaveChannel(ch.id, deleteLocalData);
    showToast(
      deleteLocalData
        ? t('toast.leftDeleted', { name: ch.name })
        : t('toast.leftKept', { name: ch.name })
    );
  } catch (err) {
    showToast(t('toast.leaveFailed', { error: errorText(err) }), true);
  }
}

function confirmDelete(ch: ChannelInfo) {
  confirmAction(t('confirm.delete.title'), t('confirm.delete.body', { name: ch.name }), async () => {
    try {
      await store.deleteChannel(ch.id);
      showToast(t('toast.deleted', { name: ch.name }));
    } catch (err) {
      showToast(t('toast.deleteFailed', { error: errorText(err) }), true);
    }
  });
}

// Puts the id of a channel on the clipboard.
function copyId(ch: ChannelInfo) {
  copyToClipboard(ch.id, t('common.channelId'));
}

// Opens the editor of the description of a channel.
function openDescriptionEditor(ch: ChannelInfo) {
  editModals.value?.openDescription(ch);
}

// Opens the editor of the name of a channel.
function openRenameEditor(ch: ChannelInfo) {
  editModals.value?.openRename(ch);
}

// Opens the version history of a channel.
function openHistory(ch: ChannelInfo) {
  historyModal.value?.open(ch);
}

// Opens the information of a channel.
function showChannelInfo(ch: ChannelInfo) {
  infoModal.value?.open(ch);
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
}
</style>
