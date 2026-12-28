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


// The smallest height of the table. The list of the table needs four rows
// (a border, the header, a row and a border) - with less its height would
// be negative.
const MIN_TABLE_HEIGHT = 5;

// The smallest height of the log panel. Three rows are the least that can
// show something.
const MIN_LOG_HEIGHT = 3;

// How many lines the mouse wheel moves in the log panel.
const LOG_SCROLL_STEP = 3;

// How many channels the mouse wheel moves in the table of the channels.
const TABLE_SCROLL_STEP = 3;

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
      lines.push('  ... only the first ' + allDriveFiles.length + ' entries are shown');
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
    this.questionOpen = false;
    // The log follows the newest line as long as the user does not scroll
    // up to read an older one.
    this._logFollow = true;
    // The first channel that is shown in the table. The table shows
    // only the channels that fit into the panel - the rest is reached
    // with the mouse wheel.
    this._tableOffset = 0;
    // The rows of the table and the kind of every row ('group' or
    // 'channel').
    this._tableRows = [];
    this._tableKinds = [];
    // The TUI has left the terminal. After that nothing may be drawn and
    // no new screen may be built.
    this.destroyed = false;
  }

  render() {
    // A screen that was destroyed must not be built again: the TUI has left
    // the terminal and a new screen would take it over a second time.
    if (this.destroyed) return;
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

    // The log is a list that is not interactive. The wheel handlers of
    // blessed move the selection of a list, and a list that is not
    // interactive ignores the selection - the wheel did nothing at all.
    // The view of the log has to be scrolled by hand.
    this.logPanel.on('element wheeldown', () => {
      this._scrollLog(LOG_SCROLL_STEP);
    });
    this.logPanel.on('element wheelup', () => {
      this._scrollLog(-LOG_SCROLL_STEP);
    });

    // The table of the channels is a box with a list in it, and the
    // list is not interactive: the wheel of blessed moves the selection
    // of a list and a list that is not interactive ignores the
    // selection - the wheel did nothing at all. The rows of the table
    // have to be moved by hand.
    //
    // The wheel is read on the screen and not on the table: a table that
    // listens to the mouse itself would take the focus away from the
    // command line and no further command could be typed. The position
    // of the mouse decides which panel is scrolled.
    this.screen.on('wheeldown', (data) => {
      if (this._pointerOn(this.drivePanel, data)) this._scrollTable(TABLE_SCROLL_STEP);
    });
    this.screen.on('wheelup', (data) => {
      if (this._pointerOn(this.drivePanel, data)) this._scrollTable(-TABLE_SCROLL_STEP);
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

    // The command line must be the focused element. The element that is
    // added to the screen first gets the focus - without this the keys go
    // to the statistics bar and no command can be typed at all.
    this.inputPanel.focus();

    // The rows of the panels depend on the height of the terminal.
    this._layout();
    this.screen.on('resize', () => {
      this._layout();
      this.screen.render();
    });

    // The command is taken from the "submit" event of the input and not
    // from a key listener of the program: a listener of the program would
    // also run while a confirmation is on the screen.
    this.inputPanel.on('submit', (value) => {
      this.inputPanel.clearValue();
      const text = String(value === null || value === undefined ? '' : value).trim();
      if (text) {
        this.emit('command', text);
      }
      // The command "exit" leaves the TUI while this handler runs: the
      // screen is gone then, and it must not be used any more.
      if (this.destroyed || !this.screen) return;
      // The input keeps the focus: the text box gives it up after every
      // command, and without the focus no further command can be typed.
      if (this.screen.focused !== this.inputPanel) {
        this.inputPanel.focus();
      }
      this.render();
    });

    // "q" is not a key of the screen - it is a letter of the commands. The
    // TUI is left with the command "exit" (or "quit") and with Ctrl-C,
    // which works even while a command is being typed.
    //
    // The Ctrl-C is registered at the program and not at the screen: the
    // screen only gives out its keys while it does not grab them, and the
    // command line grabs them as long as it reads them. A listener of the
    // screen would never hear the Ctrl-C.
    this.screen.program.key('C-c', () => {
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
  //
  // A terminal that is too small for everything gets the panels in the order
  // of their importance: the channels first, the log next, the counters last.
  // The table is only shown when it has room for its header and at least one
  // row - with less the list of the table would have a negative height.
  _layout() {
    const height = this.screen && this.screen.height ? this.screen.height : 24;
    const width = this.screen && this.screen.width ? this.screen.width : 120;
    const statsHeight = height >= 10 ? 3 : 0;
    const inputHeight = 1;
    const available = Math.max(0, height - statsHeight - inputHeight);

    let tableHeight = MIN_TABLE_HEIGHT;
    let logHeight = 0;
    let showTable = false;
    let showLog = false;

    if (available >= MIN_TABLE_HEIGHT) {
      // The table gets the bigger part - the channels are what the TUI is
      // about. The log takes the rest, but only if it has room for three
      // rows; otherwise it is hidden and the table takes its place.
      tableHeight = Math.min(available, Math.max(MIN_TABLE_HEIGHT, Math.round(available * 0.7)));
      logHeight = available - tableHeight;
      if (logHeight < MIN_LOG_HEIGHT) {
        tableHeight = available;
        logHeight = 0;
      }
      showTable = true;
      showLog = logHeight >= MIN_LOG_HEIGHT;
    } else {
      // Not even the table fits - the log takes the space that is left.
      logHeight = available;
      showLog = available > 0;
    }

    if (this.statsPanel) {
      this.statsPanel.top = 0;
      this.statsPanel.height = statsHeight;
      this.statsPanel.hidden = statsHeight === 0;
    }
    if (this.drivePanel) {
      this.drivePanel.top = statsHeight;
      // The table keeps its minimum height even when it is hidden, so that
      // the list of the table never has a negative height.
      this.drivePanel.height = showTable ? tableHeight : MIN_TABLE_HEIGHT;
      this.drivePanel.hidden = !showTable;
    }
    if (this.logPanel) {
      this.logPanel.top = statsHeight + (showTable ? tableHeight : 0);
      this.logPanel.height = logHeight;
      this.logPanel.hidden = !showLog;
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
    this.columnWidths = widths;
    this.columnSpacing = layout.spacing;
    if (this.drivePanel) {
      this.drivePanel.options.columnWidth = widths;
      this.drivePanel.options.columnSpacing = layout.spacing;
      // The table is written again: the width of the columns and the
      // height of the panel decide which channels are shown.
      this._applyTable();
    }
  }

  // Writes the channels into the table.
  //
  // Only the channels that fit into the panel are written into it -
  // the rest is reached with the mouse wheel. The first channel that
  // is shown is remembered in this._tableOffset, so that a new status
  // does not throw the view back to the top.
  _applyTable() {
    if (!this.drivePanel) return;
    const visible = this._tableVisible();
    const built = buildChannelRowsWithKinds(this.driveData, this.columnWidths);
    this._tableRows = built.rows;
    this._tableKinds = built.kinds;
    const max = Math.max(0, this._tableRows.length - visible);
    if (this._tableOffset > max) this._tableOffset = max;
    if (this._tableOffset < 0) this._tableOffset = 0;
    this.drivePanel.setData({
      headers: HEADERS,
      data: this._tableRows.slice(this._tableOffset, this._tableOffset + visible),
    });
    this._updateTableLabel();
  }

  // How many channels the table shows at the same time.
  //
  // The table spends four of its rows on the border and on the header
  // - the rest is left for the channels.
  _tableVisible() {
    const panel = this.drivePanel;
    if (!panel) return 1;
    return Math.max(1, panel.height - 4);
  }

  // The first line that is not shown any more.
  _tableMax() {
    return Math.max(0, this._tableRows.length - this._tableVisible());
  }

  _isTableAtBottom() {
    return this._tableOffset >= this._tableMax();
  }

  // The label of the table shows which channels are visible. The table
  // is a box with a list in it and has no scrollbar of its own.
  _updateTableLabel() {
    const panel = this.drivePanel;
    if (!panel) return;
    const visible = this._tableVisible();
    const kinds = this._tableKinds;
    const total = kinds.filter((kind) => kind === 'channel').length;
    const offset = Math.max(0, Math.min(this._tableOffset, Math.max(0, kinds.length - 1)));
    // The channels that are above the window and the ones that are in it.
    const before = kinds.slice(0, offset).filter((kind) => kind === 'channel').length;
    const shown = kinds.slice(offset, offset + visible).filter((kind) => kind === 'channel').length;
    let text = 'Channels';
    if (shown < total) {
      const first = before + 1;
      const last = before + shown;
      // A panel that is too small for a channel shows none of them.
      text = shown > 0 ? `Channels ${first}-${last}/${total}` : `Channels 0/${total}`;
    }
    if (text === this._tableLabel) return;
    this._tableLabel = text;
    panel.setLabel(text);
  }

  // Moves the view of the table with the mouse wheel.
  _scrollTable(delta) {
    if (this.destroyed || !this.screen || !this.drivePanel) return;
    const next = Math.max(0, Math.min(this._tableOffset + delta, this._tableMax()));
    if (next === this._tableOffset) return;
    this._tableOffset = next;
    this._applyTable();
    this.screen.render();
  }

  // Is the mouse over the panel? The position of the mouse decides
  // which panel the wheel belongs to.
  _pointerOn(panel, data) {
    if (!panel || !data) return false;
    if (panel.hidden) return false;
    const pos = panel.lpos;
    if (!pos) return false;
    return data.x >= pos.xi && data.x < pos.xl
      && data.y >= pos.yi && data.y < pos.yl;
  }

  // The line of the log that is shown at the top of the panel.
  _logBase() {
    const panel = this.logPanel;
    if (!panel) return 0;
    // childBase is the first line of the view. getScroll() adds the
    // offset of the last line, so it cannot be used to remember the view.
    if (typeof panel.childBase === 'number') return panel.childBase;
    return panel.getScroll();
  }

  // The last line that the panel can show. The log is at the bottom when
  // the view starts here.
  _logMax() {
    const panel = this.logPanel;
    if (!panel) return 0;
    const visible = Math.max(1, panel.height - panel.iheight);
    return Math.max(0, panel.getScrollHeight() - visible);
  }

  _isLogAtBottom() {
    return this._logBase() >= this._logMax();
  }

  // The label of the log panel shows which lines are visible. A scrollbar
  // cannot be used here: the log is a list, so the panel itself has no
  // lines the scrollbar could be drawn on.
  _updateLogLabel() {
    const panel = this.logPanel;
    if (!panel) return;
    const total = panel.items.length;
    const visible = Math.max(1, panel.height - panel.iheight);
    const base = Math.max(0, Math.min(this._logBase(), Math.max(0, total - 1)));
    const text = this._isLogAtBottom()
      ? 'Logs'
      : `Logs ${base + 1}-${Math.min(total, base + visible)}/${total}`;
    if (text === this._logLabel) return;
    this._logLabel = text;
    panel.setLabel(text);
  }

  // Moves the view of the log with the mouse wheel.
  _scrollLog(delta) {
    const panel = this.logPanel;
    if (!panel) return;
    const base = Math.max(0, Math.min(this._logBase() + delta, this._logMax()));
    panel.scrollTo(base);
    // The new lines only follow the bottom while the user is there.
    this._logFollow = this._isLogAtBottom();
    this._updateLogLabel();
    this.screen.render();
  }

  log(text) {
    // A log line that arrives after the exit has no screen to go to.
    if (this.destroyed || !this.screen || !this.logPanel) return;
    const ts = new Date().toLocaleTimeString();
    // The log of contrib always scrolls to the bottom. That steals the view
    // from someone who scrolls up to read an older line, so the view is
    // given back - the log follows the bottom only while the user is at
    // the bottom.
    const follow = this._logFollow;
    const base = this._logBase();
    this.logPanel.log(`${ts} ${text}`);
    if (!follow) this.logPanel.scrollTo(base);
    this._updateLogLabel();
    this.screen.render();
  }

  // Writes a report into the log panel. A report is a list of lines.
  logLines(lines) {
    for (const line of lines) this.log(line);
  }

  updateDriveStatus(data) {
    // A status that arrives after the exit has no screen to go to.
    if (this.destroyed || !this.screen) return;
    const list = Array.isArray(data) ? data : [];
    // The view of the table keeps its place while the channels change.
    // It follows the new channels only while the user is at the bottom
    // of a list that does not fit into the panel.
    //
    // A list that fits is at the bottom as well: without the second part
    // of the rule the view would jump to the last channel as soon as
    // there are more channels than the panel can show.
    const follow = this._tableOffset > 0 && this._isTableAtBottom();
    this.driveData = list;
    if (follow) this._tableOffset = Number.MAX_SAFE_INTEGER;
    this._applyTable();
    if (this.statsPanel) this.statsPanel.setContent(formatSummary(list));
    this.screen.render();
  }

  // A question that only the user can answer.
  //
  // The keys are read on the screen and not on the input: while the
  // question is open the command line must not get the letters of the
  // answer. "y" means yes, "n" and Escape mean no, and the Enter key takes
  // the default - which is "no" for everything that destroys something.
  askYesNo(message, defaultAnswer) {
    const fallback = defaultAnswer === true;
    if (!this.screen) return Promise.resolve(fallback);
    if (this.questionOpen) return Promise.resolve(fallback);

    this.questionOpen = true;

    return new Promise((resolve) => {
      const input = this.inputPanel;
      // The listeners of the focus are kept and put back afterwards: the
      // input must not read the keys while the question is open, but it has
      // to read them again afterwards.
      const focusListeners = input ? input.listeners('focus') : [];

      const box = blessed.box({
        parent: this.screen,
        border: { type: 'line', fg: 'red' },
        left: 'center',
        top: 'center',
        width: '60%',
        height: 7,
        label: ' Confirm ',
        tags: false,
        content: String(message) + '\n\n  (y) yes    (n) no    (Enter) ' + (fallback ? 'yes' : 'no'),
      });

      let done = false;
      const finish = (answer) => {
        if (done) return;
        done = true;
        this.questionOpen = false;
        // The TUI was left while the question was open: the screen is gone
        // and the question cannot be answered any more.
        if (!this.screen) {
          box.destroy();
          resolve(answer);
          return;
        }
        this.screen.removeListener('keypress', onKey);
        if (input) {
          input.removeAllListeners('focus');
          for (const listener of focusListeners) input.on('focus', listener);
        }
        // The box must not stay behind: a hidden box would pile up with
        // every question.
        box.destroy();
        const index = this.screen.history.indexOf(box);
        if (index >= 0) this.screen.history.splice(index, 1);
        // The command line takes the keys again.
        if (input) {
          if (this.screen.focused !== input) {
            input.focus();
          } else if (!input._reading) {
            input.readInput();
          }
        }
        this.screen.render();
        resolve(answer);
      };

      const onKey = (ch, key) => {
        const name = key && key.name ? key.name : '';
        if (name === 'y' || ch === 'y') { finish(true); return; }
        if (name === 'n' || ch === 'n') { finish(false); return; }
        if (name === 'escape') { finish(false); return; }
        if (name === 'enter') { finish(fallback); return; }
      };

      // The input stops reading the keys: the focus of the screen moves to
      // the box and the text box is blurred. Without the removal of the
      // focus listeners the text box would start reading again at once.
      if (input) input.removeAllListeners('focus');
      this.screen.on('keypress', onKey);
      this.screen.focused = box;
      // The screen must give out the keys - while the input reads them
      // the screen stays quiet and the question would never get an
      // answer.
      this.screen.grabKeys = false;
      this.screen.render();
    });
  }

  // Leaves the terminal the way it was found. Without it the terminal
  // stays in the alternate screen after the TUI is left.
  destroy() {
    // Nothing may build a screen again after the TUI was left.
    this.destroyed = true;
    // The command line must not give a command any more: a command that
    // arrives after the exit would find a screen that does not exist.
    if (this.inputPanel) {
      this.inputPanel.removeAllListeners('submit');
      // The text box reads the screen when it clears its value - it may only
      // be cleared while the screen is still there.
      if (this.screen) this.inputPanel.clearValue();
    }
    if (this.screen && typeof this.screen.destroy === 'function') {
      this.screen.destroy();
    }
    this.screen = null;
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
  formatDiscovered,
  formatDiscovery,
  truncateText,
  summarizeChannels,
  formatSummary,
  buildChannelRow,
  buildChannelRows,
  buildChannelRowsWithKinds,
  formatFileEntry,
  formatChannelInfo,
  formatRuntimeInfo,
  HEADERS,
  COLUMN_WIDTHS,
  MIN_COLUMN_WIDTHS,
  MIN_TABLE_HEIGHT,
  MIN_LOG_HEIGHT,
  LOG_SCROLL_STEP,
  TABLE_SCROLL_STEP,
  fitColumnWidths,
  fitTableLayout,
  ROLE_ORDER,
  ROLE_LABELS,
  EMPTY_VALUE,
};
