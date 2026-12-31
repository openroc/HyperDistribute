// desktop/src/renderer/lib/format.ts
//
// The pure formatting helpers of the renderer.
//
// They are used by several components (the card, the channel info dialog),
// so they live here instead of being copied into every component that shows
// a number. Nothing in this file touches the DOM - every function only
// looks at its argument and returns a string.
//
// The duration is translated: it reads the current language of the interface,
// so the text follows the language the user has chosen.

import { t } from './i18n';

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
  if (m < 60) return t('format.minutes', { value: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('format.hours', { value: h, rest: m % 60 });
  return t('format.days', { value: Math.floor(h / 24), rest: h % 24 });
}
