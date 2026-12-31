// desktop/src/renderer/lib/channelStatus.ts
//
// The state of a channel, derived from the fields of the contract.
//
// Every function here is pure: it looks at a channel and returns what the
// user should see. The card and the channel info dialog both need these
// values, so they live in one place instead of being computed twice.

import type { ChannelInfo } from '../store/channel';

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
export function discoveryNote(ch: ChannelInfo | null | undefined): string {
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
