// backend/src/lib/screen.js

const blessed = require('blessed');
const contrib = require('blessed-contrib');
const { EventEmitter } = require('events');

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
function buildChannelRows(channels, widths = COLUMN_WIDTHS) {
  const list = (Array.isArray(channels) ? channels : []).filter(Boolean);
  const rows = [];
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
    for (const channel of group.channels) rows.push(buildChannelRow(channel, widths));
  }
  return rows;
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
  lines.push('  description: ' + (info.description ? info.description : EMPTY_VALUE));
  lines.push('  size: ' + formatSize(info.size));
  lines.push('  version: ' + (info.running ? info.version : EMPTY_VALUE));
  lines.push('  peers: ' + (info.running ? info.peers : EMPTY_VALUE));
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
    lines.push('  ... only the first ' + localFiles.length + ' of ' + (info.fileCount || 0) + ' entries are shown');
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
      lines.push('  ... only the first ' + driveFiles.length + ' entries are shown');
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

class MainScreen extends EventEmitter {
  constructor() {
    super();
    this.screen = null;
    this.statsPanel = null;
    this.drivePanel = null;
    this.logPanel = null;
    this.inputPanel = null;
    this.driveData = [];
    this.columnWidths = COLUMN_WIDTHS.slice();
    this.columnSpacing = 1;
  }

  render() {
    // The screen and its widgets are built once. Creating a new blessed screen
    // for every redraw stacked the screens on top of each other and piled up
    // stdin listeners, so a key press could trigger the exit more than once.
    if (!this.screen) {
      this._createScreen();
    }

    this.screen.render();
  }

  _createScreen() {
    this.screen = blessed.screen({
      smartCSR: true,
      title: 'HyperDistribute P2P',
      fullUnicode: true,
    });

    // The numbers of the channels - the same bar as in the desktop application.
    this.statsPanel = blessed.box({
      label: 'Overview',
      tags: false,
      border: { type: 'line', fg: 'cyan' },
      style: { fg: 'white' },
      top: 0,
      left: 0,
      width: '100%',
      height: 3,
      content: formatSummary([]),
    });

    // Channel table (contrib.table)
    this.drivePanel = contrib.table({
      label: 'Channels',
      fg: 'white',
      selectedFg: 'white',
      selectedBg: 'lightblue',
      interactive: false,
      keys: true,
      border: { type: 'line', fg: 'cyan' },
      columnSpacing: 1,
      columnWidth: COLUMN_WIDTHS,
      data: { headers: HEADERS, data: [] },
      top: 3,
      left: 0,
      width: '100%',
      height: 20,
    });

    // Log panel
    this.logPanel = contrib.log({
      label: 'Logs',
      fg: 'white',
      selectedFg: 'green',
      mouse: true,
      alwaysScroll: true,
      scrollable: true,
      border: { type: 'line', fg: 'green' },
      top: 23,
      left: 0,
      width: '100%',
      height: 10,
    });

    // Command input
    this.inputPanel = blessed.textbox({
      bottom: 0,
      left: 0,
      height: 1,
      width: '100%',
      keys: true,
      mouse: false,
      inputOnFocus: true,
      style: {
        fg: 'white',
        bg: 'blue',
      },
    });

    this.screen.append(this.statsPanel);
    this.screen.append(this.drivePanel);
    this.screen.append(this.logPanel);
    this.screen.append(this.inputPanel);

    // The rows of the panels depend on the height of the terminal.
    this._layout();
    this.screen.on('resize', () => {
      this._layout();
      this.screen.render();
    });

    this.inputPanel.key('enter', () => {
      const value = this.inputPanel.getValue();
      this.inputPanel.clearValue();
      if (value.trim()) {
        this.emit('command', value.trim());
      }
      this.render();
    });

    this.screen.key('q', () => {
      this.emit('command', 'exit');
    });

    this.screen.key('C-c', () => {
      this.emit('command', 'exit');
    });

    this.screen.render();
  }

  // The rows of the panels.
  //
  // The statistics bar is three rows high (a border, the text, a border), the
  // input takes the last row and the rest is split between the table and the
  // log. The table gets the bigger part - the channels are what the TUI is
  // about.
  _layout() {
    const height = this.screen && this.screen.height ? this.screen.height : 24;
    const width = this.screen && this.screen.width ? this.screen.width : 120;
    const statsHeight = 3;
    const inputHeight = 1;
    const available = Math.max(0, height - statsHeight - inputHeight);

    // The table gets the bigger part - the channels are what the TUI is
    // about. The log takes the rest, but only if it has room for three
    // rows; otherwise it is hidden and the table takes its place.
    //
    // The table itself needs four rows (a border, the header, a row and a
    // border) - with less the list of the table would have a negative
    // height.
    let tableHeight = Math.min(available, Math.max(4, Math.round(available * 0.7)));
    let logHeight = available - tableHeight;
    if (logHeight < 3) {
      tableHeight = available;
      logHeight = 0;
    }

    if (this.statsPanel) {
      this.statsPanel.top = 0;
      this.statsPanel.height = statsHeight;
    }
    if (this.drivePanel) {
      this.drivePanel.top = statsHeight;
      this.drivePanel.height = tableHeight;
    }
    if (this.logPanel) {
      this.logPanel.top = statsHeight + tableHeight;
      this.logPanel.height = logHeight;
      this.logPanel.hidden = logHeight < 3;
    }
    if (this.inputPanel) {
      this.inputPanel.bottom = 0;
      this.inputPanel.height = inputHeight;
    }

    // The columns of the table have to fit into the width of the
    // terminal - a table that is wider than the screen is cut off and
    // the columns on the right are lost.
    const usable = Math.max(COLUMN_WIDTHS.length, width - 3);
    const layout = fitTableLayout(usable, 1);
    const widths = layout.widths;
    const changed = !this.columnWidths
      || layout.spacing !== this.columnSpacing
      || widths.some((value, index) => value !== this.columnWidths[index]);
    this.columnWidths = widths;
    this.columnSpacing = layout.spacing;
    if (this.drivePanel) {
      this.drivePanel.options.columnWidth = widths;
      this.drivePanel.options.columnSpacing = layout.spacing;
      if (changed) this._applyTable();
    }
  }

  // Writes the channels into the table.
  _applyTable() {
    if (!this.drivePanel) return;
    this.drivePanel.setData({
      headers: HEADERS,
      data: buildChannelRows(this.driveData, this.columnWidths),
    });
  }

  log(text) {
    const ts = new Date().toLocaleTimeString();
    this.logPanel.log(`${ts} ${text}`);
    this.screen.render();
  }

  // Writes a report into the log panel. A report is a list of lines.
  logLines(lines) {
    for (const line of lines) this.log(line);
  }

  updateDriveStatus(data) {
    const list = Array.isArray(data) ? data : [];
    this.driveData = list;
    this._applyTable();
    this.statsPanel.setContent(formatSummary(list));
    this.screen.render();
  }

  question(msg, callback) {
    const questionBox = blessed.question({
      parent: this.screen,
      border: 'line',
      left: 'center',
      top: 'center',
      width: '60%',
      height: 7,
      label: ' Confirm ',
      style: { border: { fg: 'red' } },
    });
    questionBox.ask(msg, callback);
  }
}

module.exports = {
  MainScreen,
  // The pure helpers are exported so that they can be checked without a
  // terminal: the layout of the table cannot be tested in a script, but the
  // rows, the numbers and the reports can.
  formatSize,
  formatBytes,
  formatUptime,
  formatVersion,
  formatPeers,
  truncateText,
  summarizeChannels,
  formatSummary,
  buildChannelRow,
  buildChannelRows,
  formatFileEntry,
  formatChannelInfo,
  formatRuntimeInfo,
  HEADERS,
  COLUMN_WIDTHS,
  MIN_COLUMN_WIDTHS,
  fitColumnWidths,
  fitTableLayout,
  ROLE_ORDER,
  ROLE_LABELS,
  EMPTY_VALUE,
};
