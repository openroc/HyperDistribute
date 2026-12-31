<!-- desktop/src/renderer/components/ChannelCard.vue -->
<!--
  One channel on the home page. The card only shows the channel - every
  action is reported to the view through an event, so the card does not
  know how a channel is started or rolled back.
-->
<template>
  <article class="ch-card">
    <div class="ch-card-head">
      <div class="ch-logo"><i class="bi bi-hdd-network"></i></div>
      <div class="ch-head-text min-w-0">
        <div class="d-flex align-items-center gap-2 min-w-0">
          <h3 class="ch-name text-truncate min-w-0" :title="ch.name">{{ ch.name }}</h3>
          <span class="badge ch-role" :class="ch.role === 'writer' ? 'bg-success' : 'bg-info'">{{ roleLabel(ch.role) }}</span>
          <button class="btn btn-sm ch-rename" :title="t('card.action.rename')" @click="$emit('rename', ch)">
            <i class="bi bi-pencil"></i>
          </button>
        </div>
        <div class="ch-id-row">
          <code class="ch-id" :title="ch.id">{{ ch.id }}</code>
          <button class="btn btn-sm ch-copy" :title="t('card.action.copyId')" @click="$emit('copy-id', ch)">
            <i class="bi bi-clipboard"></i>
          </button>
        </div>
      </div>
      <span class="ch-status" :class="statusPillClass(ch.status)">
        <span class="ch-status-dot"></span>{{ statusLabel(ch.status) }}
      </span>
    </div>

    <div class="ch-metrics">
      <div class="ch-metric"><span>{{ t('card.metric.size') }}</span><strong>{{ formatSize(ch.size) }}</strong></div>
      <div class="ch-metric"><span>{{ t('card.metric.version') }}</span><strong>{{ ch.status === 'running' ? ch.version : '—' }}</strong></div>
      <div class="ch-metric" :title="t('card.peersHint')"><span>{{ t('card.metric.peers') }}</span><strong>{{ ch.status === 'running' ? ch.peers : '—' }}</strong></div>
      <div class="ch-metric"><span>{{ t('card.metric.uptime') }}</span><strong>{{ formatUptime(ch.time) }}</strong></div>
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
      <span class="text-truncate" :class="{ 'text-muted': !ch.description }">{{ ch.description || t('card.description.empty') }}</span>
      <button class="btn btn-sm ch-desc-btn" :title="t('card.action.editDescription')" @click="$emit('edit-description', ch)">
        <i class="bi bi-text-paragraph"></i>
      </button>
    </div>

    <div class="ch-actions">
      <button v-if="ch.status === 'stopped'" class="btn btn-sm btn-success" @click="$emit('start', ch)">
        <i class="bi bi-play-fill"></i> {{ t('card.action.start') }}
      </button>
      <button v-else class="btn btn-sm btn-warning" @click="$emit('stop', ch)">
        <i class="bi bi-stop-fill"></i> {{ t('card.action.stop') }}
      </button>
      <button class="btn btn-sm btn-outline-info" @click="$emit('info', ch)">
        <i class="bi bi-info-circle"></i> {{ t('card.action.info') }}
      </button>
      <!-- Only the writer has a version history: a reader only
           receives the content and cannot roll it back. A stopped
           channel has no drive, so there is nothing to read. -->
      <button v-if="ch.role === 'writer' && ch.status !== 'stopped'" class="btn btn-sm btn-outline-warning" @click="$emit('history', ch)">
        <i class="bi bi-clock-history"></i> {{ t('card.action.history') }}
      </button>
      <button v-if="ch.role === 'reader'" class="btn btn-sm btn-outline-danger" @click="$emit('leave', ch)">
        <i class="bi bi-box-arrow-left"></i> {{ t('card.action.leave') }}
      </button>
      <button class="btn btn-sm btn-outline-danger ch-delete" @click="$emit('delete', ch)">
        <i class="bi bi-trash"></i> {{ t('card.action.delete') }}
      </button>
    </div>
  </article>
</template>

<script setup lang="ts">
import type { ChannelInfo } from '../store/channel';
import { formatSize, formatUptime } from '../lib/format';
import { discoveryNote, roleLabel, statusLabel, statusPillClass } from '../lib/channelStatus';
import { useI18n } from '../lib/i18n';

const { t } = useI18n();

defineOptions({ name: 'ChannelCard' });

defineProps<{ ch: ChannelInfo }>();

defineEmits<{
  (e: 'rename', ch: ChannelInfo): void;
  (e: 'copy-id', ch: ChannelInfo): void;
  (e: 'edit-description', ch: ChannelInfo): void;
  (e: 'start', ch: ChannelInfo): void;
  (e: 'stop', ch: ChannelInfo): void;
  (e: 'info', ch: ChannelInfo): void;
  (e: 'history', ch: ChannelInfo): void;
  (e: 'leave', ch: ChannelInfo): void;
  (e: 'delete', ch: ChannelInfo): void;
}>();
</script>

<style scoped>
/* Bootstrap has no .min-w-0 utility - the flex children of the head need
   it to be able to shrink inside their row. */
.min-w-0 {
  min-width: 0;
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

@media (max-width: 900px) {
  .ch-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
