// desktop/src/renderer/lib/channelStatus.ts
//
// The state of a channel, derived from the fields of the contract.
//
// Every function here only looks at a channel and returns what the user
// should see. The card and the channel info dialog both need these values,
// so they live in one place instead of being computed twice.
//
// The names of the states are translated - they follow the language of the
// interface that the user has chosen.

import type { ChannelInfo } from '../store/channel';
import { joinSentences, t } from './i18n';

// The name of the state of a channel in the language of the interface.
// A state that the app does not know is shown as it came from the backend.
export function statusLabel(status: string): string {
  if (status === 'running') return t('status.running');
  if (status === 'stopped') return t('status.stopped');
  if (status === 'starting') return t('status.starting');
  if (status === 'stopping') return t('status.stopping');
  return status;
}

// The name of the role of a channel in the language of the interface.
export function roleLabel(role: string): string {
  if (role === 'writer') return t('role.writer');
  if (role === 'reader') return t('role.reader');
  return role;
}

// The badge of the channel info dialog.
export function statusClass(status: string): string {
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
export function statusPillClass(status: string): string {
  const map: Record<string, string> = {
    running: 'ch-status-running',
    stopped: 'ch-status-stopped',
    starting: 'ch-status-pending',
    stopping: 'ch-status-pending',
  };
  return map[status] || 'ch-status-stopped';
}

// How many peers the DHT announced for the channel. The number is a high
// water mark - a peer that drops out does not lower it, because the
// question it answers is whether the DHT found anybody at all.
export function discoveredCount(ch: ChannelInfo | null | undefined): number {
  if (!ch) return 0;
  const n = Number(ch.peersDiscovered);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// The state of the DHT lookup as a short word: idle, searching, ready,
// failed or timeout.
export function discoveryLabel(ch: ChannelInfo | null | undefined): string {
  if (!ch || ch.status !== 'running') return '\u2014';
  return discoveryStateLabel(ch.discovery || 'idle');
}

// The name of a state of the DHT lookup.
function discoveryStateLabel(state: string): string {
  if (state === 'searching') return t('discovery.label.searching');
  if (state === 'ready') return t('discovery.label.ready');
  if (state === 'failed') return t('discovery.label.failed');
  if (state === 'timeout') return t('discovery.label.timeout');
  return t('discovery.label.idle');
}

// A hint on the card when the channel runs but nobody was found. The text
// is empty when there is nothing to report - a connected channel does not
// need a line.
export function discoveryNote(ch: ChannelInfo | null | undefined): string {
  if (!ch || ch.status !== 'running') return '';
  const peers = Number(ch.peers) || 0;
  const found = discoveredCount(ch);
  const state = ch.discovery || 'idle';
  const refreshes = Number(ch.discoveryRefreshes) || 0;
  const error = ch.discoveryError ? String(ch.discoveryError) : '';
  const again = refreshes > 0 ? t('discovery.note.again', { times: refreshes }) : '';
  if (peers > 0) {
    if (!error && state !== 'failed') return '';
    return joinSentences([
      error
        ? t('discovery.note.connectedFailedWithError', { peers, error })
        : t('discovery.note.connectedFailed', { peers }),
      again,
    ]);
  }
  if (error) {
    return joinSentences([t('discovery.note.noPeersWithError', { error }), again]);
  }
  if (found > 0) {
    return joinSentences([
      t('discovery.note.foundNone', { found, state: discoveryStateLabel(state) }),
      again,
    ]);
  }
  if (state === 'searching') {
    return joinSentences([t('discovery.note.searching'), again]);
  }
  if (state === 'timeout') {
    return joinSentences([t('discovery.note.timeout'), again]);
  }
  if (state === 'failed') {
    return joinSentences([t('discovery.note.failed'), again]);
  }
  if (state === 'idle') {
    return joinSentences([t('discovery.note.idle'), again]);
  }
  return joinSentences([t('discovery.note.answeredNobody'), again]);
}
