// desktop/src/renderer/lib/format.ts
//
// The pure formatting helpers of the renderer.
//
// They are used by several components (the card, the channel info dialog),
// so they live here instead of being copied into every component that shows
// a number. Nothing in this file touches the DOM - every function only
// looks at its argument and returns a string.

// The longest description a channel may carry.
export const MAX_DESCRIPTION_LENGTH = 500;

// The size of a channel as it is shown on the card: the folder size in MB.
export function formatSize(bytes: number): string {
  const n = Number(bytes) || 0;
  if (!n) return '0 MB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

// The size of a single file - a file tree shows it in the unit that fits.
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// How long the channel has been running.
export function formatUptime(minutes: number | null | undefined): string {
  const m = Number(minutes) || 0;
  if (m <= 0) return '—';
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ' + (m % 60) + ' min';
  return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
}
