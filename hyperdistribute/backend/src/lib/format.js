// backend/src/lib/format.js
//
// The formatting of the channels. Nothing in here touches the file
// system, the network or the terminal: every function takes the values it
// formats and returns text.
//
// It lives in its own file so that the command line, the tests and the
// desktop side can format a channel without pulling in the whole screen -
// the screen needs blessed, the formatters do not.
// The roles of a channel - the values are the ones the backend uses.
const ROLE_WRITER = 'writer';

const ROLE_READER = 'reader';

// The order of the groups in the table: the channels that publish content
// come first, the channels that only receive it come second - the same order
// as in the desktop application.
const ROLE_ORDER = [ROLE_WRITER, ROLE_READER];

const ROLE_LABELS = { writer: 'Writers', reader: 'Readers' };

// The columns of the channel table. The widths have to fit into the width of
// the panel - the table cuts the text that is too long.
const HEADERS = ['Name', 'Role', 'Status', 'Size', 'Ver', 'Peers', 'Uptime', 'Description'];

const COLUMN_WIDTHS = [20, 7, 9, 9, 6, 6, 8, 44];

// The smallest width of every column. Below that the text is cut off
// anyway - a terminal that is too narrow for them cannot show a table
// that is readable, no matter how the widths are chosen.
const MIN_COLUMN_WIDTHS = [12, 6, 6, 8, 4, 5, 7, 10];

// The value that is shown when there is nothing to show. The desktop
// application uses the same sign for the version and for the peers of a
// channel that is not running.
const EMPTY_VALUE = '—';

// The table of the TUI interprets "{...}" as a style tag. A name or a
// description that contains a brace would be mangled in the table, so the
// braces are replaced for the table only - the report of a channel keeps the
// original text.
function sanitizeForTable(text) {
  return String(text === null || text === undefined ? '' : text).replace(/[{}]/g, '·');
}

// The widths of the columns that fit into a terminal of a given width.
//
// The description gives way first - the other columns carry the numbers
// that identify a channel. The result is used both for the table of the
// screen and for the text of the rows, so that a cell is never longer
// than its column.
function fitTableLayout(availableWidth, spacing = 1) {
  const count = COLUMN_WIDTHS.length;
  const usable = Math.max(count, Number(availableWidth) || 0);
  let gap = Math.max(0, Number(spacing) || 0);
  const widths = COLUMN_WIDTHS.slice();
  const order = [7, 0, 2, 3, 6, 1, 5, 4];

  // The columns are cut down to their minimum width first.
  const shrink = () => {
    const budget = usable - gap * count;
    let total = widths.reduce((sum, value) => sum + value, 0);
    for (const index of order) {
      if (total <= budget) break;
      const cut = Math.min(widths[index] - MIN_COLUMN_WIDTHS[index], total - budget);
      if (cut <= 0) continue;
      widths[index] -= cut;
      total -= cut;
    }
    return total;
  };

  let total = shrink();
  if (total + gap * count > usable) {
    // Even the smallest columns do not fit with the spacing between them -
    // the spacing goes first.
    gap = 0;
    total = shrink();
  }
  if (total > usable) {
    // A terminal that is too narrow even for the smallest columns. The
    // table must not be wider than the screen - the text is cut off then.
    for (const index of order) {
      if (total <= usable) break;
      const cut = Math.min(widths[index] - 1, total - usable);
      if (cut <= 0) continue;
      widths[index] -= cut;
      total -= cut;
    }
  }
  return { widths, spacing: gap };
}

// The widths of the columns that fit into a terminal of a given width.
function fitColumnWidths(availableWidth, spacing = 1) {
  return fitTableLayout(availableWidth, spacing).widths;
}

// The size of a channel in MB - the same wording as the desktop application.
function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '0 MB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

// The size of a single file.
function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return '';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// The uptime of a channel. A channel that never ran has no uptime.
function formatUptime(minutes) {
  const m = Number(minutes) || 0;
  if (m <= 0) return EMPTY_VALUE;
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ' + (m % 60) + ' min';
  return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
}

// The version of the drive of a channel. A channel that is not running has
// no drive - a "0" would look like a version instead of "nothing to show".
function formatVersion(channel) {
  if (!channel || channel.status !== 'running') return EMPTY_VALUE;
  const version = Number(channel.version);
  if (!Number.isFinite(version)) return EMPTY_VALUE;
  return String(version);
}

// The peers that are connected to the channel right now. A channel that is
// not running cannot have peers.
function formatPeers(channel) {
  if (!channel || channel.status !== 'running') return EMPTY_VALUE;
  const peers = Number(channel.peers);
  if (!Number.isFinite(peers)) return EMPTY_VALUE;
  return String(peers);
}

// The peers that the DHT found for the channel.
//
// A peer that cannot be connected is dropped from the swarm after a few
// tries - the number of the peers that the DHT announced does not shrink
// because of that. It is the answer to the question "did the DHT find
// anybody at all?".
function formatDiscovered(info) {
  if (!info || !info.running) return EMPTY_VALUE;
  const discovered = Number(info.peersDiscovered);
  if (!Number.isFinite(discovered)) return EMPTY_VALUE;
  return String(discovered);
}

// The state of the DHT lookup of the channel.
//
// The state is about the lookup, not about the peers: a lookup that
// answered can still have found nobody.
function formatDiscovery(info) {
  if (!info || !info.running) return EMPTY_VALUE;
  const state = String(info.discovery || '').trim();
  return state || EMPTY_VALUE;
}

// A text that is too long for its column is cut off.
function truncateText(text, width) {
  const value = String(text === null || text === undefined ? '' : text);
  const max = Number(width) || 0;
  if (max <= 0) return value;
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return value.slice(0, max - 1) + '…';
}

// The numbers of the statistics bar.
//
// They are counted from the list of the channels - exactly like the desktop
// application does it. A second place that counts the same numbers would
// only be able to disagree with this one.
function summarizeChannels(channels) {
  const list = (Array.isArray(channels) ? channels : []).filter(Boolean);
  let running = 0;
  let writers = 0;
  let readers = 0;
  for (const channel of list) {
    if (channel.role === ROLE_WRITER) writers += 1;
    else if (channel.role === ROLE_READER) readers += 1;
    if (channel.status === 'running') running += 1;
  }
  return { channels: list.length, running, writers, readers };
}

// The text of the statistics bar.
function formatSummary(channels) {
  const summary = summarizeChannels(channels);
  return 'Channels: ' + summary.channels
    + '   Running: ' + summary.running
    + '   Writers: ' + summary.writers
    + '   Readers: ' + summary.readers;
}

// One row of the table.
function buildChannelRow(channel, widths = COLUMN_WIDTHS) {
  const columns = Array.isArray(widths) && widths.length === COLUMN_WIDTHS.length
    ? widths
    : COLUMN_WIDTHS;
  return [
    truncateText(sanitizeForTable(channel.name || ''), columns[0]),
    channel.role || '',
    channel.status || '',
    formatSize(channel.size),
    formatVersion(channel),
    formatPeers(channel),
    formatUptime(channel.time),
    truncateText(sanitizeForTable(channel.description || ''), columns[7]),
  ];
}

// The rows of the table.
//
// The channels are grouped by their role: the writers first, the readers
// second. Every group starts with a line that names it - the same order as
// in the desktop application.
//
// The kinds say which row is a channel and which row is the head of a
// group: the table has to know the difference to count the channels that
// are shown.
function buildChannelRowsWithKinds(channels, widths = COLUMN_WIDTHS) {
  const list = (Array.isArray(channels) ? channels : []).filter(Boolean);
  const rows = [];
  const kinds = [];
  const grouped = [];
  for (const role of ROLE_ORDER) {
    const group = list.filter((channel) => channel.role === role);
    if (group.length) grouped.push({ role, channels: group });
  }
  // A channel with a role that this version does not know is not lost - it
  // is listed at the end.
  const known = grouped.flatMap((group) => group.channels);
  const others = list.filter((channel) => !known.includes(channel));
  if (others.length) grouped.push({ role: 'other', channels: others });

  for (const group of grouped) {
    const label = ROLE_LABELS[group.role] || 'Other';
    rows.push([label + ' (' + group.channels.length + ')', '', '', '', '', '', '', '']);
    kinds.push('group');
    for (const channel of group.channels) {
      rows.push(buildChannelRow(channel, widths));
      kinds.push('channel');
    }
  }
  return { rows, kinds };
}

// The rows of the table.
function buildChannelRows(channels, widths = COLUMN_WIDTHS) {
  return buildChannelRowsWithKinds(channels, widths).rows;
}

// One entry of a file listing.
//
// `shared` is undefined when it cannot be told - the drive of a channel
// that is not running is not available. The entry then gets no mark instead
// of a wrong one.
function formatFileEntry(entry, withSharedMark) {
  const name = entry && entry.name ? entry.name : '';
  const isDir = !!(entry && entry.isDir);
  const size = isDir ? '' : ' (' + formatBytes(entry.size) + ')';
  let mark = '';
  if (withSharedMark) {
    if (entry && entry.shared === true) mark = ' [shared]';
    else if (entry && entry.shared === false) mark = ' [local only]';
  }
  return '  ' + name + size + mark;
}

// The report of one channel.
//
// It shows the same information as the "Channel Info" dialog of the desktop
// application: the metrics of the channel, the content of the local folder
// of this device and the shared content of the channel drive. The two
// listings are never mixed up - the local folder is what this device has,
// the drive is what the channel shares.
function formatChannelInfo(info, filter) {
  if (!info) return ['The channel does not exist.'];
  // The filter is the one of the desktop application: only the entries
  // whose name contains the text are shown.
  const needle = String(filter === null || filter === undefined ? '' : filter).trim().toLowerCase();
  const matches = (entry) => !needle
    || String(entry && entry.name ? entry.name : '').toLowerCase().indexOf(needle) >= 0;
  const lines = [];
  lines.push('Channel: ' + (info.name || ''));
  lines.push('  id: ' + (info.id || ''));
  lines.push('  role: ' + (info.role || ''));
  lines.push('  status: ' + (info.status || ''));
  // A channel in the repair state does not sync: the local folder is not in
  // a known state after a failed rollback.
  if (info.needsRepair) {
    lines.push('  needs repair: the local folder has to be restored from the drive (restore <id>)');
  }
  lines.push('  description: ' + (info.description ? info.description : EMPTY_VALUE));
  lines.push('  size: ' + formatSize(info.size));
  lines.push('  version: ' + (info.running ? info.version : EMPTY_VALUE));
  lines.push('  peers: ' + (info.running ? info.peers : EMPTY_VALUE));
  lines.push('  discovered: ' + formatDiscovered(info));
  lines.push('  discovery: ' + formatDiscovery(info));
  if (info.discoveryError) lines.push('  discovery error: ' + info.discoveryError);
  lines.push('  uptime: ' + formatUptime(info.time));
  lines.push('  local folder: ' + (info.localDataFolder || EMPTY_VALUE));
  lines.push('  storage: ' + (info.storage || EMPTY_VALUE));
  lines.push('');

  const allLocalFiles = Array.isArray(info.files) ? info.files : [];
  const localFiles = allLocalFiles.filter(matches);
  if (needle) {
    lines.push('Local folder (this device): ' + localFiles.length + ' of '
      + allLocalFiles.length + ' entries match "' + filter + '"');
  } else {
    lines.push('Local folder (this device): '
      + (info.localFileCount || 0) + ' files, ' + (info.localDirCount || 0) + ' folders');
  }
  for (const entry of localFiles) lines.push(formatFileEntry(entry, true));
  if (info.fileCountTruncated) {
    lines.push('  ... only the first ' + allLocalFiles.length + ' of ' + (info.fileCount || 0) + ' entries are shown');
  }
  if (!localFiles.length) {
    lines.push(needle ? '  (no entry matches the filter)' : '  (the local folder is empty)');
  }
  lines.push('');

  lines.push('Shared content (channel drive):');
  if (info.driveFileCount === null || info.driveFileCount === undefined) {
    // The drive of a channel that is not running is not available - the
    // difference to a drive that exists but cannot be read is important.
    lines.push('  ' + (info.driveScanFailed ? 'could not be read' : 'drive not available'));
  } else {
    const allDriveFiles = Array.isArray(info.driveFiles) ? info.driveFiles : [];
    const driveFiles = allDriveFiles.filter(matches);
    if (needle) {
      lines.push('  ' + driveFiles.length + ' of ' + allDriveFiles.length
        + ' entries match "' + filter + '"');
    } else {
      lines.push('  ' + info.driveFileCount + ' files, ' + (info.driveDirCount || 0) + ' folders');
    }
    for (const entry of driveFiles) lines.push(formatFileEntry(entry, false));
    if (info.driveFileCountTruncated) {
      // The real number of the entries of the drive - without it the user
      // cannot tell whether five entries are all there are.
      const driveTotal = (info.driveFileCount || 0) + (info.driveDirCount || 0);
      lines.push('  ... only the first ' + allDriveFiles.length + ' of ' + driveTotal + ' entries are shown');
    }
    if (!driveFiles.length) {
      lines.push(needle ? '  (no entry matches the filter)' : '  (the channel drive is empty)');
    }
  }
  return lines;
}

// The report of the runtime of the application - the same information as the
// About page of the desktop application.
function formatRuntimeInfo(info) {
  if (!info) return ['The runtime information is not available.'];
  const lines = [];
  lines.push('HyperDistribute');
  lines.push('  version: ' + (info.version || EMPTY_VALUE));
  lines.push('  license: ' + (info.license || EMPTY_VALUE));
  lines.push('  author: ' + (info.author || EMPTY_VALUE));
  lines.push('  description: ' + (info.description || EMPTY_VALUE));
  lines.push('  node: ' + (info.node || EMPTY_VALUE));
  lines.push('  platform: ' + (info.platform || EMPTY_VALUE) + ' (' + (info.arch || EMPTY_VALUE) + ')');
  return lines;
}
module.exports = {
  ROLE_WRITER,
  ROLE_READER,
  ROLE_ORDER,
  ROLE_LABELS,
  HEADERS,
  COLUMN_WIDTHS,
  MIN_COLUMN_WIDTHS,
  EMPTY_VALUE,
  sanitizeForTable,
  fitTableLayout,
  fitColumnWidths,
  formatSize,
  formatBytes,
  formatUptime,
  formatVersion,
  formatPeers,
  formatDiscovered,
  formatDiscovery,
  truncateText,
  summarizeChannels,
  formatSummary,
  buildChannelRow,
  buildChannelRowsWithKinds,
  buildChannelRows,
  formatFileEntry,
  formatChannelInfo,
  formatRuntimeInfo,
};
